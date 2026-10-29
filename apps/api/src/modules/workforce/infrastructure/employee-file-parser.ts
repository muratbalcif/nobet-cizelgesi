import ExcelJS from 'exceljs';
import { parse as createCsvParser } from 'csv-parse';
import * as yauzl from 'yauzl';
import { EmployeeImportFileError, ParsedEmployeeFile } from '../domain/employee-import';
import { EmployeeImportFile, EmployeeImportParser } from '../application/employee-import-parser.port';
import { Injectable } from '@nestjs/common';
import { Readable } from 'node:stream';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_DATA_ROWS = 5_000;
const MAX_COLUMNS = 64;
const MAX_CSV_RECORD_BYTES = 64 * 1024;
const MAX_ZIP_ENTRIES = 100;
const MAX_ZIP_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_RATIO = 100;

const EmployeeFileError = EmployeeImportFileError;

interface ZipEntryMetadata {
  fileName: string;
  compressedSize: number;
  uncompressedSize: number;
  encrypted: boolean;
}

export function assertSafeXlsxArchive(entries: readonly ZipEntryMetadata[]): void {
  if (!entries.length || entries.length > MAX_ZIP_ENTRIES) throw new EmployeeFileError('ARCHIVE_LIMIT_EXCEEDED');
  let uncompressedTotal = 0;
  for (const entry of entries) {
    if (entry.encrypted) throw new EmployeeFileError('FILE_ENCRYPTED');
    if (entry.fileName.toLowerCase().endsWith('vbaproject.bin') || entry.fileName.startsWith('xl/externalLinks/')) {
      throw new EmployeeFileError('FILE_MACRO_OR_EXTERNAL_LINK_NOT_ALLOWED');
    }
    if (entry.fileName.endsWith('/')) continue;
    if (entry.uncompressedSize < 0 || entry.compressedSize < 0) throw new EmployeeFileError('FILE_ARCHIVE_INVALID');
    uncompressedTotal += entry.uncompressedSize;
    const ratio = entry.uncompressedSize === 0 ? 0 : entry.compressedSize === 0 ? Number.POSITIVE_INFINITY : entry.uncompressedSize / entry.compressedSize;
    if (uncompressedTotal > MAX_ZIP_UNCOMPRESSED_BYTES || ratio > MAX_ZIP_RATIO) throw new EmployeeFileError('ARCHIVE_LIMIT_EXCEEDED');
  }
}

function assertHeaderRow(headers: string[]): string[] {
  const clean = headers.map((header) => header.trim());
  if (!clean.length || clean.length > MAX_COLUMNS || clean.some((header) => !header)) throw new EmployeeFileError('HEADERS_INVALID');
  const normalized = clean.map((header) => header.normalize('NFKC').toLocaleLowerCase('tr-TR'));
  if (new Set(normalized).size !== normalized.length) throw new EmployeeFileError('HEADERS_DUPLICATE');
  return clean;
}

function normalizeRows(headers: string[], records: string[][]): ParsedEmployeeFile {
  if (records.length > MAX_DATA_ROWS) throw new EmployeeFileError('ROW_LIMIT_EXCEEDED');
  return {
    headers: assertHeaderRow(headers),
    rows: records.map((cells, index) => ({ sourceRow: index + 2, cells })),
    formulaCells: [],
  };
}

async function parseCsvBounded(buffer: Buffer): Promise<ParsedEmployeeFile> {
  const source = Readable.from((async function* () {
    const chunkSize = 16 * 1024;
    for (let offset = 0; offset < buffer.length; offset += chunkSize) yield buffer.subarray(offset, offset + chunkSize);
  })());
  const parser = source.pipe(createCsvParser({
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    max_record_size: MAX_CSV_RECORD_BYTES,
    skip_records_with_empty_values: false,
  }));
  let headers: string[] | undefined;
  const rows: string[][] = [];
  try {
    for await (const record of parser) {
      const cells = record as string[];
      if (headers === undefined) {
        headers = cells;
        continue;
      }
      if (rows.length >= MAX_DATA_ROWS) throw new EmployeeFileError('ROW_LIMIT_EXCEEDED');
      rows.push(cells);
    }
  } catch (error) {
    source.destroy();
    parser.destroy();
    if (error instanceof EmployeeFileError) throw error;
    throw new EmployeeFileError('CSV_INVALID');
  }
  if (!headers) throw new EmployeeFileError('HEADERS_INVALID');
  return normalizeRows(headers, rows);
}

function decodeUtf8(buffer: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new EmployeeFileError('FILE_ENCODING_INVALID');
  }
}

