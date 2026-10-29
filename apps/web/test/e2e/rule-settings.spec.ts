import { expect, test } from '@playwright/test';

async function createWorkspace(page: import('@playwright/test').Page, email = 'rules-manager@example.test', unitName = 'Acil Servis') {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Hastane adı').fill('Ortak Etiket Hastanesi');
  await page.getByLabel('Birim adı').fill(unitName);
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
}

async function fillInitialPolicy(page: import('@playwright/test').Page) {
  await page.getByLabel('Minimum dinlenme (saat)').fill('11');
  await page.getByLabel('Azami çalışma / kayan 7 gün (saat)').fill('48');
  await page.getByLabel('Ardışık nöbet üst sınırı (gün)').fill('6');
  await page.getByLabel('Hafta sonu dengesi').fill('60');
  await page.getByLabel('Gece dengesi').fill('40');
  await page.getByLabel('Resmî tatil dengesi').fill('25');
  await page.getByLabel('Personel tercihleri').fill('15');
  await page.getByRole('button', { name: 'Yetkinlik koşulu ekle' }).click();
  await page.getByRole('textbox', { name: 'Yetkinlik 1' }).fill('Yoğun bakım');
}

test('manager saves version one then version two without replacing history', async ({ page }) => {
  await createWorkspace(page);
  await page.getByRole('link', { name: 'Kural ayarları' }).click();
  await expect(page.getByRole('heading', { name: 'Kural ayarları' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('mevzuat');
  await expect(page.getByText('Henüz kural sürümü yok')).toBeVisible();

  await fillInitialPolicy(page);
  await page.getByRole('button', { name: 'Yeni kural sürümü kaydet' }).click();
  await expect(page.getByRole('heading', { name: 'Geçerli sürüm · v1' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sürüm 1' })).toBeVisible();
  await expect(page.getByText(/NURSE · Yoğun Bakım/)).toBeVisible();

  await page.getByLabel('Azami çalışma / kayan 7 gün (saat)').fill('42');
  await page.getByRole('button', { name: 'Yeni kural sürümü kaydet' }).click();
  await expect(page.getByRole('heading', { name: 'Geçerli sürüm · v2' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sürüm 2' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sürüm 1' })).toBeVisible();
  await expect(page.getByText(/11 saat dinlenme · 48 saat \/ kayan 7 gün · 6 ardışık gün · Hafta sonu 60 · Gece 40/)).toBeVisible();
});

test('viewer reads policies but cannot save; another same-label workspace cannot access the rules', async ({ page, browser }) => {
  await createWorkspace(page, 'rules-owner@example.test');
  const ownerWorkspace = await page.getByLabel('Çalışma alanı').inputValue();
  await page.getByRole('link', { name: 'Kural ayarları' }).click();
  await fillInitialPolicy(page);
  await page.getByRole('button', { name: 'Yeni kural sürümü kaydet' }).click();
  await expect(page.getByRole('heading', { name: 'Sürüm 1' })).toBeVisible();

  await page.evaluate(async () => fetch('/api/backend/workspaces', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hospitalName: 'Ortak Etiket Hastanesi', unitName: 'İkinci Birim' }),
  }));
  await page.reload();
  const viewerWorkspace = await page.locator('select[aria-label="Çalışma alanı"] option').nth(1).getAttribute('value');
  await page.getByLabel('Çalışma alanı').selectOption(viewerWorkspace!);
  await page.getByRole('link', { name: 'Kural ayarları' }).click();
  await expect(page.getByText('Salt okunur görünüm.')).toBeVisible();
  await expect(page.getByText('Henüz kural sürümü yok')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Yeni kural sürümü kaydet' })).toHaveCount(0);

  const foreignContext = await browser.newContext();
  const foreignPage = await foreignContext.newPage();
  await createWorkspace(foreignPage, 'rules-foreign@example.test');
  const foreignRead = await foreignPage.request.get(`/api/backend/workspaces/${ownerWorkspace}/rule-set`);
  expect(foreignRead.status()).toBe(403);
  const foreignHistory = await foreignPage.request.get(`/api/backend/workspaces/${ownerWorkspace}/rule-set/versions`);
  expect(foreignHistory.status()).toBe(403);
  await foreignContext.close();
});
