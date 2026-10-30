import { expect, test } from '@playwright/test';

test('GP04 security workspace selects template and creates a new immutable profile version',async({page})=>{
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('gp04-security@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button',{name:'Giriş yap'}).click();
  await page.getByLabel('Kurum adı').fill('Sentetik Güvenlik');
  await page.getByLabel('Sektör').selectOption('SECURITY');
  await page.getByLabel('Birim adı').fill('Saha Operasyon');
  await page.getByRole('button',{name:'Çalışma alanı oluştur'}).click();
  await page.getByRole('link',{name:'Kural ayarları'}).click();
  await expect(page.getByRole('heading',{name:'Kural şablonları'})).toBeVisible();
  await expect(page.getByRole('note')).toContainText('GP-05');
  await expect(page.getByLabel('Sektör şablonu')).toHaveValue('BALANCED:1');
  await page.getByLabel('Minimum dinlenme (dakika)').fill('720');
  await page.getByRole('button',{name:'Yeni kural profili sürümü oluştur'}).click();
  await expect(page.getByText('Kaydedilmiş profil: v1',{exact:false})).toBeVisible();
  await page.getByLabel('Minimum dinlenme (dakika)').fill('780');
  await page.getByRole('button',{name:'Yeni kural profili sürümü oluştur'}).click();
  await expect(page.getByText('Kaydedilmiş profil: v2',{exact:false})).toBeVisible();
  const workspaceId=await page.getByLabel('Çalışma alanı').inputValue();
  const response=await page.request.get(`/api/backend/workspaces/${workspaceId}/rule-profiles/versions`);
  expect(response.status()).toBe(200);
  const data=await response.json() as {items:Array<{version:number}>};
  expect(data.items.map(x=>x.version)).toEqual([2,1]);
});
