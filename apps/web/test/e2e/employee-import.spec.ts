import { expect, test } from '@playwright/test';

test('owner previews CSV, maps columns, imports valid rows, and safely replays the idempotent batch', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('personnel@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Hastane adı').fill('Personel Hastanesi');
  await page.getByLabel('Birim adı').fill('Acil Servis');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  await page.getByRole('link', { name: 'Personel durumunu incele' }).click();

  await page.getByRole('button', { name: 'Dosyadan aktar' }).click();
  await page.getByLabel('CSV veya XLSX dosyası').setInputFiles({
    name: 'personel.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Ad Soyad,Meslek,FTE\nAktarım Başarılı,NURSE,0.8\nHatalı Satır,UNKNOWN,1\n', 'utf8'),
  });
  await page.getByRole('button', { name: 'Dosyayı önizle' }).click();
  await expect(page.getByText('Aktarım Başarılı')).toBeVisible();
  await page.getByLabel('Ad soyad sütunu').selectOption('0');
  await page.getByLabel('Meslek sütunu').selectOption('1');
  await page.getByLabel('FTE sütunu').selectOption('2');
  await page.getByRole('button', { name: 'Eşlemeyi önizle' }).click();
  await expect(page.getByText('1 aktarılabilir')).toBeVisible();
  await expect(page.getByText('PROFESSION_INVALID')).toBeVisible();

  await page.getByRole('button', { name: 'Geçerli personeli aktar' }).click();
  await expect(page.getByText('1 personel aktarıldı')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Geçerli personeli aktar' })).toBeDisabled();
  await expect(page.getByText('Aktarım Başarılı', { exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Hatalı Satır/u })).toBeVisible();

  await page.getByRole('button', { name: 'Aynı aktarımı tekrar gönder' }).click();
  await expect(page.getByText('Bu aktarım daha önce işlendi')).toBeVisible();
  await expect(page.getByText('13 personel bulundu')).toBeVisible();
});
