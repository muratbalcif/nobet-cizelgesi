'use client';

import { ChangeEvent, useState } from 'react';
import { webApi } from '@/client/api';
import { ImportField, ImportMapping, canPreviewImport } from './employee-import-mapping';

interface PreviewRow {
  sourceRow: number;
  status: 'READY' | 'INVALID' | 'DUPLICATE';
  errorCodes: string[];
}

interface ImportPreview {
  headers: string[];
  sampleRows: Array<{ sourceRow: number; cells: string[] }>;
  formulaCells?: string[];
  summary: { ready: number; invalid: number; duplicate: number };
  rows: PreviewRow[];
}

interface ImportResult {
  replayed: boolean;
  summary: { total: number; imported: number; invalid: number; duplicate: number };
  rows: Array<{ sourceRow: number; status: 'IMPORTED' | 'INVALID' | 'DUPLICATE'; errorCodes: string[] }>;
}

const FIELDS: Array<{ key: ImportField; label: string; required: boolean }> = [
  { key: 'fullName', label: 'Ad soyad', required: true },
  { key: 'profession', label: 'Meslek', required: true },
  { key: 'skills', label: 'Yetkinlikler', required: false },
  { key: 'fte', label: 'FTE', required: false },
  { key: 'department', label: 'Departman', required: false },
];

function guessedMapping(headers: string[]): ImportMapping {
  const find = (patterns: RegExp[]) => headers.findIndex((header) => patterns.some((pattern) => pattern.test(header.trim())));
  const fullName = find([/ad.?soyad|tam.?ad|full.?name/i]);
  const profession = find([/meslek|unvan|profession/i]);
  return {
    ...(fullName >= 0 ? { fullName } : {}),
    ...(profession >= 0 ? { profession } : {}),
  };
}

function buildForm(file: File, mapping: ImportMapping): FormData {
  const body = new FormData();
  body.set('file', file);
  body.set('mapping', JSON.stringify(mapping));
  return body;
}

