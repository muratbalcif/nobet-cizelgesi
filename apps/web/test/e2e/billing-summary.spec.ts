import { expect, test } from '@playwright/test';

test('workspace owner sees tenant-scoped plan and usage without a checkout', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('billing-owner@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Hastane adı').fill('Sentetik Deneme Hastanesi');
  await page.getByLabel('Birim adı').fill('Deneme Birimi');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  await expect(page.getByRole('heading', { name: 'Deneme Birimi' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Paket ve kullanım' })).toContainText('Deneme');
  await expect(page.getByRole('region', { name: 'Paket ve kullanım' })).toContainText('Aktif personel');
  await expect(page.getByRole('region', { name: 'Paket ve kullanım' })).toContainText('Canlı ödeme henüz etkin değil');
  await expect(page.getByRole('button', { name: /Ödeme|Satın al|Checkout/i })).toHaveCount(0);
});

test('viewer cannot query subscription details of another workspace or make billing mutations', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('billing-viewer@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Hastane adı').fill('Sentetik Görüntüleme Hastanesi');
  await page.getByLabel('Birim adı').fill('İlk Birim');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  const second = await page.evaluate(async () => {
    const response = await fetch('/api/backend/workspaces', {
      method: 'POST', headers: {'content-type':'application/json'},
      body:JSON.stringify({hospitalName:'Sentetik Görüntüleme Hastanesi', unitName:'İkinci Birim'}),
    });
    return {status:response.status, body:await response.json() as {id:string}};
  });
  expect(second.status).toBe(201);
  await page.reload();
  await page.getByLabel('Çalışma alanı').selectOption(second.body.id);
  await expect(page.getByRole('region', {name:'Paket ve kullanım'})).toHaveCount(0);
  const denied = await page.evaluate(async id => {
    const response=await fetch(`/api/backend/workspaces/${id}/billing`);
    return response.status;
  }, second.body.id);
  expect(denied).toBe(403);
  const deniedMutation = await page.evaluate(async id => {
    const response=await fetch(`/api/backend/workspaces/${id}/billing`,{
      method:'POST',headers:{'content-type':'application/json'},body:'{}',
    });
    return response.status;
  }, second.body.id);
  expect(deniedMutation).toBe(404);
});
