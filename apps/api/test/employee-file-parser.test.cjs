const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseEmployeeFile } = require('../dist/modules/workforce/infrastructure/employee-file-parser');
const { assertSafeXlsxArchive } = require('../dist/modules/workforce/infrastructure/employee-file-parser');
const ExcelJS = require('exceljs');

async function makeWorkbook(populate) {
  const workbook = new ExcelJS.Workbook();
  populate(workbook.addWorksheet('Staff'));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

test('parses UTF-8 BOM CSV, preserves quoted commas and source row numbers', async () => {
  const file = { name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from('\uFEFFFull name,Profession,Skills,FTE\r\n"Ada, A.",NURSE,"ACLS; BLS",0.8\r\n') };
  const result = await parseEmployeeFile(file);
  assert.deepEqual(result.headers, ['Full name', 'Profession', 'Skills', 'FTE']);
  assert.deepEqual(result.rows, [{ sourceRow: 2, cells: ['Ada, A.', 'NURSE', 'ACLS; BLS', '0.8'] }]);
});

test('rejects mismatched file extension and unsupported or oversized upload before parsing', async () => {
  await assert.rejects(parseEmployeeFile({ name: 'people.xlsx', buffer: Buffer.from('Full name,NURSE') }), /FILE_FORMAT_INVALID/);
  await assert.rejects(parseEmployeeFile({ name: 'people.csv', buffer: Buffer.from([0xff, 0xfe, 0x00]) }), /FILE_ENCODING_INVALID/);
  await assert.rejects(parseEmployeeFile({ name: 'people.csv', buffer: Buffer.alloc(5 * 1024 * 1024 + 1) }), /FILE_TOO_LARGE/);
});

test('rejects empty/duplicate headers, malformed CSV and over-limit data rows', async () => {
  for (const content of [',Profession\nAda,NURSE\n', 'Name,Name\nAda,NURSE\n', 'Name,Profession\n"unterminated,NURSE']) {
    await assert.rejects(parseEmployeeFile({ name: 'people.csv', buffer: Buffer.from(content) }));
  }
  const tooManyRows = ['Name,Profession', ...Array.from({ length: 5001 }, (_, index) => `Name ${index},NURSE`)].join('\n');
  await assert.rejects(parseEmployeeFile({ name: 'people.csv', buffer: Buffer.from(tooManyRows) }), /ROW_LIMIT_EXCEEDED/);
});

test('enforces CSV row limit before parsing malformed tail records', async () => {
  const overLimitThenMalformed = [
    'Name,Profession',
    ...Array.from({ length: 5001 }, (_, index) => `Name ${index},NURSE`),
    '"malformed tail,NURSE',
  ].join('\n');
  await assert.rejects(
    parseEmployeeFile({ name: 'people.csv', buffer: Buffer.from(overLimitThenMalformed) }),
    /ROW_LIMIT_EXCEEDED/,
  );
});

test('rejects macro-enabled XLSX and reports formula coordinates without returning formula results', async () => {
  await assert.rejects(parseEmployeeFile({ name: 'staff.xlsm', buffer: Buffer.from('PK\x03\x04') }), /FILE_FORMAT_INVALID/);
  const buffer = await makeWorkbook((sheet) => {
    sheet.addRow(['Full name', 'Profession']);
    sheet.addRow(['Ada Lovelace', { formula: '1+1', result: 'NURSE' }]);
  });
  const result = await parseEmployeeFile({ name: 'formula.xlsx', buffer });
  assert.deepEqual(result.formulaCells, ['B2']);
  assert.equal(result.rows[0].cells[1], '');
  assert.deepEqual(result.rows[0].formulaColumns, [1]);
});

test('rejects malformed and ZIP-limit XLSX files before workbook parsing', async () => {
  await assert.rejects(parseEmployeeFile({ name: 'broken.xlsx', buffer: Buffer.from('PK\x03\x04') }), /FILE_ARCHIVE_INVALID/);
  assert.throws(() => assertSafeXlsxArchive([
    { fileName: 'xl/large.xml', compressedSize: 100, uncompressedSize: 10_001, encrypted: false },
  ]), /ARCHIVE_LIMIT_EXCEEDED/);
  assert.throws(() => assertSafeXlsxArchive(Array.from({ length: 101 }, (_, i) => ({
    fileName: `xl/${i}.xml`, compressedSize: 1, uncompressedSize: 1, encrypted: false,
  }))), /ARCHIVE_LIMIT_EXCEEDED/);
});

test('rejects workbooks with more than one worksheet', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Staff').addRow(['Name', 'Profession']);
  workbook.addWorksheet('Extra');
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  await assert.rejects(parseEmployeeFile({ name: 'staff.xlsx', buffer }), /WORKSHEET_COUNT_INVALID/);
});

test('rejects a highly compressed XLSX entry before ExcelJS expands it', async () => {
  const buffer = await makeWorkbook((sheet) => {
    sheet.addRow(['Full name', 'Profession']);
    sheet.addRow(['A'.repeat(100_000), 'NURSE']);
  });
  await assert.rejects(parseEmployeeFile({ name: 'compressed.xlsx', buffer }), /ARCHIVE_LIMIT_EXCEEDED/);
});
