import { expect, test } from '@playwright/test';

test('protected page redirects visitors to login', async ({ page }) => {
  await page.goto('/app');
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fapp/);
  await expect(page.getByRole('heading', { name: 'Nöbet çizelgenizi yönetin' })).toBeVisible();
});

test('registration requires email verification before login', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('İş e-postası').fill('new-user@example.test');
  await page.getByLabel('Parola (en az 12 karakter)').fill('Password123!');
  await page.getByLabel('Parolayı doğrula').fill('Password123!');
  await page.getByRole('button', { name: 'Hesap oluştur ve doğrulamaya geç' }).click();
  await expect(page.getByRole('heading', {name: 'E-posta adresinizi kontrol edin'})).toBeVisible();

  await page.goto('/login');
  await page.getByLabel('E-posta').fill('new-user@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.getByText('Giriş yapılamadı. Bilgilerinizi ve e-posta doğrulamanızı kontrol edin.')).toBeVisible();

  await page.goto(`/verify-email?token=${'a'.repeat(64)}`);
  await expect(page.getByRole('heading', { name: 'E-posta adresiniz doğrulandı' })).toBeVisible();
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('new-user@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText('Henüz bir çalışma alanınız yok')).toBeVisible();
});

test('Firebase-only verification resend never falls back to the SMTP API', async ({ page }) => {
  let smtpFallbackCalled = false;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/auth/resend-verification')) smtpFallbackCalled = true;
  });
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('potential-member@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', {name: 'E-postamı doğrulamak için yeni bağlantı gönder'}).click();
  await expect(page.getByRole('status')).toContainText('Firebase ile doğrulama şu anda kullanılamıyor');
  expect(smtpFallbackCalled).toBe(false);
});

