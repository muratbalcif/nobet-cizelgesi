import { expect, test } from '@playwright/test';

async function loginAndCreateWorkspace(page: import('@playwright/test').Page, email: string, unit = 'Acil Servis') {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Parola').fill('Password123!');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.getByLabel('Hastane adı').fill('Sentetik Hastane');
  await page.getByLabel('Birim adı').fill(unit);
  await page.getByRole('button', { name: 'Çalışma alanı oluştur' }).click();
  await expect(page.getByRole('heading', { name: unit })).toBeVisible();
}

test('calendar filters revisions, highlights capacity and external verification, and switches views', async ({ page }) => {
  await loginAndCreateWorkspace(page, 'calendar-view@example.test');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Nöbet çizelgesi', exact: true })).toBeVisible();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await expect(page.getByRole('heading', { name: 'Kasım 2026' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Personel matrisi' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Aylık görünüm' }).click();
  await expect(page.getByRole('gridcell', { name: /2 Kasım Pazartesi.*1 vardiya/u }).getByTitle('Test Hemşire 01, Hemşire')).toBeVisible();
  await expect(page.getByText('1 kişi eksik')).toBeVisible();
  await expect(page.getByRole('grid', { name: 'Aylık nöbet görünümü' }).getByText('Taslak', { exact: true })).toBeVisible();
  await expect(page.getByText('Doğrulanmamış dış görevlendirme', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Europe/Istanbul')).toBeVisible();

  await page.getByRole('button', { name: '2 Kasım Pazartesi seç' }).click();
  await page.getByRole('button', { name: 'Haftalık görünüm' }).click();
  await expect(page.getByRole('grid', { name: 'Haftalık nöbet görünümü' })).toBeVisible();
  await expect(page.getByRole('grid').getByRole('row')).toHaveCount(2);
  await expect(page.getByRole('article').filter({ hasText: 'Gündüz vardiyası' })).toBeVisible();
  const selectedDay = page.getByRole('button', { name: '2 Kasım Pazartesi seç' });
  await selectedDay.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: '3 Kasım Salı seç' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(selectedDay).toBeFocused();
  await page.getByRole('button', { name: 'Önceki hafta' }).click();
  await expect(page.getByRole('article').filter({ hasText: 'Ekim gündüz vardiyası' })).toBeVisible();
  await page.getByRole('button', { name: 'Sonraki hafta' }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('article').filter({ hasText: 'Gündüz vardiyası' })).toBeVisible();
  await page.getByRole('button', { name: 'Aylık görünüm' }).click();
  await page.getByLabel('Personel filtresi').selectOption({ label: 'Test Hemşire 02' });
  await expect(page.getByRole('article').filter({ hasText: 'Test Hemşire 02' })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Test Hemşire 01' })).toHaveCount(0);
  await page.getByLabel('Vardiya filtresi').selectOption({ label: 'Nöbet' });
  await expect(page.getByRole('article').filter({ hasText: 'Nöbet' })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Gece vardiyası' })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Gündüz vardiyası' })).toHaveCount(0);
});

test('revision history lists metadata, compares snapshots and creates a draft without editing the publication', async ({ page }) => {
  await loginAndCreateWorkspace(page, 'revision-history@example.test', 'Sürükle Bırak Birimi');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');

  const history = page.getByRole('region', { name: 'Revizyon geçmişi' });
  await expect(history.getByRole('heading', { name: 'Revizyon 2' })).toBeVisible();
  await expect(history.getByRole('heading', { name: 'Revizyon 1' })).toBeVisible();
  await expect(history.getByText(/Kullanıcı|kullanıcı/u).first()).toBeVisible();
  await history.getByRole('button', { name: 'Revizyonları karşılaştır' }).click();
  await expect(history.getByRole('region', { name: 'Revizyon karşılaştırma sonucu' })).toContainText('Revizyon 1 → Revizyon 2');

  await history.getByRole('button', { name: 'Son yayından yeni taslak oluştur' }).click();
  await expect(history.getByText('Yayımlanmış revizyon korundu; yeni taslak oluşturuldu.')).toBeVisible();
  await expect(history.getByRole('heading', { name: 'Revizyon 3' })).toBeVisible();
  await expect(history.getByRole('heading', { name: 'Revizyon 1' })).toBeVisible();
});

test('calendar handles empty and failed API states with retry', async ({ page }) => {
  await loginAndCreateWorkspace(page, 'calendar-empty@example.test', 'Boş Birim');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await expect(page.getByText('Bu ay için nöbet kaydı yok')).toBeVisible();

  await page.context().clearCookies();
  await loginAndCreateWorkspace(page, 'calendar-loading@example.test', 'Yavaş Birim');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await expect(page.getByText('Nöbet çizelgesi yükleniyor')).toBeVisible();
  await expect(page.getByText('Bu ay için nöbet kaydı yok')).toBeVisible();

  await page.context().clearCookies();
  await loginAndCreateWorkspace(page, 'calendar-error@example.test', 'API Hatası Birimi');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await expect(page.getByText('Nöbet çizelgesi alınamadı. Bağlantıyı kontrol edip yeniden deneyin.')).toBeVisible();
  await page.getByRole('button', { name: 'Yeniden dene' }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByRole('button', { name: 'Aylık görünüm' }).click();
  await expect(page.getByTitle('Test Hemşire 01, Hemşire')).toBeVisible();
});

test('schedule calendar downloads the selected explicit revision as A3 personnel matrix PDF', async ({ page }) => {
  await loginAndCreateWorkspace(page, 'calendar-pdf@example.test', 'PDF Acil Birimi');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByLabel('PDF kağıt boyutu').selectOption('A3');
  await page.getByLabel('PDF düzeni').selectOption('matrix');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF indir', exact: true }).click();
  const download = await downloadPromise;
  await expect(download.suggestedFilename()).toMatch(/nobet-cizelgesi-r2-a3-matrix\.pdf/u);
});

test('revision history can export an older published snapshot while a newer draft exists', async ({ page }) => {
  await loginAndCreateWorkspace(page, 'calendar-pdf-history@example.test', 'PDF Geçmiş Birimi');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByLabel('PDF kağıt boyutu').selectOption('A4');
  await page.getByLabel('PDF düzeni').selectOption('detail');
  const history = page.getByRole('region', { name: 'Revizyon geçmişi' });
  await expect(history.getByRole('heading', { name: 'Revizyon 1' })).toBeVisible();
  await expect(history.getByRole('heading', { name: 'Revizyon 2' })).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await history.getByRole('button', { name: 'Revizyon 1 PDF indir' }).click();
  await expect(await downloadPromise.then((download) => download.suggestedFilename())).toMatch(/nobet-cizelgesi-r1-a4-detail\.pdf/u);
});

test('calendar downloads an XLSX workbook for the selected explicit revision', async ({ page }) => {
  await loginAndCreateWorkspace(page, 'calendar-xlsx@example.test', 'Excel Acil Birimi');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByLabel('Dışa aktarma revizyonu').selectOption({ index: 0 });
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Excel indir', exact: true }).click();
  const download = await downloadPromise;
  await expect(download.suggestedFilename()).toBe('nobet-cizelgesi-r2.xlsx');
  const stream = await download.createReadStream();
  const firstChunk = await stream?.[Symbol.asyncIterator]().next();
  expect([...firstChunk.value.subarray(0, 2)]).toEqual([0x50, 0x4b]);
});

test('revision history can export an older published XLSX after a newer draft exists', async ({ page }) => {
  await loginAndCreateWorkspace(page, 'calendar-xlsx-history@example.test', 'Excel Geçmiş Birimi');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  const history = page.getByRole('region', { name: 'Revizyon geçmişi' });
  await expect(history.getByRole('heading', { name: 'Revizyon 1' })).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await history.getByRole('button', { name: 'Revizyon 1 Excel indir' }).click();
  await expect(await downloadPromise.then((download) => download.suggestedFilename())).toBe('nobet-cizelgesi-r1.xlsx');
});

test('calendar tenant switch replaces rows and remains usable on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await loginAndCreateWorkspace(page, 'calendar-tenant@example.test', 'İlk Birim');
  const second = await page.evaluate(async () => fetch('/api/backend/workspaces', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hospitalName: 'İkinci Hastane', unitName: 'İkinci Birim' }),
  }).then((response) => response.json() as Promise<{ id: string }>));
  await page.reload();
  await page.getByLabel('Çalışma alanı').selectOption(second.id);
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByRole('button', { name: 'Aylık görünüm' }).click();
  await expect(page.getByRole('region', { name: 'PDF ve Excel dışa aktarma' })).toHaveCount(0);
  await page.getByLabel('Görüntülenecek gün').fill('2026-11-02');
  await expect(page.getByRole('region', { name: 'Günlük nöbet listesi' }).getByText('İkinci Birim Personel 01', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Günlük nöbet listesi' }).getByText('Test Hemşire 01', { exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('desktop personnel matrix shows weekends, configured holidays, night shifts and explicit external warnings', async ({ page }) => {
  await loginAndCreateWorkspace(page, 'calendar-matrix@example.test', 'Acil Servis');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByRole('button', { name: 'Personel matrisi' }).click();

  const matrix = page.getByRole('table', { name: 'Personel matrisi' });
  await expect(matrix).toBeVisible();
  await expect(matrix.getByRole('rowheader', { name: 'Test Hemşire 01' })).toBeVisible();
  await expect(matrix.getByRole('columnheader', { name: /2 Kasım Pazartesi/u })).toBeVisible();
  await expect(matrix.getByText('Hafta sonu', { exact: true }).first()).toBeVisible();
  await expect(matrix.getByText('Tatil: Acil Servis Kurum Tatili', { exact: true })).toBeVisible();
  await expect(matrix.getByText('Gece vardiyası', { exact: true }).first()).toBeVisible();
  await expect(matrix.getByText('Doğrulanmamış dış görevlendirme', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});

test('mobile calendar presents one day at a time with readable cards and personnel rows', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await loginAndCreateWorkspace(page, 'calendar-mobile@example.test', 'Acil Servis');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByRole('button', { name: 'Aylık görünüm' }).click();
  await page.getByLabel('Görüntülenecek gün').fill('2026-11-02');
  await expect(page.getByRole('region', { name: 'Günlük nöbet listesi' })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Gündüz vardiyası' })).toBeVisible();
  await page.getByRole('button', { name: 'Sonraki gün' }).click();
  await expect(page.getByRole('article').filter({ hasText: 'Gece vardiyası' })).toBeVisible();
  await page.getByRole('button', { name: 'Personel matrisi' }).click();
  await expect(page.getByRole('region', { name: 'Günlük personel listesi' })).toBeVisible();
  const dailyPersonnel = page.getByRole('region', { name: 'Günlük personel listesi' });
  await expect(page.getByLabel('Matriste görüntülenecek gün')).toHaveValue('2026-11-03');
  await expect(dailyPersonnel.getByRole('heading', { name: 'Test Hemşire 01' })).toBeVisible();
  await expect(dailyPersonnel.getByRole('heading', { name: 'Test Hemşire 02' }).locator('..').getByText('Nöbet', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('tablet matrix keeps horizontal scrolling inside its own region', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await loginAndCreateWorkspace(page, 'calendar-tablet@example.test', 'Acil Servis');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByRole('button', { name: 'Personel matrisi' }).click();
  await expect(page.getByRole('table', { name: 'Personel matrisi' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(768);
});

test('calendar previews a dragged available person and commits only after the server accepts it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1800 });
  await loginAndCreateWorkspace(page, 'calendar-drag@example.test', 'Sürükle Bırak Birimi');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByRole('button', { name: 'Aylık görünüm' }).click();
  const target = page.getByRole('grid', { name: 'Aylık nöbet görünümü' }).getByRole('article', { name: 'Nöbet, Kasım çizelgesi' });
  const employee = page.getByRole('region', { name: 'Vardiyaya sürüklenecek personel' }).getByText('Test Hemşire 04', { exact: true });
  await expect(employee).toHaveAttribute('draggable', 'true');
  await employee.dragTo(target);
  await expect(page.getByRole('button', { name: 'Önizlemeyi geri al' })).toBeVisible();
  await expect(target.getByText('Test Hemşire 04', { exact: true })).toHaveCount(0);
  await expect(target.getByLabel('Atama önizlemesi')).toContainText(/atama önizlemesi/u);
  await page.getByRole('button', { name: 'Değişikliği doğrula ve kaydet' }).click();
  await expect(page.getByRole('status')).toContainText('sunucu tarafından doğrulanıp kaydedildi');
  await expect(target.getByText('Test Hemşire 04', { exact: true })).toBeVisible();
});

test('calendar drag swaps two assignments atomically and updates from the refreshed server read', async ({ page }) => {
  let assignmentStatus: number | undefined;
  let assignmentResponseDetail = '';
  page.on('response', async (response) => { if (response.url().includes('/assignments')) { assignmentStatus = response.status(); assignmentResponseDetail = `${response.status()} ${response.url()} ${await response.text()}`; } });
  await loginAndCreateWorkspace(page, 'calendar-swap@example.test', 'Sürükle Bırak Birimi');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByRole('button', { name: 'Aylık görünüm' }).click();
  const grid = page.getByRole('grid', { name: 'Aylık nöbet görünümü' });
  const target = grid.getByRole('article', { name: 'Nöbet, Kasım çizelgesi' });
  const source = grid.getByRole('article', { name: 'Gece ek vardiya, Kasım çizelgesi' });
  await source.getByText('Test Hemşire 03', { exact: true }).dragTo(target);
  await expect(page.getByLabel('Atama önizlemesi')).toContainText(/değişim önizlemesi/u);
  await expect(target.getByText('Test Hemşire 03', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Değişikliği doğrula ve kaydet' }).click();
  await expect.poll(() => assignmentStatus).not.toBeUndefined();
  expect(assignmentStatus, assignmentResponseDetail).toBe(200);
  await expect(target.getByText('Test Hemşire 03', { exact: true })).toBeVisible();
  await expect(source.getByText('Test Hemşire 02', { exact: true })).toBeVisible();
});

test('calendar drag moves an assigned person from its source shift into an open slot', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1800 });
  await loginAndCreateWorkspace(page, 'calendar-move@example.test', 'Sürükle Bırak Birimi');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByRole('button', { name: 'Aylık görünüm' }).click();
  const grid = page.getByRole('grid', { name: 'Aylık nöbet görünümü' });
  const source = grid.getByRole('article', { name: 'Gece ek vardiya, Kasım çizelgesi' });
  const target = grid.getByRole('article', { name: 'Gündüz boş vardiya, Kasım çizelgesi' });
  await source.getByText('Test Hemşire 03', { exact: true }).dragTo(target);
  await expect(target.getByLabel('Atama önizlemesi')).toContainText(/taşıma önizlemesi/u);
  await expect(source.getByText('Test Hemşire 03', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Değişikliği doğrula ve kaydet' }).click();
  await expect(page.getByRole('status')).toContainText('sunucu tarafından doğrulanıp kaydedildi');
  await expect(source.getByText('Test Hemşire 03', { exact: true })).toHaveCount(0);
  await expect(target.getByText('Test Hemşire 03', { exact: true })).toBeVisible();
});

test('server rejection discards the proposed assignment without changing the calendar', async ({ page }) => {
  await loginAndCreateWorkspace(page, 'calendar-drag-reject@example.test', 'Geçersiz Atama');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByRole('button', { name: 'Aylık görünüm' }).click();
  const target = page.getByRole('grid', { name: 'Aylık nöbet görünümü' }).getByRole('article', { name: 'Nöbet, Kasım çizelgesi' });
  await page.getByLabel('Düzenlenecek vardiya').selectOption({ label: '2026-11-03 · Nöbet · 1/2' });
  await page.getByLabel('Taşınacak personel').selectOption({ label: 'Test Hemşire 04' });
  await page.getByRole('button', { name: 'Önizlemeyi göster' }).click();
  await expect(target.getByLabel('Atama önizlemesi')).toContainText(/atama önizlemesi/u);
  await page.getByRole('button', { name: 'Değişikliği doğrula ve kaydet' }).click();
  await expect(page.getByRole('region', { name: 'Nöbet atama düzenleme' }).getByRole('alert')).toContainText('Personelin başka bir vardiyasıyla çakışıyor. Çizelge değişmedi.');
  await expect(target.getByLabel('Atama önizlemesi')).toHaveCount(0);
  await expect(target.getByText('Test Hemşire 04', { exact: true })).toHaveCount(0);
});

test('stale concurrent edit returns 409 and rolls back the calendar preview', async ({ page }) => {
  let assignmentResponse: { status: number; code: string } | undefined;
  page.on('response', async (response) => {
    if (!response.url().includes('/assignments')) return;
    assignmentResponse = { status: response.status(), code: String((await response.json()).code ?? '') };
  });
  await loginAndCreateWorkspace(page, 'calendar-stale-edit@example.test', 'Eski Revizyon');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByRole('button', { name: 'Aylık görünüm' }).click();
  const target = page.getByRole('grid', { name: 'Aylık nöbet görünümü' }).getByRole('article', { name: 'Nöbet, Kasım çizelgesi' });
  await page.getByLabel('Düzenlenecek vardiya').selectOption({ label: '2026-11-03 · Nöbet · 1/2' });
  await page.getByLabel('Taşınacak personel').selectOption({ label: 'Test Hemşire 04' });
  await page.getByRole('button', { name: 'Önizlemeyi göster' }).click();
  await expect(target.getByLabel('Atama önizlemesi')).toContainText(/atama önizlemesi/u);
  await page.getByRole('button', { name: 'Değişikliği doğrula ve kaydet' }).click();
  await expect.poll(() => assignmentResponse).toEqual({ status: 409, code: 'SCHEDULE_REVISION_VERSION_CONFLICT' });
  await expect(page.getByRole('region', { name: 'Nöbet atama düzenleme' }).getByRole('alert')).toContainText('Çizelge siz düzenlerken değişti');
  await expect(target.getByLabel('Atama önizlemesi')).toHaveCount(0);
  await expect(target.getByText('Test Hemşire 04', { exact: true })).toHaveCount(0);
  await expect(target.getByText('Test Hemşire 02', { exact: true })).toBeVisible();
});

test('touch selection and keyboard activation can propose and confirm without dragging; viewers have no editor', async ({ page }) => {
  let assignmentStatus: number | undefined;
  let assignmentResponseDetail = '';
  page.on('response', async (response) => { if (response.url().includes('/assignments')) { assignmentStatus = response.status(); assignmentResponseDetail = `${response.status()} ${response.url()} ${await response.text()}`; } });
  await page.setViewportSize({ width: 360, height: 800 });
  await loginAndCreateWorkspace(page, 'calendar-mobile-edit@example.test', 'Sürükle Bırak Birimi');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await page.getByRole('button', { name: 'Aylık görünüm' }).click();
  await page.getByLabel('Düzenlenecek vardiya').selectOption({ label: '2026-11-03 · Nöbet · 1/2' });
  await page.getByLabel('Taşınacak personel').selectOption({ label: 'Test Hemşire 04' });
  const previewButton = page.getByRole('button', { name: 'Önizlemeyi göster' });
  await previewButton.focus();
  await previewButton.press('Enter');
  await expect(page.getByLabel('Atama önizlemesi')).toContainText(/atama önizlemesi/u);
  const confirmButton = page.getByRole('button', { name: 'Değişikliği doğrula ve kaydet' });
  await confirmButton.focus();
  await confirmButton.press('Enter');
  await expect.poll(() => assignmentStatus).not.toBeUndefined();
  expect(assignmentStatus, assignmentResponseDetail).toBe(200);
  await expect(page.getByRole('status')).toContainText('sunucu tarafından doğrulanıp kaydedildi');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  await page.context().clearCookies();
  await loginAndCreateWorkspace(page, 'calendar-viewer-edit@example.test', 'İkinci Birim');
  await page.getByRole('link', { name: 'Nöbet çizelgesi', exact: true }).click();
  await page.getByLabel('Ay', { exact: true }).selectOption('11');
  await expect(page.getByRole('region', { name: 'Nöbet atama düzenleme' })).toHaveCount(0);
  const history = page.getByRole('region', { name: 'Revizyon geçmişi' });
  await expect(history.getByRole('button', { name: 'Revizyonları karşılaştır' })).toBeVisible();
  await expect(history.getByRole('button', { name: 'Son yayından yeni taslak oluştur' })).toHaveCount(0);
  await expect(history.getByRole('button', { name: /PDF indir/u })).toHaveCount(0);
  await expect(history.getByRole('button', { name: /Excel indir/u })).toHaveCount(0);
});