export function EmployeeImport({ workspaceId, onImported, onCancel }: { workspaceId: string; onImported(): void; onCancel(): void }) {
  const [file, setFile] = useState<File>();
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [preview, setPreview] = useState<ImportPreview>();
  const [mappingDirty, setMappingDirty] = useState(false);
  const [result, setResult] = useState<ImportResult>();
  const [idempotencyKey, setIdempotencyKey] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    setFile(selected);
    setMapping({});
    setPreview(undefined);
    setMappingDirty(false);
    setResult(undefined);
    setError(undefined);
    setIdempotencyKey(globalThis.crypto.randomUUID());
  }

  async function previewFile(nextMapping: ImportMapping = mapping) {
    if (!file) return;
    const effectiveMapping = canPreviewImport(nextMapping) ? nextMapping : { fullName: 0, profession: 1 };
    setBusy(true);
    setError(undefined);
    try {
      const response = await webApi<ImportPreview>(`/workspaces/${workspaceId}/employees/imports/preview`, {
        method: 'POST', body: buildForm(file, effectiveMapping),
      });
      setPreview(response);
      if (Object.keys(mapping).length === 0) {
        const guessed = guessedMapping(response.headers);
        setMapping(guessed);
        setMappingDirty(JSON.stringify(guessed) !== JSON.stringify(effectiveMapping));
      } else setMappingDirty(false);
    } catch {
      setError('Dosya okunamadı. CSV/XLSX biçimini, başlıkları ve dosya boyutunu kontrol edin.');
    } finally {
      setBusy(false);
    }
  }

  function updateMapping(field: ImportField, value: string) {
    setMapping((current) => {
      const next = { ...current };
      if (value === '') delete next[field];
      else next[field] = Number(value);
      return next;
    });
    setMappingDirty(true);
    setResult(undefined);
  }

  async function importFile() {
    if (!file || !canPreviewImport(mapping) || mappingDirty || !idempotencyKey) return;
    setBusy(true);
    setError(undefined);
    try {
      const response = await webApi<ImportResult>(`/workspaces/${workspaceId}/employees/imports`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: buildForm(file, mapping),
      });
      setResult(response);
      onImported();
    } catch {
      setError('Aktarım tamamlanamadı. Dosya hatalarını kontrol edip yeniden deneyin.');
    } finally {
      setBusy(false);
    }
  }

  const rowList = result?.rows ?? preview?.rows;
  return <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/50 p-3 sm:p-6">
    <section role="dialog" aria-modal="true" aria-labelledby="employee-import-title" className="my-auto max-h-[95vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl sm:p-8">
      <header className="flex items-start justify-between gap-4"><div><p className="text-sm font-semibold text-teal-800">PERSONEL AKTARIMI</p><h2 id="employee-import-title" className="mt-2 text-2xl font-semibold text-slate-950">CSV veya Excel dosyasından aktar</h2><p className="mt-2 text-sm leading-6 text-slate-600">Dosya sunucuda doğrulanır. Geçerli satırlar aktarılır; hatalı ve mükerrer satırlar atlanır.</p></div><button type="button" onClick={onCancel} aria-label="Kapat" className="min-h-10 rounded-lg border border-slate-300 px-3 text-slate-700">Kapat</button></header>
      <label className="mt-6 block text-sm font-semibold text-slate-800">CSV veya XLSX dosyası
        <input aria-label="CSV veya XLSX dosyası" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={selectFile} className="mt-2 block min-h-12 w-full rounded-xl border border-slate-300 p-2 text-sm file:mr-3 file:min-h-8 file:rounded-md file:border-0 file:bg-teal-50 file:px-3 file:font-semibold file:text-teal-900" />
      </label>
      {file ? <p className="mt-2 text-sm text-slate-600">{file.name} · {(file.size / 1024).toFixed(0)} KB</p> : null}
      <div className="mt-4 flex flex-col gap-3 sm:flex-row"><button type="button" disabled={!file || busy} onClick={() => void previewFile()} className="min-h-11 rounded-xl bg-teal-800 px-4 font-semibold text-white disabled:opacity-50">{busy ? 'Dosya okunuyor…' : 'Dosyayı önizle'}</button></div>
      {preview ? <>
        <section className="mt-6 rounded-xl border border-slate-200 p-4" aria-label="Sütun eşleme"><h3 className="font-semibold text-slate-950">Sütunları eşleştirin</h3><div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FIELDS.map(({ key, label, required }) => <label key={key} className="text-sm font-medium text-slate-700">{label} sütunu{required ? ' *' : ''}
            <select aria-label={`${label} sütunu`} value={mapping[key] === undefined ? '' : String(mapping[key])} onChange={(event) => updateMapping(key, event.target.value)} className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3"><option value="">Eşlenmedi</option>{preview.headers.map((header, index) => <option key={`${index}-${header}`} value={index}>{header || `Sütun ${index + 1}`}</option>)}</select>
          </label>)}
        </div><button type="button" disabled={busy || !canPreviewImport(mapping)} onClick={() => void previewFile(mapping)} className="mt-4 min-h-10 rounded-lg border border-teal-800 px-4 font-semibold text-teal-900 disabled:opacity-50">Eşlemeyi önizle</button><p className="mt-3 text-sm text-slate-600">{preview.summary.ready} aktarılabilir · {preview.summary.invalid} hatalı · {preview.summary.duplicate} mükerrer</p></section>
        {preview.formulaCells?.length ? <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Formül içeren hücreler içe aktarılmayacak: {preview.formulaCells.join(', ')}</p> : null}
        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-slate-50"><tr><th className="px-3 py-2">Kaynak satırı</th><th className="px-3 py-2">Satır içeriği</th><th className="px-3 py-2">Durum</th><th className="px-3 py-2">Hata kodları</th></tr></thead><tbody>{rowList?.map((row) => <tr key={row.sourceRow} className="border-t border-slate-100"><td className="px-3 py-2">{row.sourceRow}</td><td className="max-w-sm truncate px-3 py-2">{preview.sampleRows.find((sample) => sample.sourceRow === row.sourceRow)?.cells.join(' · ') ?? '—'}</td><td className="px-3 py-2">{row.status === 'READY' ? 'Aktarılabilir' : row.status === 'INVALID' ? 'Hatalı' : row.status === 'DUPLICATE' ? 'Mükerrer' : 'Aktarıldı'}</td><td className="px-3 py-2">{row.errorCodes.length ? row.errorCodes.join(', ') : '—'}</td></tr>)}</tbody></table></div>
      <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end"><button type="button" onClick={onCancel} className="min-h-11 rounded-xl border border-slate-300 px-4 font-semibold text-slate-700">Kapat</button><button type="button" disabled={busy || Boolean(result) || mappingDirty || !canPreviewImport(mapping) || !preview.summary.ready} onClick={() => void importFile()} className="min-h-11 rounded-xl bg-teal-800 px-5 font-semibold text-white disabled:opacity-50">{busy ? 'Aktarılıyor…' : 'Geçerli personeli aktar'}</button>{result ? <button type="button" disabled={busy || mappingDirty} onClick={() => void importFile()} className="min-h-11 rounded-xl border border-teal-800 px-4 font-semibold text-teal-900">Aynı aktarımı tekrar gönder</button> : null}</div>
      </> : null}
      {result ? <div role="status" className="mt-4 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-950">{result.replayed ? 'Bu aktarım daha önce işlendi.' : `${result.summary.imported} personel aktarıldı.`} {result.summary.invalid} hatalı, {result.summary.duplicate} mükerrer satır atlandı.</div> : null}
      {error ? <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{error}</p> : null}
      <details className="mt-5 text-sm text-slate-600"><summary className="cursor-pointer font-semibold">Dosya biçimi ve güvenlik bilgisi</summary><p className="mt-2 leading-6">CSV UTF-8 veya tek sayfalı XLSX yükleyin. En çok 5 MiB ve 5.000 satır kabul edilir. Formül içeren hücreler içe aktarılmaz; yüklenen dosya saklanmaz.</p></details>
    </section>
  </div>;
}