test('registration validates password confirmation before calling the backend', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('İş e-postası').fill('confirmation@example.test');
  await page.getByLabel('Parola (en az 12 karakter)').fill('Password123!');
  await page.getByLabel('Parolayı doğrula').fill('NotTheSame123!');
  await page.getByRole('button', {name:'Hesap oluştur ve doğrulamaya geç'}).click();
  await expect(page.locator('p[role="alert"]')).toContainText('Parolaların eşleştiğinden');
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
  await page.getByLabel('Kurum adı').fill('Örnek Hastane');
  await page.getByLabel('Sektör').selectOption('HEALTHCARE');
  await page.getByLabel('Birim adı').fill('Acil Servis');
  await page.getByLabel('Saat dilimi').selectOption('Europe/London');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  await expect(page.getByRole('heading', { name: 'Acil Servis' })).toBeVisible();
  await expect(page.getByText('Toplam personel')).toBeVisible();
  await expect(page.getByText('18', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Yaklaşan vardiyalar' })).toBeVisible();
  await expect(page.getByText('Gündüz · Hazır çizelge')).toBeVisible();
  await expect(page.getByText('Planlama kuralı eklenmemiş')).toBeVisible();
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

test('new workspace dashboard guides a manager through setup in the intended order', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('guided-setup@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Kurum adı').fill('Rehber Hastanesi');
  await page.getByLabel('Birim adı').fill('Acil Servis');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();

  const steps = page.getByRole('list', { name: 'İlk çizelge için kurulum adımları' }).getByRole('listitem');
  await expect(steps).toHaveCount(5);
  await expect(steps.nth(0)).toContainText('Kurum ve birim');
  await expect(steps.nth(0)).toContainText('Tamamlandı');
  await expect(steps.nth(1)).toContainText('Personel');
  await expect(steps.nth(1)).toContainText('Personel listesine git');
  await expect(steps.nth(2)).toContainText('Vardiya türleri');
  await expect(steps.nth(2)).toContainText('Vardiya türlerini tanımla');
  await expect(steps.nth(3)).toContainText('Planlama kuralları');
  await expect(steps.nth(3)).toContainText('Sıradaki adım');
  await expect(steps.nth(4)).toContainText('Nöbet çizelgesi');
  await expect(steps.nth(4).getByRole('link', { name: 'Çizelgeyi aç' })).toHaveAttribute('href', '/app/cizelge');
});

test('owner manages workspace personnel with search, filters, paging and soft deactivation', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('personnel@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Kurum adı').fill('Personel Hastanesi');
  await page.getByLabel('Birim adı').fill('Acil Servis');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  await page.getByRole('link', { name: 'Personel durumunu incele' }).click();

  await expect(page.getByRole('heading', { name: 'Personel' })).toBeVisible();
  await expect(page.getByText('Test Hemşire 01')).toBeVisible();
  await page.getByRole('button', { name: 'Sonraki' }).click();
  await expect(page.getByText('Test Hemşire 11')).toBeVisible();
  await page.getByRole('button', { name: 'Önceki' }).click();
  await page.getByLabel('Meslek').selectOption('NURSE');
  await page.getByLabel('Yetkinlik veya birim').fill('ACLS');
  await page.getByLabel('Durum').selectOption('');
  await page.getByRole('button', { name: 'Filtreleri uygula' }).click();
  await page.getByLabel('Yetkinlik veya birim').fill('');
  await page.getByRole('button', { name: 'Filtreleri uygula' }).click();

  await page.getByRole('button', { name: 'Personel ekle' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Ad soyad').fill('Deniz Test');
  await form.getByLabel('Meslek').selectOption('NURSE');
  await expect(form.getByText(/FTE, tam zamanlı eşdeğeridir/)).toBeVisible();
  await form.getByLabel('Yetkinlikler / çalıştığı birimler').fill('yoğun bakım');
  await form.getByLabel('Çalışma oranı (FTE)').fill('0,04');
  await form.getByRole('button', { name: 'Personeli kaydet' }).click();
  await expect(page.getByText('Deniz Test')).toBeVisible();
  await expect(page.getByText('Yoğun Bakım')).toBeVisible();
  await expect(page.getByText('0,04')).toBeVisible();

  const deniz = page.getByRole('row').filter({ hasText: 'Deniz Test' });
  await deniz.getByRole('button', { name: 'Düzenle' }).click();
  await page.getByRole('dialog').getByLabel('Ad soyad').fill('Deniz Güncel');
  await page.getByRole('dialog').getByRole('button', { name: 'Personeli kaydet' }).click();
  await expect(page.getByText('Deniz Güncel')).toBeVisible();

  const updated = page.getByRole('row').filter({ hasText: 'Deniz Güncel' });
  await updated.getByRole('button', { name: 'Pasifleştir' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Evet, pasifleştir' }).click();
  await expect(updated.getByText('Pasif')).toBeVisible();
  await updated.getByRole('button', { name: 'Etkinleştir' }).click();
  await expect(updated.getByText('Aktif')).toBeVisible();

  await page.getByLabel('Personel ara').fill('Deniz Güncel');
  await page.getByRole('button', { name: 'Filtreleri uygula' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Deniz Güncel' })).toBeVisible();
  await expect(page.getByText('1 personel bulundu')).toBeVisible();
});

test('workspace selection survives personnel navigation and old tenant rows clear on switch', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('multiple-workspaces@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Kurum adı').fill('Birinci Hastane');
  await page.getByLabel('Birim adı').fill('İlk Birim');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();

  const createdSecond = await page.evaluate(async () => fetch('/api/backend/workspaces', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hospitalName: 'İkinci Hastane', unitName: 'İkinci Birim' }),
  }).then(async (response) => {
    const body = await response.json() as { id: string };
    return { status: response.status, body };
  }));
  expect(createdSecond.status).toBe(201);
  await page.reload();
  const workspaceSelect = page.getByLabel('Çalışma alanı');
  await expect(workspaceSelect).toHaveCount(1);
  await workspaceSelect.selectOption(createdSecond.body.id);
  await expect(page.getByRole('heading', { name: 'İkinci Birim' })).toBeVisible();
  await page.getByRole('link', { name: 'Personel durumunu incele' }).click();

  await expect(workspaceSelect).toHaveValue(createdSecond.body.id);
  await expect(page.getByText('Personel listesi alınamadı. Bağlantınızı kontrol edip yeniden deneyin.')).toBeVisible();
  const firstWorkspace = await page.evaluate(() => [...document.querySelectorAll<HTMLSelectElement>('[aria-label="Çalışma alanı"] option')]
    .find((option) => option.textContent?.includes('İlk Birim'))?.value ?? '');
  await workspaceSelect.selectOption(firstWorkspace);
  await expect(page.getByText('Test Hemşire 01')).toBeVisible();
  await workspaceSelect.selectOption(createdSecond.body.id);
  await expect(page.getByText('Personel listesi alınamadı. Bağlantınızı kontrol edip yeniden deneyin.')).toBeVisible();
  await expect(page.getByText('Test Hemşire 01')).toHaveCount(0);
});

test('generic onboarding lets an owner choose the security sector', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('gp02-security@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await page.getByLabel('Kurum adı').fill('Örnek Güvenlik Kurumu');
  await page.getByLabel('Sektör').selectOption('SECURITY');
  await page.getByLabel('Birim adı').fill('Saha Ekibi');
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  await expect(page.getByRole('heading', { name: 'Saha Ekibi' })).toBeVisible();
  const sectors = await page.evaluate(async () => {
    const response = await fetch('/api/backend/workspaces');
    return response.json() as Promise<Array<{ name: string; industryCode: string }>>;
  });
  expect(sectors.some((row) => row.name === 'Örnek Güvenlik Kurumu' && row.industryCode === 'SECURITY')).toBe(true);
});

test('municipality can define professions and a second department without healthcare defaults', async ({page}) => {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill('municipality-setup@example.test');
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button',{name:'Giriş yap'}).click();
  await page.getByLabel('Kurum adı').fill('Örnek Belediye');
  await page.getByLabel('Sektör').selectOption('PUBLIC_SERVICES');
  await page.getByLabel('Birim adı').fill('Zabıta Müdürlüğü');
  await page.getByRole('button',{name:'Çalışma alanı oluştur'}).click();
  await expect(page.getByRole('heading',{name:'Meslekler / görev kategorileri'})).toBeVisible();
  await expect(page.getByLabel('Meslek yönetimi')).not.toContainText('Hemşire');
  await page.getByLabel('Yeni meslek adı').fill('Zabıta memuru');
  await page.getByRole('button',{name:'Meslek ekle'}).click();
  await expect(page.getByLabel('Meslek yönetimi')).toContainText('Zabıta memuru');
  await page.getByLabel('Yeni birim adı').fill('İtfaiye');
  await page.getByRole('button',{name:'Birim ekle'}).click();
  await expect(page.getByLabel('Kurum birimleri')).toContainText('İtfaiye');
  await page.getByRole('link',{name:'Personel durumunu incele'}).click();
  await page.getByRole('button',{name:'Personel ekle'}).click();
  await expect(page.getByRole('dialog').getByLabel('Görev kategorisi')).toContainText('Zabıta memuru');
  await expect(page.getByRole('dialog').getByLabel('Bağlı birim')).toContainText('İtfaiye');
  await expect(page.getByRole('dialog')).not.toContainText('Hemşire');
  await expect(page.getByLabel('Meslek')).toContainText('Zabıta memuru');
});
