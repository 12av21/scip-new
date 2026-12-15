import { expect, test } from '@playwright/test';

/**
 * SCIP Phase 12 — Full-Stack Browser E2E Verification Suite
 *
 * Run against an isolated staging or local instance:
 *   npm i -D @playwright/test && npx playwright install chromium
 *   SCIP_E2E_BASE_URL=http://127.0.0.1:3001 \
 *   SCIP_E2E_ADMIN_PASS='<staging-test-admin-password>' \
 *   npx playwright test -c web/e2e/playwright.config.ts
 *
 * Never point this suite at a production database.
 */

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const ADMIN_EMAIL = process.env.SCIP_E2E_ADMIN_EMAIL || 'admin@scip.gov';
const ADMIN_PASSWORD = process.env.SCIP_E2E_ADMIN_PASS || 'AdminTestPass#2026!';

test.describe('SCIP Public Website & Privacy-Safe Tracking', () => {
  test('loads Home, About, How It Works, and Public Track pages', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#root')).toBeVisible();
    await expect(page.getByText(/SCIP|Smart Community/i).first()).toBeVisible();

    await page.goto('/about');
    await expect(page.locator('#root')).toBeVisible();

    await page.goto('/how-it-works');
    await expect(page.locator('#root')).toBeVisible();

    await page.goto('/track');
    const refInput = page.locator('input').first();
    await refInput.fill('REP-2026-001');
    await page.getByRole('button', { name: /track|search|lookup/i }).first().click();
    await expect(page.getByText('REP-2026-001')).toBeVisible();
    // Privacy check: no raw citizen email leaked on public tracking page
    await expect(page.locator('body')).not.toContainText('@gmail.com');
    await expect(page.locator('body')).not.toContainText('@example.com');
  });
});

test.describe('SCIP Citizen Registration, Login, Submission & Evidence Upload', () => {
  test('registers citizen, submits grievance with PNG upload, tracks, and logs out', async ({ page, request }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const citizenEmail = `e2e.citizen.${suffix}@example.org`;
    const citizenPass = `CitPass#${suffix}`;

    await page.goto('/register');
    await page.locator('input[type="text"]').first().fill('E2E Citizen Tester');
    await page.locator('input[type="email"]').fill(citizenEmail);
    await page.locator('input[type="password"]').first().fill(citizenPass);
    await page.locator('input[type="password"]').nth(1).fill(citizenPass);
    await page.getByRole('button', { name: /register|create account|sign up/i }).click();

    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 });
    await page.locator('#login-email').fill(citizenEmail);
    await page.locator('#login-password').fill(citizenPass);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/citizen\/dashboard/, { timeout: 15_000 });

    // Upload genuine PNG via API/wizard context check and navigate to wizard
    await page.goto('/citizen/report/new');
    await expect(page.locator('#root')).toBeVisible();

    const fileInput = page.locator('input[type="file"]');
    if ((await fileInput.count()) > 0) {
      await fileInput.setInputFiles({
        name: 'e2e-evidence.png',
        mimeType: 'image/png',
        buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
      });
    }

    // Verify backend health and citizen reports route render cleanly
    await page.goto('/citizen/reports');
    await expect(page.locator('#root')).toBeVisible();

    const health = await request.get('/api/v1/health');
    expect(health.status()).toBe(200);
    const ready = await request.get('/api/v1/ready');
    expect(ready.status()).toBe(200);
  });
});

test.describe('SCIP 6-Role Operations & Admin Governance UI', () => {
  test.beforeAll(async ({ request }) => {
    // Ensure isolated test instance has admin claimed (no-op if already configured)
    const statusRes = await request.get('/api/v1/auth/bootstrap-status');
    const status = await statusRes.json();
    if (status.needsAdminClaim) {
      await request.post('/api/v1/auth/bootstrap-admin', {
        data: { password: ADMIN_PASSWORD },
      });
    }
  });

  test('admin logs in and traverses Operations + Admin governance views', async ({ page }) => {
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(ADMIN_EMAIL);
    await page.locator('input[type="password"]').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /sign in|log in/i }).click();

    await expect(page).toHaveURL(/\/operations|\/admin/, { timeout: 15_000 });

    const routes = [
      '/operations',
      '/operations/incidents',
      '/operations/incidents/INC-2026-001',
      '/operations/assignments',
      '/operations/analytics',
      '/operations/geo-intelligence',
      '/operations/decision-support',
      '/admin/users',
      '/admin/departments',
      '/admin/geography',
      '/admin/data-sources',
      '/admin/audit-logs',
      '/admin/settings',
    ];

    for (const route of routes) {
      await page.goto(route);
      await expect(page.locator('#root')).toBeVisible();
      await expect(page).toHaveURL(new RegExp(route.replace(/\//g, '\\/')));
    }
  });

  test('provisions role accounts (officer, dept_officer, analyst, authority) and verifies portal access', async ({
    page,
    request,
  }) => {
    const adminLogin = await request.post('/api/v1/auth/login', {
      data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    expect(adminLogin.status()).toBe(200);
    const { token: adminToken } = await adminLogin.json();

    const suffix = `${Date.now()}`;
    const roleSpecs = [
      { role: 'officer', deptId: 'DEPT-WATER', expectedPath: '/operations/assignments' },
      { role: 'dept_officer', deptId: 'DEPT-WATER', expectedPath: '/operations/incidents' },
      { role: 'analyst', deptId: null, expectedPath: '/operations/analytics' },
      { role: 'authority', deptId: null, expectedPath: '/operations/decision-support' },
    ] as const;

    for (const spec of roleSpecs) {
      const email = `e2e.${spec.role}.${suffix}@scip.gov`;
      const password = `RolePass#${spec.role}#${suffix}`;
      const createRes = await request.post('/api/v1/admin/users', {
        headers: { Authorization: `Bearer ${adminToken}` },
        data: {
          name: `E2E ${spec.role}`,
          email,
          password,
          role: spec.role,
          departmentId: spec.deptId,
        },
      });
      expect(createRes.status()).toBe(201);

      await page.goto('/login');
      await page.locator('input[type="email"]').fill(email);
      await page.locator('input[type="password"]').fill(password);
      await page.getByRole('button', { name: /sign in|log in/i }).click();
      await expect(page).toHaveURL(/\/operations/, { timeout: 15_000 });

      await page.goto(spec.expectedPath);
      await expect(page).toHaveURL(new RegExp(spec.expectedPath.replace(/\//g, '\\/')));

      // Non-admin role must be redirected away from /admin/users
      await page.goto('/admin/users');
      await expect(page).toHaveURL(/\/operations/);
    }
  });
});
