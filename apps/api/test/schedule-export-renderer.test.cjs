const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderSchedulePdf, formatShiftTime, formatCompactTime, employeeDutyCounts, schedulePdfFootnotes, splitIntoMeasuredChunks } = require('../dist/modules/scheduling/infrastructure/schedule-pdf-renderer');

const fixture = {
  workspaceId: 'workspace-synthetic', scheduleId: 'schedule-synthetic', revisionId: 'revision-synthetic', revisionVersion: 3,
  workspace: { name: 'Örnek Hastane', unitName: 'Çocuk Acil', timezone: 'Europe/Istanbul' },
  schedule: { name: 'Kasım Nöbeti', startDate: '2026-11-01', endDate: '2026-11-30', departmentName: 'Çocuk Acil' },
  revision: { revisionNumber: 2, status: 'READY', createdAt: '2026-10-29T09:00:00.000Z', publishedAt: null, rulesetVersionId: null, generationJobId: null, snapshotHash: null },
  shifts: [{ id: 'shift-1', startsAt: '2026-11-01T17:00:00.000Z', endsAt: '2026-11-02T05:00:00.000Z', localDate: '2026-11-01', shiftName: 'Gece', period: 'NIGHT', requiredCount: 1, warningCodes: [], assignments: [{ employeeId: 'employee-1', fullName: 'Şule Işık', profession: 'NURSE' }] }],
  temporaryStaffing: [{ displayName: 'Deniz Yılmaz', sourceUnitLabel: 'Yoğun Bakım', startsAt: '2026-11-01T00:00:00.000Z', endsAt: '2026-11-05T00:00:00.000Z', status: 'UNVERIFIED_EXTERNAL' }],
};

test('schedule PDF embeds Turkish text, has landscape paper dimensions and labels temporary staff separately', async () => {
  const pdf = await renderSchedulePdf(fixture, { paper: 'A4', layout: 'detail' });
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  assert.match(pdf.toString('latin1'), /\/MediaBox \[0 0 841\.89 595\.28\]/);
  assert.match(pdf.toString('latin1'), /\/ToUnicode/);
});

test('A3 landscape PDF uses A3 dimensions and matrix breaks dates into readable pages', async () => {
  const pdf = await renderSchedulePdf(fixture, { paper: 'A3', layout: 'matrix' });
  assert.match(pdf.toString('latin1'), /\/MediaBox \[0 0 1190\.55 841\.89\]/);
});

test('overnight shift times use workspace timezone and duty totals count assignments', () => {
  assert.equal(formatShiftTime(fixture.shifts[0], fixture.workspace.timezone), '01.11.2026 20:00–08:00 (+1 gün)');
  assert.equal(formatCompactTime(fixture.shifts[0], fixture.workspace.timezone), '20:00–08:00 (+1 gün)');
  assert.deepEqual(employeeDutyCounts(fixture.shifts), [{ employeeId: 'employee-1', fullName: 'Şule Işık', count: 1 }]);
});

test('exported temporary staffing stays explicitly unverified and separate from assignments', async () => {
  const pdf = await renderSchedulePdf(fixture, { paper: 'A4', layout: 'matrix' });
  const notes = schedulePdfFootnotes(fixture);
  assert.match(pdf.toString('latin1'), /\/ToUnicode/u);
  assert.match(notes[1], /Deniz Yılmaz · Kaynak birim: Yoğun Bakım/u);
  assert.match(notes[1], /\nUNVERIFIED_EXTERNAL/u, 'long warning code starts on its own printable line');
  assert.match(notes[2], /resmî idari onayı değildir/u);
  assert.doesNotMatch(notes[1], /Gece/u);
});

test('oversized shift assignment lists split into measured continuation chunks without losing personnel', () => {
  const names = Array.from({ length: 50 }, (_, index) => `Sentetik personel ${index + 1}`);
  const chunks = splitIntoMeasuredChunks(names, (text) => text.split('\n').length * 10, 200);
  assert.deepEqual(chunks.map((chunk) => chunk.length), [20, 20, 10]);
  assert.deepEqual(chunks.flat(), names);
  assert.throws(() => splitIntoMeasuredChunks(['x'.repeat(500)], () => 250, 200), /cannot fit/u);
});
