import ExcelJS from 'exceljs';
import { ScheduleExportSnapshot } from '../application/schedule-export.port';

const headerColor = '075E59';
const inkColor = '16212E';
const mutedColor = '5E6B7A';
const headerRow = 5;

export async function renderScheduleXlsx(snapshot: ScheduleExportSnapshot): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Nöbet Çizelgesi';
  workbook.subject = 'Revision-scoped in-app schedule export';
  workbook.title = `${snapshot.workspace.unitName} nöbet çizelgesi`;
  workbook.created = new Date();
  workbook.modified = new Date();

  const monthly = createReportSheet(workbook, 'Aylık Çizelge', snapshot, 'Aylık çizelge', ['Tarih', 'Gün', 'Vardiya', 'Saat', 'Atanan', 'Gereken', 'Personeller', 'Uyarı'], 8);
  const totals = createReportSheet(workbook, 'Kişi Toplamları', snapshot, 'Kişi bazlı toplamlar', ['Personel', 'Meslek', 'Toplam nöbet', 'Gündüz', 'Gece'], 5);
  const details = createReportSheet(workbook, 'Vardiya Detayları', snapshot, 'Vardiya ayrıntıları', ['Vardiya no', 'Tarih', 'Vardiya', 'Başlangıç', 'Bitiş', 'Personel', 'Uyarı'], 7);
  const temporary = createReportSheet(workbook, 'Geçici Personel Notları', snapshot, 'Geçici personel notları', ['Doğrulama durumu', 'Personel', 'Kaynak birim etiketi', 'Başlangıç', 'Bitiş', 'Açıklama'], 6);

  const orderedShifts = [...snapshot.shifts].sort((left, right) => left.localDate.localeCompare(right.localDate) || left.startsAt.localeCompare(right.startsAt));
  for (const shift of orderedShifts) {
    const assigned = shift.assignments.map(({ fullName }) => fullName).join('\n') || 'Atama yok';
    const day = weekdayLabel(shift.localDate);
    monthly.addRow([
      shift.localDate, day, safeSpreadsheetText(shift.shiftName), `${time(shift.startsAt, snapshot.workspace.timezone)}–${time(shift.endsAt, snapshot.workspace.timezone)}${dayOffset(shift.startsAt, shift.endsAt, snapshot.workspace.timezone) ? ` (+${dayOffset(shift.startsAt, shift.endsAt, snapshot.workspace.timezone)} gün)` : ''}`,
      shift.assignments.length, shift.requiredCount, safeSpreadsheetText(assigned), safeSpreadsheetText(shift.warningCodes.join(', ') || '—'),
    ]);
    if (shift.assignments.length) {
      for (const assignment of shift.assignments) {
        details.addRow([safeSpreadsheetText(shift.id), shift.localDate, safeSpreadsheetText(shift.shiftName), time(shift.startsAt, snapshot.workspace.timezone), endTime(shift, snapshot.workspace.timezone), safeSpreadsheetText(`${assignment.fullName} (${professionLabel(assignment.profession)})`), safeSpreadsheetText(shift.warningCodes.join(', ') || '—')]);
      }
    } else {
      details.addRow([safeSpreadsheetText(shift.id), shift.localDate, safeSpreadsheetText(shift.shiftName), time(shift.startsAt, snapshot.workspace.timezone), endTime(shift, snapshot.workspace.timezone), 'Atama yok', safeSpreadsheetText(shift.warningCodes.join(', ') || '—')]);
    }
  }

  const employeeCounts = new Map<string, { fullName: string; profession: string; total: number; day: number; night: number }>(
    (snapshot.personnel ?? []).map((employee) => [employee.id, { fullName: employee.fullName, profession: employee.profession, total: 0, day: 0, night: 0 }]),
  );
  for (const shift of orderedShifts) for (const assignment of shift.assignments) {
    const row = employeeCounts.get(assignment.employeeId) ?? { fullName: assignment.fullName, profession: assignment.profession, total: 0, day: 0, night: 0 };
    row.total++;
    if (shift.period === 'NIGHT') row.night++; else row.day++;
    employeeCounts.set(assignment.employeeId, row);
  }
  for (const employee of [...employeeCounts.values()].sort((left, right) => left.fullName.localeCompare(right.fullName, 'tr'))) {
    totals.addRow([safeSpreadsheetText(employee.fullName), safeSpreadsheetText(professionLabel(employee.profession)), employee.total, employee.day, employee.night]);
  }
  if (!employeeCounts.size) totals.addRow(['Birim personeli bulunmuyor.', '', 0, 0, 0]);

  temporary.addRow(['Bilgi', 'Geçici kayıtlar bir vardiya ataması anlamına gelmez.', '', '', '', 'Kaynak birim onayı veya diğer birimin çizelgesi otomatik doğrulanmaz.']);
  temporary.mergeCells('B6:E6');
  temporary.mergeCells('F6:F6');
  for (const request of snapshot.temporaryStaffing) {
    const statusText = request.status === 'UNVERIFIED_EXTERNAL'
      ? 'UNVERIFIED_EXTERNAL — doğrulanmamış dış görevlendirme.'
      : 'MANUALLY_CONFIRMED — manuel doğrulama; kaynak birim onayı/çakışma kontrolü doğrulanmış değildir.';
    temporary.addRow([
      safeSpreadsheetText(request.status), safeSpreadsheetText(request.displayName), safeSpreadsheetText(request.sourceUnitLabel),
      dateTime(request.startsAt, snapshot.workspace.timezone), dateTime(request.endsAt, snapshot.workspace.timezone), safeSpreadsheetText(statusText),
    ]);
  }
  if (!snapshot.temporaryStaffing.length) temporary.addRow(['Kayıt yok', '', '', '', '', 'Bu revizyon dönemiyle kesişen aktif geçici personel kaydı bulunmuyor.']);
  temporary.getRow(6).height = 38;
  temporary.getCell('F6').alignment = { vertical: 'top', wrapText: true };

  for (const sheet of [monthly, totals, details, temporary]) {
    styleRows(sheet);
    sheet.views = [{ state: 'frozen', ySplit: headerRow }];
    sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: Math.max(headerRow, sheet.rowCount), column: sheet.columnCount } };
    sheet.pageSetup = { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `1:${headerRow}` };
    sheet.pageSetup.printArea = `A1:${columnLetter(sheet.columnCount)}${Math.max(headerRow, sheet.rowCount)}`;
    sheet.headerFooter.oddFooter = '&LŞirket içi çizelge raporu&C&PA';
  }
  monthly.columns = [{ width: 14 }, { width: 15 }, { width: 23 }, { width: 24 }, { width: 12 }, { width: 12 }, { width: 38 }, { width: 28 }];
  totals.columns = [{ width: 30 }, { width: 18 }, { width: 15 }, { width: 14 }, { width: 14 }];
  details.columns = [{ width: 16 }, { width: 14 }, { width: 25 }, { width: 14 }, { width: 18 }, { width: 34 }, { width: 28 }];
  temporary.columns = [{ width: 26 }, { width: 26 }, { width: 28 }, { width: 21 }, { width: 21 }, { width: 55 }];

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export function safeSpreadsheetText(value: string): string {
  return /^[\s\u0000-\u001f\uFEFF]*[=+\-@]/u.test(value) ? `'${value}` : value;
}

