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

test('calendar leave dialog supports keyboard focus, all leave labels and success feedback on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('availability-keyboard@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Hastane adı').fill('Erişilebilirlik Hastanesi');
  await page.getByLabel('Birim adı').fill('Acil Servis');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  await page.getByRole('link', { name: 'İzin ve uygunluk' }).click();

  const dateButton = page.getByRole('button', { name: dayButtonName(2), exact: true });
  await dateButton.click();
  const dialog = page.getByRole('dialog', { name: 'İzin veya mazeret ekle' });
  await expect(dialog).toBeVisible();
  await expect(page.getByLabel('Başlangıç tarihi')).toBeFocused();
  await page.getByRole('button', { name: 'Pencereyi kapat' }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Kaydı ekle' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(dateButton).toBeFocused();

  await dateButton.click();
  await page.getByLabel('Personel').selectOption({ label: 'Test Hemşire 01' });
  await page.getByLabel('İzin türü').selectOption('PERSONAL');
  await page.getByRole('button', { name: 'Kaydı ekle' }).click();
  await expect(page.locator('p[role="status"]').filter({ hasText: 'Kayıt başarıyla eklendi' })).toBeVisible();
  await expect(page.getByText('Mazeret izni', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: dayButtonName(3), exact: true }).click();
  await page.getByLabel('Personel').selectOption({ label: 'Test Hemşire 02' });
  await page.getByLabel('İzin türü').selectOption('UNPAID');
  await page.getByRole('button', { name: 'Kaydı ekle' }).click();
  await expect(page.getByRole('heading', { name: /Test Hemşire 02 · Ücretsiz izin/ })).toBeVisible();
  const statusContrast = await page.locator('p[role="status"]').evaluateAll((elements) => elements.map((element) => {
    const luminance = (value: string) => {
      const lab = value.match(/^lab\(([\d.]+)/u);
      if (lab) {
        const lightness = Number(lab[1]);
        const fy = (lightness + 16) / 116;
        return fy > 6 / 29 ? fy ** 3 : 3 * (6 / 29) ** 2 * (fy - 4 / 29);
      }
      const channels = value.match(/[\d.]+/gu)?.slice(0, 3).map((channel) => Number(channel) / 255) ?? [0, 0, 0];
      return channels.map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    };
    const style = getComputedStyle(element);
    const foreground = luminance(style.color);
    const background = luminance(style.backgroundColor);
    return { contrast: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05), color: style.color, background: style.backgroundColor, className: (element as HTMLElement).className };
  }));
  expect(statusContrast.length).toBeGreaterThan(1);
  expect(Math.min(...statusContrast.map(({ contrast }) => contrast)), JSON.stringify(statusContrast)).toBeGreaterThanOrEqual(4.5);
  const mobileLayout = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    overflowing: [...document.querySelectorAll<HTMLElement>('body *')]
      .map((element) => ({ tag: element.tagName, text: element.innerText?.slice(0, 32), right: Math.round(element.getBoundingClientRect().right), width: Math.round(element.getBoundingClientRect().width) }))
      .filter((element) => element.right > document.documentElement.clientWidth + 1)
      .slice(0, 8),
  }));
  expect(mobileLayout.scrollWidth, JSON.stringify(mobileLayout)).toBeLessThanOrEqual(mobileLayout.clientWidth);
  await page.setViewportSize({ width: 768, height: 900 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(768);
});
