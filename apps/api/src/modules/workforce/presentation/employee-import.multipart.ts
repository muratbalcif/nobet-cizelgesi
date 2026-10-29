import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import Busboy from 'busboy';
import { IncomingMessage } from 'node:http';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_BODY_OVERHEAD = 16 * 1024;

export interface EmployeeImportMultipart {
  file: { name: string; mimeType: string; buffer: Buffer };
  mapping: string;
}

export function parseEmployeeImportMultipart(request: IncomingMessage): Promise<EmployeeImportMultipart> {
  const length = Number(request.headers['content-length']);
  if (Number.isFinite(length) && length > MAX_FILE_BYTES + MAX_BODY_OVERHEAD) throw new PayloadTooLargeException('FILE_TOO_LARGE');
  if (request.headers['content-encoding'] && request.headers['content-encoding'] !== 'identity') {
    throw new BadRequestException('MULTIPART_ENCODING_INVALID');
  }
  let parser: ReturnType<typeof Busboy>;
  try {
    parser = Busboy({
      headers: request.headers,
      limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 1, parts: 3, fieldNameSize: 32, fieldSize: 2048, headerPairs: 50 },
    });
  } catch {
    throw new BadRequestException('MULTIPART_INVALID');
  }

  return new Promise((resolve, reject) => {
    let file: EmployeeImportMultipart['file'] | undefined;
    let mapping: string | undefined;
    let failure: Error | undefined;
    const fail = (error: Error) => { failure ??= error; };
    parser.on('file', (fieldName, stream, info) => {
      if (fieldName !== 'file' || file) fail(new BadRequestException('MULTIPART_FILE_INVALID'));
      const chunks: Buffer[] = [];
      stream.on('limit', () => fail(new PayloadTooLargeException('FILE_TOO_LARGE')));
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('error', () => fail(new BadRequestException('MULTIPART_STREAM_INVALID')));
      stream.on('end', () => {
        if (stream.truncated) fail(new PayloadTooLargeException('FILE_TOO_LARGE'));
        const safeName = (info.filename ?? '').split(/[\\/]/u).pop() ?? '';
        if (!safeName || safeName.length > 255) fail(new BadRequestException('FILE_NAME_INVALID'));
        file = { name: safeName, mimeType: info.mimeType, buffer: Buffer.concat(chunks) };
      });
    });
    parser.on('field', (fieldName, value, info) => {
      if (fieldName !== 'mapping' || mapping !== undefined || info.valueTruncated) fail(new BadRequestException('MULTIPART_MAPPING_INVALID'));
      mapping = value;
    });
    parser.on('filesLimit', () => fail(new BadRequestException('MULTIPART_FILES_LIMIT_EXCEEDED')));
    parser.on('fieldsLimit', () => fail(new BadRequestException('MULTIPART_FIELDS_LIMIT_EXCEEDED')));
    parser.on('partsLimit', () => fail(new BadRequestException('MULTIPART_PARTS_LIMIT_EXCEEDED')));
    parser.on('error', () => fail(new BadRequestException('MULTIPART_PARSE_INVALID')));
    parser.on('close', () => {
      if (failure) return reject(failure);
      if (!file || mapping === undefined) return reject(new BadRequestException('MULTIPART_FIELDS_MISSING'));
      resolve({ file, mapping });
    });
    request.pipe(parser);
  });
}