function createReportSheet(workbook: ExcelJS.Workbook, name: string, snapshot: ScheduleExportSnapshot, title: string, columns: string[], width: number): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name, { properties: { defaultRowHeight: 19 } });
  sheet.addRow([safeSpreadsheetText(`${snapshot.workspace.name} · ${snapshot.workspace.unitName}`)]);
  sheet.addRow([safeSpreadsheetText(`Revizyon ${snapshot.revision.revisionNumber} · ${revisionLabel(snapshot.revision.status)} · v${snapshot.revisionVersion}`)]);
  sheet.addRow([safeSpreadsheetText(`${snapshot.schedule.name} · ${dateOnly(snapshot.schedule.startDate)} – ${dateOnly(snapshot.schedule.endDate)} · ${snapshot.workspace.timezone} · ${snapshot.revision.snapshotHash ?? 'Snapshot özeti yok'}`)]);
  sheet.addRow([safeSpreadsheetText(title)]);
  sheet.addRow(columns.map(safeSpreadsheetText));
  sheet.getRow(1).font = { bold: true, size: 16, color: { argb: `FF${headerColor}` } };
  sheet.getRow(2).font = { size: 10, color: { argb: `FF${mutedColor}` } };
  sheet.getRow(3).font = { size: 9, color: { argb: `FF${mutedColor}` } };
  sheet.getRow(4).font = { bold: true, size: 12, color: { argb: `FF${inkColor}` } };
  sheet.getRow(headerRow).height = 25;
  for (let column = 1; column <= width; column++) sheet.getColumn(column).width = 18;
  return sheet;
}

function styleRows(sheet: ExcelJS.Worksheet): void {
  const header = sheet.getRow(headerRow);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${headerColor}` } };
  header.alignment = { vertical: 'middle', wrapText: true };
  for (let index = headerRow + 1; index <= sheet.rowCount; index++) {
    const row = sheet.getRow(index);
    row.alignment = { vertical: 'top', wrapText: true };
    if (index % 2 === 0) row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F7F7' } };
  }
}

function dateOnly(value: string): string { return value.slice(0, 10); }
function dateParts(value: string, timezone: string): Record<string, string> {
  return Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
}
function localDate(value: string, timezone: string): string { const parts = dateParts(value, timezone); return `${parts.year}-${parts.month}-${parts.day}`; }
function weekdayLabel(date: string): string { return new Intl.DateTimeFormat('tr-TR', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00.000Z`)); }
function time(value: string, timezone: string): string { return new Intl.DateTimeFormat('tr-TR', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value)); }
function endTime(shift: ScheduleExportSnapshot['shifts'][number], timezone: string): string {
  const offset = dayOffset(shift.startsAt, shift.endsAt, timezone);
  return `${time(shift.endsAt, timezone)}${offset ? ` (+${offset} gün)` : ''}`;
}
function dayOffset(start: string, end: string, timezone: string): number { return Math.max(0, Math.round((Date.parse(`${localDate(end, timezone)}T00:00:00Z`) - Date.parse(`${localDate(start, timezone)}T00:00:00Z`)) / 86_400_000)); }
function dateTime(value: string, timezone: string): string { return `${localDate(value, timezone)} ${time(value, timezone)}`; }
function revisionLabel(status: string): string { return status === 'PUBLISHED' ? 'Yayımlandı' : status === 'READY' ? 'Hazır' : status === 'DRAFT' ? 'Taslak' : status; }
function professionLabel(value: string): string { return value === 'NURSE' ? 'Hemşire' : value === 'DOCTOR' ? 'Doktor' : value === 'MIDWIFE' ? 'Ebe' : value === 'TECHNICIAN' ? 'Teknisyen' : value === 'OTHER' ? 'Diğer' : value; }
function columnLetter(column: number): string { let result = ''; while (column > 0) { const remainder = (column - 1) % 26; result = String.fromCharCode(65 + remainder) + result; column = Math.floor((column - 1) / 26); } return result; }
