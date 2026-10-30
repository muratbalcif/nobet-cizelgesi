import { expect, test } from '@playwright/test';

function monthDate(day: number): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day)).toISOString().slice(0, 10);
}

function dayButtonName(day: number): string {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day));
  return `${date.toLocaleDateString('tr-TR', { timeZone: 'UTC' })} için kayıt ekle`;
}

test('manager creates and approves leave, adds unavailable days, and sees overlap feedback', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('availability-manager@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Hastane adı').fill('Uygunluk Hastanesi');
  await page.getByLabel('Birim adı').fill('Acil Servis');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  await page.getByRole('link', { name: 'İzin ve uygunluk' }).click();

  await expect(page.getByRole('heading', { name: 'İzin ve uygunluk' })).toBeVisible();
  await page.getByRole('button', { name: dayButtonName(2), exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'İzin veya mazeret ekle' })).toBeVisible();
  await expect(page.getByLabel('Başlangıç tarihi')).toHaveValue(monthDate(2));
  await expect(page.getByLabel('Bitiş tarihi')).toHaveValue(monthDate(2));
  await page.getByLabel('Personel').selectOption({ label: 'Test Hemşire 01' });
  await page.getByLabel('Kayıt türü').selectOption('LEAVE');
  await page.getByLabel('Başlangıç tarihi').fill(monthDate(2));
  await page.getByLabel('Bitiş tarihi').fill(monthDate(2));
  await page.getByRole('button', { name: 'Kaydı ekle' }).click();
  await expect(page.getByText('Onay bekliyor', { exact: true })).toBeVisible();
  await expect(page.locator('li[title]').filter({ hasText: 'Test Hemşire 01 · Yıllık izin · Onay bekliyor' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'İzni onayla' }).click();
  await expect(page.getByText('Onaylandı', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: dayButtonName(2), exact: true }).click();
  await page.getByLabel('Personel').selectOption({ label: 'Test Hemşire 01' });
  await page.getByRole('button', { name: 'Kaydı ekle' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('aynı personelin başka bir izin kaydı var');

  await page.getByRole('button', { name: 'Pencereyi kapat' }).click();
  await page.getByRole('button', { name: dayButtonName(5), exact: true }).click();
  await page.getByLabel('Kayıt türü').selectOption('UNAVAILABLE');
  await page.getByLabel('Başlangıç tarihi').fill(monthDate(5));
  await page.getByLabel('Bitiş tarihi').fill(monthDate(5));
  await page.getByRole('button', { name: 'Kaydı ekle' }).click();
  await expect(page.getByText('Nöbet tutamaz')).toBeVisible();

  await page.getByRole('button', { name: dayButtonName(7), exact: true }).click();
  await page.getByLabel('Kayıt türü').selectOption('PREFERENCE');
  await page.getByLabel('Vardiya tercihi').selectOption('NIGHT');
  await page.getByLabel('Tercih ağırlığı (1–5)').selectOption('4');
  await page.getByLabel('Başlangıç tarihi').fill(monthDate(7));
  await page.getByLabel('Bitiş tarihi').fill(monthDate(7));
  await page.getByRole('button', { name: 'Kaydı ekle' }).click();
  await expect(page.getByText('NIGHT tercihi (4/5)')).toBeVisible();
});

test('viewer can review the calendar but cannot create or decide records', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('availability-viewer@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Hastane adı').fill('Görüntüleme Hastanesi');
  await page.getByLabel('Birim adı').fill('İlk Birim');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  const secondWorkspace = await page.evaluate(async () => fetch('/api/backend/workspaces', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hospitalName: 'Görüntüleme Hastanesi', unitName: 'İkinci Birim' }),
  }).then(async (response) => ({ status: response.status, body: await response.json() as { id: string } })));
  expect(secondWorkspace.status).toBe(201);
  await page.reload();
  await page.getByLabel('Çalışma alanı').selectOption(secondWorkspace.body.id);
  await page.getByRole('link', { name: 'İzin ve uygunluk' }).click();
  await expect(page.getByText('Salt okunur görünüm.')).toBeVisible();
  await expect(page.getByRole('button', { name: /için kayıt ekle/ })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'İzni onayla' })).toHaveCount(0);
});
