import { expect, test } from '@playwright/test';

test.describe('SCIP Input Validation, Edit Flow & Security Browser Verification', () => {
  test('validates registration fields client-side, protects citizen routes, and completes submit + edit without XSS execution', async ({ page }) => {
    let dialogTriggered = false;
    page.on('dialog', async (dialog) => {
      dialogTriggered = true;
      await dialog.dismiss();
    });

    // Unauthorized citizen route redirects to /login
    await page.goto('/citizen/reports');
    await expect(page).toHaveURL(/\/login/, { timeout: 10_000 });

    // Registration validation on blur / submit
    await page.goto('/register');
    await page.locator('input[type="email"]').fill('not-an-email');
    await page.locator('input[type="email"]').blur();
    await expect(page.getByText(/valid email/i)).toBeVisible();

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const citizenEmail = `val.e2e.${suffix}@example.org`;
    const citizenPass = `ValidPass#${suffix}`;

    await page.locator('input[type="text"]').first().fill('Validation E2E Citizen');
    await page.locator('input[type="email"]').fill(citizenEmail);
    await page.locator('input[type="tel"]').fill('+91-9876543210');
    await page.locator('input[type="password"]').first().fill(citizenPass);
    await page.locator('input[type="password"]').nth(1).fill(citizenPass);
    await page.getByRole('button', { name: /create account/i }).click();
    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 });
    await page.locator('#login-email').fill(citizenEmail);
    await page.locator('#login-password').fill(citizenPass);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/citizen\/dashboard/, { timeout: 15_000 });

    // Verify OTP status shows unverified / not configured honestly on Profile page
    await page.goto('/citizen/profile');
    await expect(page.getByText(/Contact Identity Verification/i)).toBeVisible();
    await expect(page.getByText(/Provider:\s*Not Configured/i).first()).toBeVisible();

    // Submit report with HTML XSS payload and ensure safe escaped text rendering
    await page.goto('/citizen/report/new');
    await page.getByRole('button', { name: /continue/i }).click();
    await expect(page.getByText(/at least 5 characters/i)).toBeVisible();

    await page.getByLabel(/Issue Headline/i).fill('Drainage clog <img src=x onerror=alert(1)>');
    await page.getByLabel(/Detailed Observation/i).fill('Detailed drainage clog <script>alert(2)</script> blocking street.');
    await page.getByRole('button', { name: /continue/i }).click();

    await page.getByLabel(/Spot \/ Street Name/i).fill('Sector 4 Test Avenue');
    await page.getByRole('button', { name: /continue/i }).click();
    await page.getByRole('button', { name: /continue/i }).click();
    await page.getByRole('button', { name: /confirm & submit grievance/i }).click();

    await expect(page).toHaveURL(/\/citizen\/reports/, { timeout: 15_000 });
    await expect(page.getByText(/Drainage clog <img src=x onerror=alert\(1\)>/i).first()).toBeVisible();
    expect(dialogTriggered).toBe(false);

    // Edit report inline
    await page.getByRole('button', { name: /edit report/i }).first().click();
    await page.getByLabel(/^Title$/i).fill('Updated Sector 4 drainage repair request');
    await page.getByRole('button', { name: /save changes/i }).click();
    await expect(page.getByText('Updated Sector 4 drainage repair request').first()).toBeVisible();
  });
});
