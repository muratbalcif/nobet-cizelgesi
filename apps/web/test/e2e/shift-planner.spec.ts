import { expect, test } from '@playwright/test';

function monthDate(day: number): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day)).toISOString().slice(0, 10);
}

async function createWorkspace(page: import('@playwright/test').Page, unitName: string) {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill(`shift-${unitName === 'İkinci Birim' ? 'viewer' : 'manager'}@example.test`);
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Hastane adı').fill('Planlama Hastanesi');
  await page.getByLabel('Birim adı').fill(unitName === 'İkinci Birim' ? 'İlk Birim' : unitName);
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  return page.getByLabel('Çalışma alanı');
}

test('manager defines shift types and weekday/weekend/holiday staffing needs', async ({ page }) => {
  await createWorkspace(page, 'Acil Servis');
  await page.getByRole('link', { name: 'Vardiya planı' }).click();
  await expect(page.getByRole('heading', { name: 'Vardiya türleri ve ihtiyaç' })).toBeVisible();

  await page.getByLabel('Vardiya kodu').fill('GECE_A');
  await page.getByLabel('Görünen ad').fill('Gece A');
  await page.getByLabel('Gündüz/gece').selectOption('NIGHT');
  await page.getByLabel('Başlangıç saati').fill('20:00');
  await page.getByLabel('Süre').selectOption('720');
  await page.getByRole('button', { name: 'Vardiya türü ekle' }).click();
  await expect(page.getByText('Gece A · GECE_A')).toBeVisible();

  await page.getByLabel('Vardiya türü').selectOption({ label: 'Gece A · Gece' });
  await page.getByLabel('Gün türü').selectOption('WEEKDAY');
  await page.getByLabel('Haftanın günü').selectOption('');
  await page.getByLabel('Meslek').selectOption('NURSE');
  await page.getByLabel('Gerekli kişi sayısı').fill('4');
  await page.getByLabel('Gerekli yetkinlik veya birim (isteğe bağlı)').fill('ACLS');
  await page.getByRole('button', { name: 'İhtiyaç kuralı ekle' }).click();
  await expect(page.getByText('Hafta içi · Genel · 4 kişi')).toBeVisible();

  await page.getByLabel('Gün türü').selectOption('WEEKEND');
  await page.getByLabel('Haftanın günü').selectOption('');
  await page.getByLabel('Meslek').selectOption('DOCTOR');
  await page.getByLabel('Gerekli kişi sayısı').fill('2');
  await page.getByLabel('Gerekli yetkinlik veya birim (isteğe bağlı)').fill('Yoğun bakım');
  await page.getByRole('button', { name: 'İhtiyaç kuralı ekle' }).click();
  await expect(page.getByText('Hafta sonu · Genel · 2 kişi')).toBeVisible();

  await page.getByLabel('Gün türü').selectOption('HOLIDAY');
  await page.getByLabel('Meslek').selectOption('NURSE');
  await page.getByLabel('Gerekli kişi sayısı').fill('8');
  await page.getByLabel('Gerekli yetkinlik veya birim (isteğe bağlı)').fill('');
  await page.getByRole('button', { name: 'İhtiyaç kuralı ekle' }).click();
  await expect(page.getByText('Tatil · Genel · 8 kişi')).toBeVisible();

  await page.getByLabel('Tatil tarihi').fill(monthDate(15));
  await page.getByLabel('Tatil adı').fill('Birim tatili');
  await page.getByRole('button', { name: 'Tatil ekle' }).click();
  await expect(page.getByText('Birim tatili')).toBeVisible();
  await expect(page.getByText('8 Hemşire', { exact: false })).toBeVisible();
  await expect(page.getByText('20:00 Gece A · 8 Hemşire')).toBeVisible();
});

test('viewer sees daily needs read-only and cannot access a workspace without membership', async ({ page, browser }) => {
  await createWorkspace(page, 'İlk Birim');
  const ownerWorkspace = await page.evaluate(async () => fetch('/api/backend/workspaces', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hospitalName: 'Planlama Hastanesi', unitName: 'İkinci Birim' }),
  }).then(async (response) => ({ status: response.status, body: await response.json() as { id: string } })));
  expect(ownerWorkspace.status).toBe(201);
  await page.reload();
  await page.getByLabel('Çalışma alanı').selectOption(ownerWorkspace.body.id);
  await page.getByRole('link', { name: 'Vardiya planı' }).click();
  await expect(page.getByText('Salt okunur görünüm.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Vardiya türü ekle' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'İhtiyaç kuralı ekle' })).toHaveCount(0);
  const foreignContext = await browser.newContext();
  const foreignPage = await foreignContext.newPage();
  await foreignPage.goto('/login');
  await foreignPage.getByLabel('E-posta').fill('shift-foreign@example.test');
  await foreignPage.getByLabel('Parola').fill('Password123!');
  await foreignPage.getByRole('button', { name: 'Giriş yap' }).click();
  await foreignPage.getByLabel('Hastane adı').fill('Başka Hastane');
  await foreignPage.getByLabel('Birim adı').fill('Başka Birim');
  await foreignPage.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  const foreignWorkspaceId = await foreignPage.getByLabel('Çalışma alanı').inputValue();
  const foreignRead = await page.request.get(`/api/backend/workspaces/${foreignWorkspaceId}/shift-types`);
  expect(foreignRead.status()).toBe(403);
  await foreignContext.close();
});
