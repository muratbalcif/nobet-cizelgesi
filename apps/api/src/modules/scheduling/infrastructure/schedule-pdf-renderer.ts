import PDFDocument from 'pdfkit';
import { resolve } from 'node:path';
import { ScheduleExportOptions, ScheduleExportSnapshot, SchedulePdfRenderer } from '../application/schedule-export.port';
import { localCalendarDate } from '../domain/schedule-calendar';

const blue = '#075E59';
const ink = '#16212E';
const muted = '#5E6B7A';

export class SchedulePdfRendererAdapter implements SchedulePdfRenderer {
  render(snapshot: ScheduleExportSnapshot, options: ScheduleExportOptions): Promise<Buffer> {
    return renderSchedulePdf(snapshot, options);
  }
}

export async function renderSchedulePdf(snapshot: ScheduleExportSnapshot, options: ScheduleExportOptions): Promise<Buffer> {
  const doc = new PDFDocument({ size: options.paper, layout: 'landscape', margin: 30, compress: false, info: { Title: `${snapshot.workspace.unitName} nöbet çizelgesi`, Author: 'Nöbet Çizelgesi' } });
  doc.registerFont('noto', resolve(__dirname, '../assets/NotoSans-Variable.ttf'));
  doc.font('noto').fontSize(9).fillColor(ink);
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((resolveBuffer, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolveBuffer(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  if (options.layout === 'detail') {
    drawHeader(doc, snapshot, options);
    renderDetail(doc, snapshot, options.paper);
  } else renderMatrix(doc, snapshot, options.paper);
  renderFootnotes(doc, snapshot, options);
  doc.end();
  return completed;
}

export function formatShiftTime(shift: Pick<ScheduleExportSnapshot['shifts'][number], 'startsAt' | 'endsAt'>, timeZone: string): string {
  const start = new Date(shift.startsAt);
  const end = new Date(shift.endsAt);
  const formatTime = (date: Date) => new Intl.DateTimeFormat('tr-TR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
  const startDate = new Intl.DateTimeFormat('tr-TR', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(start);
  const endDate = localCalendarDate(end, timeZone);
  const startDateKey = localCalendarDate(start, timeZone);
  const dayOffset = Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDateKey}T00:00:00Z`)) / 86_400_000);
  return `${startDate} ${formatTime(start)}–${formatTime(end)}${dayOffset > 0 ? ` (+${dayOffset} gün)` : ''}`;
}

export function employeeDutyCounts(
  shifts: ScheduleExportSnapshot['shifts'],
  personnel: NonNullable<ScheduleExportSnapshot['personnel']> = [],
): Array<{ employeeId: string; fullName: string; count: number }> {
  const counts = new Map<string, { employeeId: string; fullName: string; count: number }>();
  for (const employee of personnel) counts.set(employee.id, { employeeId: employee.id, fullName: employee.fullName, count: 0 });
  for (const shift of shifts) for (const employee of shift.assignments) {
    const current = counts.get(employee.employeeId) ?? { employeeId: employee.employeeId, fullName: employee.fullName, count: 0 };
    current.count++;
    counts.set(employee.employeeId, current);
  }
  return [...counts.values()].sort((a, b) => a.fullName.localeCompare(b.fullName, 'tr'));
}

export function schedulePdfFootnotes(snapshot: ScheduleExportSnapshot): string[] {
  const notes: string[] = [];
  if (snapshot.temporaryStaffing.length) {
    notes.push('Geçici görevlendirme kayıtları (vardiya ataması anlamına gelmez):');
    for (const item of snapshot.temporaryStaffing) {
      const verification = item.status === 'MANUALLY_CONFIRMED' ? 'MANUALLY_CONFIRMED — kaynak birim onayı ve diğer birim çizelgesi kontrolü doğrulanmış değildir.' : 'UNVERIFIED_EXTERNAL — doğrulanmamış geçici personel.';
      notes.push(`${item.displayName} · Kaynak birim: ${item.sourceUnitLabel} · ${formatDateTime(item.startsAt, snapshot.workspace.timezone)} – ${formatDateTime(item.endsAt, snapshot.workspace.timezone)}\n${verification}`);
    }
  }
  notes.push('Bu çıktı uygulama içi çizelge görünümüdür; hastanenin resmî idari onayı değildir.');
  return notes;
}

function drawHeader(doc: PDFKit.PDFDocument, snapshot: ScheduleExportSnapshot, options: ScheduleExportOptions): void {
  doc.fontSize(16).fillColor(blue).text(snapshot.workspace.name, { continued: true });
  doc.fontSize(16).text(`  ·  ${snapshot.workspace.unitName}`);
  doc.moveDown(0.2).fontSize(11).fillColor(ink).text(`${snapshot.schedule.name} — ${periodLabel(snapshot.schedule.startDate, snapshot.schedule.endDate)} · Birim: ${snapshot.schedule.departmentName}`);
  doc.fontSize(8).fillColor(muted).text(`Revizyon ${snapshot.revision.revisionNumber} · ${revisionStatusLabel(snapshot.revision.status)} · v${snapshot.revisionVersion} · ${options.paper} yatay · ${options.layout === 'matrix' ? 'Personel matrisi' : 'Vardiya ayrıntıları'} · ${snapshot.workspace.timezone}`);
  doc.text(`Oluşturulma: ${formatDateTime(snapshot.revision.createdAt, snapshot.workspace.timezone)}${snapshot.revision.publishedAt ? ` · Uygulama içi yayın: ${formatDateTime(snapshot.revision.publishedAt, snapshot.workspace.timezone)}` : ''}`);
  doc.moveDown(0.4).strokeColor('#CBD5DF').moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.width - doc.page.margins.right, doc.y).stroke().moveDown(0.5);
}

function renderDetail(doc: PDFKit.PDFDocument, snapshot: ScheduleExportSnapshot, paper: 'A4' | 'A3'): void {
  const left = doc.page.margins.left;
  const widths = [74, 166, 180, 64, 88];
  const labels = ['Tarih / saat', 'Vardiya', 'Personel', 'Atanan / gereken', 'Uyarı'];
  drawTableHeader(doc, left, widths, labels);
  for (const shift of snapshot.shifts) {
    const personnel = shift.assignments.map(({ fullName, profession }) => `${fullName} (${professionLabel(profession)})`);
    const personnelChunks = personnel.length
      ? splitIntoMeasuredChunks(personnel, (text) => doc.heightOfString(text, { width: widths[2] - 8 }), 240)
      : [['Atama yok']];
    for (const [chunkIndex, personnelText] of personnelChunks.entries()) {
      const cells = [formatShiftTime(shift, snapshot.workspace.timezone), chunkIndex === 0 ? shift.shiftName : `${shift.shiftName} (devam)`,
        personnelText.join('\n'), chunkIndex === 0 ? `${shift.assignments.length} / ${shift.requiredCount}` : 'Devam',
        chunkIndex === 0 ? shift.warningCodes.join(', ') || '—' : '—'];
      doc.font('noto').fontSize(7.5);
      const height = Math.max(...cells.map((cell, index) => doc.heightOfString(cell, { width: widths[index] - 8 }))) + 8;
      if (doc.y + height > doc.page.height - doc.page.margins.bottom - 26) {
        doc.addPage(); drawHeader(doc, snapshot, { paper, layout: 'detail' }); drawTableHeader(doc, left, widths, labels);
      }
      drawTableRow(doc, left, widths, cells, height);
    }
  }
  doc.moveDown(0.5).fontSize(9).fillColor(ink).text(`Toplam atama: ${snapshot.shifts.reduce((sum, shift) => sum + shift.assignments.length, 0)} · Boş kadro: ${snapshot.shifts.reduce((sum, shift) => sum + Math.max(0, shift.requiredCount - shift.assignments.length), 0)}`);
  doc.moveDown(0.3).fontSize(8).fillColor(muted).text('Personel başına nöbet sayısı:');
  doc.text(employeeDutyCounts(snapshot.shifts, snapshot.personnel).map(({ fullName, count }) => `${fullName}: ${count}`).join(' · ') || 'Birim personeli bulunmuyor.');
}

function renderMatrix(doc: PDFKit.PDFDocument, snapshot: ScheduleExportSnapshot, paper: 'A4' | 'A3'): void {
  const monthlyDays = groupDaysByMonth(periodDays(snapshot.schedule.startDate, snapshot.schedule.endDate));
  const daysPerPage = paper === 'A3' ? 31 : 15;
  let pageStarted = false;

  for (const [monthKey, days] of monthlyDays) {
    const monthShifts = snapshot.shifts.filter((shift) => shift.localDate.startsWith(`${monthKey}-`));
    const employees = employeeDutyCounts(monthShifts, snapshot.personnel);
    for (let offset = 0; offset < Math.max(days.length, 1); offset += daysPerPage) {
      if (pageStarted) doc.addPage();
      pageStarted = true;
      drawHeader(doc, snapshot, { paper, layout: 'matrix' });
      const pageDays = days.slice(offset, offset + daysPerPage);
      const available = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const nameWidth = paper === 'A3' ? 132 : 124;
      const totalWidth = paper === 'A3' ? 45 : 42;
      const dayWidth = (available - nameWidth - totalWidth) / Math.max(1, pageDays.length);
      const widths = [nameWidth, ...pageDays.map(() => dayWidth), totalWidth];
      const headers = ['Personel', ...pageDays.map((date) => `${date.slice(8, 10)} ${weekdayShort(date)}`), 'Nöbet'];
      drawMatrixTableHeader(doc, doc.page.margins.left, widths, headers);

      for (const employee of employees) {
        const cells = [employee.fullName, ...pageDays.map((date) => monthShifts
          .filter((shift) => shift.localDate === date && shift.assignments.some((assignment) => assignment.employeeId === employee.employeeId))
          .map((shift) => compactShiftTime(shift, snapshot.workspace.timezone))
          .join('\n') || '—'), String(employee.count)];
        doc.font('noto').fontSize(paper === 'A3' ? 6.5 : 6);
        const rowHeight = Math.max(paper === 'A3' ? 24 : 26, ...cells.map((cell, index) => doc.heightOfString(cell, { width: widths[index] - 6 }) + 6));
        if (doc.y + rowHeight > doc.page.height - doc.page.margins.bottom - 24) {
          doc.addPage();
          drawHeader(doc, snapshot, { paper, layout: 'matrix' });
          drawMatrixTableHeader(doc, doc.page.margins.left, widths, headers);
        }
        drawTableRow(doc, doc.page.margins.left, widths, cells, rowHeight, true, [false, ...pageDays.map(isWeekend), false]);
      }
    }
  }
}

function drawMatrixTableHeader(doc: PDFKit.PDFDocument, x: number, widths: number[], cells: string[]): void {
  const y = doc.y;
  let currentX = x;
  doc.font('noto').fontSize(6.5).fillColor('#FFFFFF');
  for (let index = 0; index < widths.length; index++) {
    doc.rect(currentX, y, widths[index], 22).fill(blue);
    doc.fillColor('#FFFFFF').text(cells[index], currentX + 2, y + 6, { width: widths[index] - 4, height: 14, align: index > 0 && index < widths.length - 1 ? 'center' : 'left', ellipsis: true });
    currentX += widths[index];
  }
  doc.y = y + 22;
}

function periodDays(startDate: string, endDate: string): string[] {
  const start = new Date(`${startDate.slice(0, 10)}T00:00:00.000Z`);
  const end = new Date(`${endDate.slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start > end) return [];
  const result: string[] = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) result.push(cursor.toISOString().slice(0, 10));
  return result;
}

function groupDaysByMonth(days: readonly string[]): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const date of days) {
    const month = date.slice(0, 7);
    grouped.set(month, [...(grouped.get(month) ?? []), date]);
  }
  return grouped;
}

function weekdayShort(date: string): string {
  return new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00.000Z`));
}

function isWeekend(date: string): boolean {
  const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return weekday === 0 || weekday === 6;
}

function compactShiftTime(shift: ScheduleExportSnapshot['shifts'][number], timeZone: string): string {
  return formatCompactTime(shift, timeZone).replace(/:00/gu, '').replace('–', '-');
}

function renderFootnotes(doc: PDFKit.PDFDocument, snapshot: ScheduleExportSnapshot, options: ScheduleExportOptions): void {
  const notes = schedulePdfFootnotes(snapshot);
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  doc.font('noto').fontSize(7);
  const requiredHeight = notes.reduce((total, note) => total + doc.heightOfString(note, { width }) + 3, 0) + 22;
  if (doc.y + requiredHeight > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
    drawHeader(doc, snapshot, options);
  }
  doc.x = doc.page.margins.left;
  doc.moveDown(0.6).strokeColor('#CBD5DF').moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.width - doc.page.margins.right, doc.y).stroke().moveDown(0.4);
  doc.fontSize(7).fillColor(muted);
  for (const note of notes) doc.text(note, doc.page.margins.left, doc.y, { width }).moveDown(0.2);
}

function drawTableHeader(doc: PDFKit.PDFDocument, x: number, widths: number[], cells: string[]): void {
  const y = doc.y;
  let currentX = x;
  doc.fontSize(7).fillColor('#FFFFFF');
  for (let index = 0; index < widths.length; index++) {
    doc.rect(currentX, y, widths[index], 22).fill(blue);
    doc.fillColor('#FFFFFF').text(cells[index], currentX + 4, y + 6, { width: widths[index] - 8, height: 15, ellipsis: true });
    currentX += widths[index];
  }
  doc.y = y + 22;
}

function drawTableRow(doc: PDFKit.PDFDocument, x: number, widths: number[], cells: string[], height: number, small = false, highlightedColumns: readonly boolean[] = []): void {
  const y = doc.y;
  let currentX = x;
  doc.fontSize(small ? 6.5 : 7.5).fillColor(ink);
  for (let index = 0; index < widths.length; index++) {
    if (highlightedColumns[index]) doc.rect(currentX, y, widths[index], height).fill('#EEF2F5');
    doc.rect(currentX, y, widths[index], height).lineWidth(0.4).strokeColor('#D6DEE6').stroke();
    doc.fillColor(ink).text(cells[index], currentX + 4, y + 4, { width: widths[index] - 8 });
    currentX += widths[index];
  }
  doc.x = x;
  doc.y = y + height;
}

export function formatCompactTime(shift: ScheduleExportSnapshot['shifts'][number], timeZone: string): string {
  const dateKey = (value: Date) => localCalendarDate(value, timeZone);
  const dayOffset = Math.round((Date.parse(`${dateKey(new Date(shift.endsAt))}T00:00:00Z`) - Date.parse(`${dateKey(new Date(shift.startsAt))}T00:00:00Z`)) / 86_400_000);
  return `${new Intl.DateTimeFormat('tr-TR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(shift.startsAt))}–${new Intl.DateTimeFormat('tr-TR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(shift.endsAt))}${dayOffset > 0 ? ` (+${dayOffset} gün)` : ''}`;
}
export function splitIntoMeasuredChunks(values: readonly string[], measure: (text: string) => number, maximumHeight: number): string[][] {
  if (!Number.isFinite(maximumHeight) || maximumHeight <= 0) throw new RangeError('maximumHeight must be positive');
  const chunks: string[][] = [];
  let current: string[] = [];
  for (const value of values) {
    const candidate = [...current, value];
    if (measure(candidate.join('\n')) <= maximumHeight) {
      current = candidate;
      continue;
    }
    if (!current.length) throw new RangeError('A single assignment cannot fit in a printable PDF row');
    chunks.push(current);
    if (measure(value) > maximumHeight) throw new RangeError('A single assignment cannot fit in a printable PDF row');
    current = [value];
  }
  if (current.length) chunks.push(current);
  return chunks;
}
function formatDateTime(value: string, timeZone: string): string { return new Intl.DateTimeFormat('tr-TR', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)); }
function periodLabel(start: string, end: string): string { return `${start.slice(8, 10)}.${start.slice(5, 7)}.${start.slice(0, 4)} – ${end.slice(8, 10)}.${end.slice(5, 7)}.${end.slice(0, 4)}`; }
function revisionStatusLabel(status: string): string { return status === 'DRAFT' ? 'Taslak' : status === 'GENERATING' ? 'Oluşturuluyor' : status === 'READY' ? 'Hazır' : status === 'PUBLISHED' ? 'Yayımlandı' : status; }
function professionLabel(profession: string): string { return profession === 'NURSE' ? 'Hemşire' : profession === 'DOCTOR' ? 'Doktor' : profession === 'MIDWIFE' ? 'Ebe' : profession === 'TECHNICIAN' ? 'Teknisyen' : profession === 'OTHER' ? 'Diğer' : profession; }
