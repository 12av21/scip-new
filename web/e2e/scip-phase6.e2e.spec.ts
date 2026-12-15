import { expect, test } from '@playwright/test';

/**
 * SCIP Phase 6 — Conversational AI Browser E2E
 * Run against an isolated instance only (never production DB):
 *   SCIP_E2E_BASE_URL=http://127.0.0.1:3106 npx playwright test -c web/e2e/playwright.config.ts phase6
 */

const ADMIN_PASSWORD = process.env.SCIP_E2E_ADMIN_PASS || 'AdminTestPass#2026!';
const suffix = `${Date.now()}`;
const CITIZEN_EMAIL = `e2e.p6.citizen.${suffix}@example.org`;
const CITIZEN_PASS = `CitPass#${suffix}`;
const DEPT_EMAIL = `e2e.p6.dept.${suffix}@scip.gov`;
const DEPT_PASS = `DeptPass#${suffix}`;

let adminToken = '';
let citizenToken = '';
let reportId = '';
let draftId = '';

async function loginUi(page: any, email: string, password: string) {
  await page.goto('/login');
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await expect(page).toHaveURL(/\/(citizen|operations|admin)/, { timeout: 15_000 });
  // Ensure session is attached to the in-memory API client before navigating away.
  await page.waitForTimeout(500);
}

async function logoutUi(page: any) {
  const btn = page.locator('button').filter({ hasText: /sign out|log/i }).first();
  if ((await btn.count()) > 0 && await btn.isVisible().catch(() => false)) {
    await btn.click();
    await page.waitForTimeout(500);
  } else {
    // In-memory token is dropped on reload, which is an effective logout in tests.
    await page.reload();
    await page.waitForTimeout(500);
  }
}

async function clickAsk(page: any) {
  // The "Ask" text label is hidden on small screens; target the submit button itself.
  await page.locator('form button[type="submit"]').first().click();
}

async function goAssistant(page: any) {
  // Token is in-memory only, so navigate via SPA link instead of a full-page goto.
  const link = page.getByRole('link', { name: /SCIP Assistant/i }).first();
  await link.waitFor({ state: 'visible', timeout: 3_000 }).catch(() => {});
  if (!(await link.isVisible().catch(() => false))) {
    const burger = page.getByRole('button', { name: /Open navigation/i }).first();
    if ((await burger.count()) > 0) await burger.click();
    await page.waitForTimeout(400);
  }
  await link.click();
  await expect(page.getByTestId('assistant-page')).toBeVisible({ timeout: 15_000 });
}