async function validateZip(buffer: Buffer): Promise<void> {
  let zipfile: yauzl.ZipFile;
  try {
    zipfile = await yauzl.fromBufferPromise(buffer, { lazyEntries: true, validateEntrySizes: true });
  } catch {
    throw new EmployeeFileError('FILE_ARCHIVE_INVALID');
  }
  try {
    const entries: ZipEntryMetadata[] = [];
    let expandedTotal = 0;
    for await (const entry of zipfile.eachEntry()) {
      entries.push({
        fileName: entry.fileName,
        compressedSize: entry.compressedSize,
        uncompressedSize: entry.uncompressedSize,
        encrypted: entry.isEncrypted(),
      });
      if (entries.length > MAX_ZIP_ENTRIES) throw new EmployeeFileError('ARCHIVE_LIMIT_EXCEEDED');
      if (entry.fileName.endsWith('/')) continue;
      const stream = await zipfile.openReadStreamPromise(entry);
      let expandedEntry = 0;
      for await (const chunk of stream) {
        expandedEntry += chunk.length;
        expandedTotal += chunk.length;
        const ratio = entry.compressedSize === 0 ? Number.POSITIVE_INFINITY : expandedEntry / entry.compressedSize;
        if (expandedEntry > MAX_ZIP_UNCOMPRESSED_BYTES || expandedTotal > MAX_ZIP_UNCOMPRESSED_BYTES || ratio > MAX_ZIP_RATIO) {
          stream.destroy();
          throw new EmployeeFileError('ARCHIVE_LIMIT_EXCEEDED');
        }
      }
      if (expandedEntry !== entry.uncompressedSize) throw new EmployeeFileError('FILE_ARCHIVE_INVALID');
    }
    assertSafeXlsxArchive(entries);
  } catch (error) {
    if (error instanceof EmployeeFileError) throw error;
    throw new EmployeeFileError('FILE_ARCHIVE_INVALID');
  } finally {
    zipfile.close();
  }
}

function cellText(value: ExcelJS.CellValue): { text: string; formula: boolean } {
  if (value === null || value === undefined) return { text: '', formula: false };
  if (value instanceof Date) return { text: value.toISOString(), formula: false };
  if (typeof value === 'object') {
    if ('formula' in value || 'sharedFormula' in value) return { text: '', formula: true };
    if ('richText' in value && Array.isArray(value.richText)) return { text: value.richText.map((part) => part.text).join(''), formula: false };
    if ('text' in value && typeof value.text === 'string') return { text: value.text, formula: false };
    return { text: '', formula: false };
  }
  return { text: String(value), formula: false };
}

async function parseXlsx(buffer: Buffer): Promise<ParsedEmployeeFile> {
  await validateZip(buffer);
  const workbook = new ExcelJS.Workbook();
  try {
    const xlsxBuffer = buffer as unknown as Parameters<typeof workbook.xlsx.load>[0];
    await workbook.xlsx.load(xlsxBuffer);
  } catch {
    throw new EmployeeFileError('FILE_ARCHIVE_INVALID');
  }
  if (workbook.worksheets.length !== 1) throw new EmployeeFileError('WORKSHEET_COUNT_INVALID');
  const worksheet = workbook.worksheets[0];
  const headerRow = worksheet.getRow(1);
  const rawHeaders: string[] = [];
  for (let col = 1; col <= headerRow.cellCount; col += 1) rawHeaders.push(cellText(headerRow.getCell(col).value).text);
  const headers = assertHeaderRow(rawHeaders);
  if (worksheet.rowCount - 1 > MAX_DATA_ROWS) throw new EmployeeFileError('ROW_LIMIT_EXCEEDED');
  const rows: ParsedEmployeeFile['rows'] = [];
  const formulaCells: string[] = [];
  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const source = worksheet.getRow(rowNumber);
    const cells: string[] = [];
    const formulaColumns: number[] = [];
    for (let col = 1; col <= headers.length; col += 1) {
      const cell = source.getCell(col);
      const value = cellText(cell.value);
      cells.push(value.text);
      if (value.formula) {
        formulaCells.push(cell.address);
        formulaColumns.push(col - 1);
      }
    }
    rows.push({ sourceRow: rowNumber, cells, ...(formulaColumns.length ? { formulaColumns } : {}) });
  }
  return { headers, rows, formulaCells };
}

export async function parseEmployeeFile(file: { name: string; mimeType?: string; buffer: Buffer }): Promise<ParsedEmployeeFile> {
  if (!file?.buffer?.length || file.buffer.length > MAX_FILE_BYTES) throw new EmployeeFileError(file?.buffer?.length ? 'FILE_TOO_LARGE' : 'FILE_EMPTY');
  const extension = file.name.toLowerCase().split('.').pop();
  if (extension === 'csv') {
    decodeUtf8(file.buffer);
    return parseCsvBounded(file.buffer);
  }
  if (extension !== 'xlsx' || file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) throw new EmployeeFileError('FILE_FORMAT_INVALID');
  return parseXlsx(file.buffer);
}

@Injectable()
export class EmployeeFileParserAdapter implements EmployeeImportParser {
  parse(file: EmployeeImportFile): Promise<ParsedEmployeeFile> {
    return parseEmployeeFile(file);
  }
}
