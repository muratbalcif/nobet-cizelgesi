import { expect, test } from '@playwright/test';

test('protected page redirects visitors to login', async ({ page }) => {
  await page.goto('/app');
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fapp/);
  await expect(page.getByRole('heading', { name: 'Nöbet çizelgenizi yönetin' })).toBeVisible();
});

test('registration requires email verification before login', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('E-posta').fill('new-user@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Hesap oluştur' }).click();
  await expect(page.getByRole('status')).toContainText('E-postanı doğrulamak için bağlantı gönderdik.');

  await page.goto('/login');
  await page.getByLabel('E-posta').fill('new-user@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.getByText('Giriş yapılamadı. E-posta veya parolayı kontrol edip yeniden deneyin.')).toBeVisible();

  await page.goto(`/verify-email?token=${'a'.repeat(64)}`);
  await expect(page.getByRole('heading', { name: 'E-posta adresiniz doğrulandı' })).toBeVisible();
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('new-user@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText('Henüz bir çalışma alanınız yok')).toBeVisible();
});

test('login refreshes an expired access token and logout closes protected access', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('expired-access@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  const loginResponse = page.waitForResponse((response) => response.url().endsWith('/api/auth/login'));
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  const response = await loginResponse;
  expect(response.status()).toBe(200);

  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText('Henüz bir çalışma alanınız yok')).toBeVisible();
  const cookies = await context.cookies();
  expect(cookies).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'nobet_access', httpOnly: true, sameSite: 'Lax' }),
    expect.objectContaining({ name: 'nobet_refresh', httpOnly: true, sameSite: 'Lax' }),
  ]));
  const refreshCookie = cookies.find((cookie) => cookie.name === 'nobet_refresh');
  expect(refreshCookie).toBeDefined();
  expect(refreshCookie?.value).not.toBe('b'.repeat(64));
  expect(JSON.stringify(await page.evaluate(() => ({ local: localStorage, session: sessionStorage })))).not.toMatch(/accessToken|refreshToken|Bearer/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.getByRole('button', { name: 'Oturumu kapat' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect.poll(async () => (await context.cookies()).filter((cookie) => cookie.name.startsWith('nobet_'))).toEqual([]);
  const protectedRequest = await page.request.get('/api/backend/workspaces');
  expect(protectedRequest.status()).toBe(401);
  await page.goto('/app');
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fapp/);
});

test('a revoked refresh token clears cookies and returns the user to login', async ({ page, context }) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('revoked@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();

  await expect(page).toHaveURL(/\/login\?returnTo=%2Fapp/);
  await expect(page.getByRole('heading', { name: 'Nöbet çizelgenizi yönetin' })).toBeVisible();
  await expect.poll(async () => (await context.cookies()).filter((cookie) => cookie.name.startsWith('nobet_'))).toEqual([]);
});

test('owner can create a workspace and a workspace API failure is shown safely', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('create@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  const loginResponse = page.waitForResponse((response) => response.url().endsWith('/api/auth/login'));
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  const response = await loginResponse;
  expect(response.status()).toBe(200);
  await page.getByLabel('Hastane adı').fill('Örnek Hastane');
  await page.getByLabel('Birim adı').fill('Acil Servis');
  await page.getByLabel('Saat dilimi').selectOption('Europe/London');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  await expect(page.getByRole('heading', { name: 'Örnek Hastane' })).toBeVisible();
  await expect(page.getByLabel('Çalışma alanı')).toContainText('Örnek Hastane · Acil Servis');
  await expect(page.getByText('Europe/London')).toBeVisible();

  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('unavailable@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.getByText('Çalışma alanlarına ulaşılamıyor. Bağlantıyı kontrol edip tekrar deneyin.')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Bearer');
});
