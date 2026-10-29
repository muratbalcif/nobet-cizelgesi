const { test } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { renderScheduleXlsx, safeSpreadsheetText } = require('../dist/modules/scheduling/infrastructure/schedule-xlsx-renderer');

const fixture = {
  workspaceId: 'workspace-synthetic', scheduleId: 'schedule-synthetic', revisionId: 'revision-synthetic', revisionVersion: 3,
  workspace: { name: '=1+1 Hastane', unitName: 'Çocuk Acil', timezone: 'Europe/Istanbul' },
  schedule: { name: 'Kasım Nöbeti', startDate: '2026-11-01', endDate: '2026-11-30', departmentName: 'Çocuk Acil' },
  revision: { revisionNumber: 2, status: 'PUBLISHED', createdAt: '2026-10-29T09:00:00.000Z', publishedAt: '2026-10-29T10:00:00.000Z', rulesetVersionId: 'ruleset-synthetic', generationJobId: 'job-synthetic', snapshotHash: 'sha256:synthetic' },
  shifts: [
    { id: 'shift-1', startsAt: '2026-11-01T17:00:00.000Z', endsAt: '2026-11-02T05:00:00.000Z', localDate: '2026-11-01', shiftName: '+Gece', period: 'NIGHT', requiredCount: 2, warningCodes: ['UNVERIFIED_EXTERNAL'], assignments: [{ employeeId: 'employee-1', fullName: '=HYPERLINK("https://invalid.test")', profession: 'NURSE' }, { employeeId: 'employee-2', fullName: 'Şule Işık', profession: 'NURSE' }] },
    { id: 'shift-2', startsAt: '2026-11-02T05:00:00.000Z', endsAt: '2026-11-02T17:00:00.000Z', localDate: '2026-11-02', shiftName: 'Gündüz', period: 'DAY', requiredCount: 1, warningCodes: [], assignments: [{ employeeId: 'employee-1', fullName: '=HYPERLINK("https://invalid.test")', profession: 'NURSE' }] },
  ],
  temporaryStaffing: [
    { displayName: '-Dış Personel', sourceUnitLabel: '\t=SUM(A1:A2)', startsAt: '2026-11-01T00:00:00.000Z', endsAt: '2026-11-05T00:00:00.000Z', status: 'UNVERIFIED_EXTERNAL' },
    { displayName: 'Onaylı Acil Destek', sourceUnitLabel: 'Yoğun Bakım', startsAt: '2026-11-06T00:00:00.000Z', endsAt: '2026-11-07T00:00:00.000Z', status: 'MANUALLY_CONFIRMED' },
  ],
};

test('XLSX opens with four report sheets, revision metadata, correct totals and print layout', async () => {
  const bytes = await renderScheduleXlsx(fixture);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  assert.deepEqual(workbook.worksheets.map(({ name }) => name), ['Aylık Çizelge', 'Kişi Toplamları', 'Vardiya Detayları', 'Geçici Personel Notları']);
  const month = workbook.getWorksheet('Aylık Çizelge');
  assert.equal(month.getCell('A2').value, 'Revizyon 2 · Yayımlandı · v3');
  assert.equal(month.views[0].ySplit, 5);
  assert.ok(month.autoFilter);
  assert.equal(month.autoFilter, `A5:H${month.rowCount}`);
  assert.ok(month.pageSetup.printArea);
  assert.equal(month.getCell('E6').value, 2);
  assert.equal(month.getCell('F6').value, 2);
  const totals = workbook.getWorksheet('Kişi Toplamları');
  assert.equal(totals.autoFilter, `A5:E${totals.rowCount}`);
  assert.equal(totals.getCell('C6').value, 2);
  assert.equal(totals.getCell('C7').value, 1);
  const details = workbook.getWorksheet('Vardiya Detayları');
  assert.equal(details.autoFilter, `A5:G${details.rowCount}`);
  assert.equal(details.getCell('B6').value, '2026-11-01');
  assert.equal(details.getCell('D6').value, '20:00');
  assert.equal(details.getCell('E6').value, '08:00 (+1 gün)');
  assert.equal(details.getCell('G6').value, 'UNVERIFIED_EXTERNAL');
  const temporary = workbook.getWorksheet('Geçici Personel Notları');
  assert.equal(temporary.autoFilter, `A5:F${temporary.rowCount}`);
  assert.equal(temporary.getCell('A7').value, 'UNVERIFIED_EXTERNAL');
  assert.equal(temporary.getCell('A8').value, 'MANUALLY_CONFIRMED');
  assert.match(String(temporary.getCell('F6').value), /kaynak birim onayı/iu);
});

test('formula-like and control-prefixed source strings are stored as inert spreadsheet text', async () => {
  for (const value of ['=1+1', '+SUM(A1:A2)', '-2+3', '@cmd', '\t=1+1', '\n+SUM(A1:A2)', ' =1+1']) {
    assert.ok(safeSpreadsheetText(value).startsWith("'"), `expected neutralized string for ${JSON.stringify(value)}`);
  }
  assert.equal(safeSpreadsheetText(' safe'), ' safe');
  assert.equal(safeSpreadsheetText('Şule Işık'), 'Şule Işık');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await renderScheduleXlsx(fixture));
  for (const sheet of workbook.worksheets) {
    sheet.eachRow((row) => row.eachCell((cell) => {
      assert.notEqual(cell.type, ExcelJS.ValueType.Formula, `${sheet.name}!${cell.address} unexpectedly contains a formula`);
      assert.notEqual(cell.type, ExcelJS.ValueType.Hyperlink, `${sheet.name}!${cell.address} unexpectedly contains a hyperlink`);
    }));
  }
  assert.equal(workbook.getWorksheet('Aylık Çizelge').getCell('A1').value, "'=1+1 Hastane · Çocuk Acil");
  assert.equal(workbook.getWorksheet('Vardiya Detayları').getCell('C6').value, "'+Gece");
  assert.equal(workbook.getWorksheet('Geçici Personel Notları').getCell('C7').value, "'\t=SUM(A1:A2)");
  assert.equal(workbook.getWorksheet('Vardiya Detayları').getCell('F6').value, "'=HYPERLINK(\"https://invalid.test\") (Hemşire)");
});
