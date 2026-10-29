import { expect, test } from '@playwright/test';

async function createWorkspace(page: import('@playwright/test').Page, email = 'temporary-manager@example.test') {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Hastane adı').fill('Ortak Etiket Hastanesi');
  await page.getByLabel('Birim adı').fill('Acil Servis');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
}

test('manager records temporary cover and the warning remains after manual confirmation', async ({ page }) => {
  await createWorkspace(page);
  await page.getByRole('link', { name: 'Geçici personel' }).click();
  await expect(page.getByRole('heading', { name: 'Geçici personel', exact: true })).toBeVisible();
  await page.getByLabel('Ad soyad').fill('Dış Hemşire A');
  await page.getByLabel('Kaynak birim etiketi').fill('Yoğun Bakım B');
  await page.getByLabel('Başlangıç (Europe/Istanbul)').fill('2026-11-01T08:00');
  await page.getByLabel('Bitiş (Europe/Istanbul)').fill('2026-11-01T16:00');
  await page.getByLabel('Neden').selectOption('EMERGENCY_COVER');
  await page.getByRole('button', { name: 'Geçici personel ve talep ekle' }).click();

  await expect(page.getByRole('heading', { name: 'Dış Hemşire A' })).toBeVisible();
  await expect(page.getByText('UNVERIFIED_EXTERNAL', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'kaynak birim onayı' })).toBeVisible();
  await page.getByRole('button', { name: 'Birim içinde manuel doğrula' }).click();
  await expect(page.getByText('Manuel doğrulandı')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'çakışmalar doğrulanmamıştır' })).toBeVisible();
  await page.getByRole('button', { name: 'Talebi iptal et' }).click();
  await expect(page.getByText('İptal edildi')).toBeVisible();
});

test('viewer cannot mutate temporary staffing and another same-label workspace stays inaccessible', async ({ page, browser }) => {
  await createWorkspace(page, 'temporary-owner@example.test');
  const ownerWorkspace = await page.getByLabel('Çalışma alanı').inputValue();
  await page.evaluate(async () => fetch('/api/backend/workspaces', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hospitalName: 'Ortak Etiket Hastanesi', unitName: 'İkinci Birim' }),
  }));
  await page.reload();
  const viewerWorkspace = await page.locator('select[aria-label="Çalışma alanı"] option').nth(1).getAttribute('value');
  await page.getByLabel('Çalışma alanı').selectOption(viewerWorkspace!);
  await page.getByRole('link', { name: 'Geçici personel' }).click();
  await expect(page.getByText('Salt okunur görünüm.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Geçici personel ve talep ekle' })).toHaveCount(0);

  const foreignContext = await browser.newContext();
  const foreignPage = await foreignContext.newPage();
  await createWorkspace(foreignPage, 'temporary-foreign@example.test');
  const foreignWorkspace = await foreignPage.getByLabel('Çalışma alanı').inputValue();
  expect(foreignWorkspace).not.toEqual(ownerWorkspace);
  const foreignRead = await page.request.get(`/api/backend/workspaces/${foreignWorkspace}/temporary-staffing/people`);
  expect(foreignRead.status()).toBe(403);
  await foreignContext.close();
});