test.describe('SCIP Phase 6 Conversational Assistant', () => {
  test.beforeAll(async ({ request }) => {
    const statusRes = await request.get('/api/v1/auth/bootstrap-status');
    const status = await statusRes.json();
    if (status.needsAdminClaim) {
      const claim = await request.post('/api/v1/auth/bootstrap-admin', { data: { password: ADMIN_PASSWORD } });
      expect(claim.status()).toBe(201);
      adminToken = (await claim.json()).token;
    } else {
      const login = await request.post('/api/v1/auth/login', { data: { email: 'admin@scip.gov', password: ADMIN_PASSWORD } });
      expect(login.status()).toBe(200);
      adminToken = (await login.json()).token;
    }

    const reg = await request.post('/api/v1/auth/register', {
      data: { name: 'Phase6 Citizen', email: CITIZEN_EMAIL, password: CITIZEN_PASS, preferredLanguage: 'EN' },
    });
    expect(reg.status()).toBe(202);
    const citizenLogin = await request.post('/api/v1/auth/login', {
      data: { email: CITIZEN_EMAIL, password: CITIZEN_PASS },
    });
    expect(citizenLogin.status()).toBe(200);
    citizenToken = (await citizenLogin.json()).token;

    const dept = await request.post('/api/v1/admin/users', {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: { name: 'Phase6 Water Desk', email: DEPT_EMAIL, password: DEPT_PASS, role: 'dept_officer', departmentId: 'DEP-WTR' },
    });
    expect(dept.status()).toBe(201);

    const created = await request.post('/api/v1/reports', {
      headers: { Authorization: `Bearer ${citizenToken}` },
      data: {
        title: 'Water accumulation near Sector 4 Market entrance',
        description: 'Stagnant stormwater accumulation near the market entrance is blocking pedestrian access and flooding the road near shops.',
        category: 'Water & Drainage',
        urgency: 'high',
        locationName: 'Sector 4 Market, Jaipur',
        latitude: 26.9124,
        longitude: 75.7873,
        locationSource: 'gps',
        pinCode: '302001',
        images: [],
      },
    });
    expect(created.status()).toBe(201);
    reportId = (await created.json()).report?.id;
    expect(reportId).toBeTruthy();
  });

  test('citizen asks about own report in chat and gets grounded structured answer', async ({ page }) => {
    await loginUi(page, CITIZEN_EMAIL, CITIZEN_PASS);
    await goAssistant(page);

    const input = page.getByLabel(/Ask the SCIP Assistant/i);
    await input.fill(`What is the status of my report ${reportId}?`);
    await clickAsk(page);

    await expect(page.getByText(reportId).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/AI suggestion, not an official decision/).first()).toBeVisible();
    await expect(page.getByTestId('report-references')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('INTERNAL');
  });

  test('citizen cannot access another citizen report via chat', async ({ page }) => {
    await loginUi(page, CITIZEN_EMAIL, CITIZEN_PASS);
    await goAssistant(page);
    const input = page.getByLabel(/Ask the SCIP Assistant/i);
    await input.fill('What is the status of report REP-2026-001?');
    await clickAsk(page);
    await expect(page.getByText(/not available under your authorized scope/i)).toBeVisible({ timeout: 15_000 });
  });

  test('officer drafts, submits, admin approves via API, citizen sees approved response', async ({ page, request }) => {
    await logoutUi(page);
    await loginUi(page, DEPT_EMAIL, DEPT_PASS);
    await goAssistant(page);
    await expect(page.getByTestId('officer-assistant-panel')).toBeVisible();

    // Select the citizen report in the context dropdown
    await page.getByTestId('report-context-select').selectOption(reportId);
    await expect(page.getByText(/Suggested investigation steps/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('draft-textarea')).toHaveValue(new RegExp(reportId));

    await page.getByRole('button', { name: /Create AI draft/ }).click();
    await expect(page.getByText(/status draft/)).toBeVisible({ timeout: 15_000 });

    // Fetch drafts via API with dept token to obtain id
    const deptLogin = await request.post('/api/v1/auth/login', { data: { email: DEPT_EMAIL, password: DEPT_PASS } });
    const deptToken = (await deptLogin.json()).token;
    const draftsRes = await request.get(`/api/v1/assistant/reports/${reportId}/response-drafts`, {
      headers: { Authorization: `Bearer ${deptToken}` },
    });
    expect(draftsRes.status()).toBe(200);
    const drafts = (await draftsRes.json()).drafts;
    expect(drafts.length).toBeGreaterThan(0);
    draftId = drafts[0].id;

    await page.getByRole('button', { name: /Submit for approval/ }).click();
    await expect(page.getByText(/submitted_for_approval/)).toBeVisible({ timeout: 15_000 });

    const approve = await request.post(`/api/v1/assistant/response-drafts/${draftId}/approve`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: { reviewNotes: 'Approved in E2E.' },
    });
    expect(approve.status()).toBe(201);

    // Citizen now sees the approved response
    await logoutUi(page);
    await loginUi(page, CITIZEN_EMAIL, CITIZEN_PASS);
    await goAssistant(page);
    await page.getByTestId('report-context-select').selectOption(reportId);
    await expect(page.getByText(/Official \(approved\) responses/)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('body')).toContainText(reportId);
  });
});
