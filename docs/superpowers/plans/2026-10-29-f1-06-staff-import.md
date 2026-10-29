# F1-06 Personel Dosya Aktarımı Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** CSV/XLSX dosyasından personel için güvenli önizleme, alan eşleme, satır doğrulama ve idempotent kısmi aktarım sunmak.

**Architecture:** Workforce domain normalizasyonu ve satır doğrulaması pure fonksiyonlardır. API presentation dosya biçimini denetler, application servisi actor/workspace kapsamını yürütür, infrastructure CSV/XLSX ayrıştırmasını ve tenant-scoped transaction’ı sağlar. Next.js proxy upload’ı ve personel ekranındaki önizleme/eşleme deneyimini sunar. Import receipt idempotency anahtarı ve sonuç hash’ini aynı transaction’da çalışanlar/audit/outbox ile saklar.

**Tech Stack:** Node 22, NestJS, Prisma/PostgreSQL, csv-parse, ExcelJS, yauzl, Busboy, Next.js App Router, React, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-29-f1-06-staff-import-design.md`

## Global Constraints

- Node 22; npm workspace ve root `package-lock.json` korunur.
- Tek upload en çok 5 MiB ve 5.000 veri satırı olur; tek worksheet kabul edilir.
- XLSX ZIP en çok 100 girdi, 25 MiB açılmış toplam ve 100:1 sıkıştırma oranını aşamaz.
- Import işlemlerinde tenant yetkisi DB üyeliğiyle `staff:manage` üzerinden doğrulanır.
- Worker alanları, içerik özeti ve receipt aynı transaction’da yazılır; migration yalnızca yeni tablo ekler.
- Dosya metni/formülleri loglanmaz; hiçbir dosya kalıcı olarak saklanmaz.
- Mevcut çalışma ağacındaki `apps/web/test/e2e/auth-workspace.spec.ts` değişikliği korunur.

## Review Focus

- Aynı idempotency anahtarı eşzamanlı isteklerde mükerrer çalışan oluşturmamalı. Test: aynı batch’i paralel post et, her iki yanıtı karşılaştır ve tek set çalışan/audit/outbox olduğunu doğrula (Task 3).
- Formül metaverisi veya CSV formula-benzeri hücre sessizce kabul edilmemeli. Test: XLSX formül hücresi ve CSV ` =...` değeri satır hatası olur, değer çalışan kaydına yazılmaz (Task 1/3).
- ZIP bomb benzeri yüksek açılım metadata’sı parser’a geçirilmemeli. Test: girdi/açılım/oran limitleri üstündeki XLSX ön kontrolünde reddedilir (Task 1).
- Workspace dışı department adı veya kullanıcı farklı workspace’e ait dosyayı aktaramamalı. Test: exact-name resolve yalnızca seçili workspace’te bulur; farklı workspace route 403 olur (Task 3).
- Same-origin proxy multipart sınırını bozmayıp session refresh sonrası aynı dosya gövdesini tekrar göndermeli. Test: proxy header allowlist’i, multipart body ve refresh retry korunur (Task 4).

---

### Task 1: Parser and row validation

**Files:**
- Create: `apps/api/src/modules/workforce/domain/employee-import.ts`
- Create: `apps/api/src/modules/workforce/domain/employee-import.test.cjs`
- Create: `apps/api/src/modules/workforce/infrastructure/employee-file-parser.ts`
- Modify: `apps/api/package.json`, root `package-lock.json`
- Test: `apps/api/test/employee-file-parser.test.cjs` (creates real XLSX buffers in-memory for formula, sheet and ZIP-expansion cases)

**Interfaces:**
- Produces: `parseEmployeeFile(file: { name: string; mimeType?: string; buffer: Buffer }): Promise<ParsedEmployeeFile>` where `ParsedEmployeeFile` has ordered headers, row numbers, string cells, and detected formula cell coordinates.
- Produces: `validateEmployeeImportRows(rows, mapping, workspaceEmployees, departments)` returns deterministic per-source-row `READY | INVALID | DUPLICATE` status and error codes without mutating persistence.
- Uses design limits: 5 MiB, 5,000 data rows, single worksheet; ZIP entries <=100, uncompressed total <=25 MiB, per-entry expansion <=100:1.

- [ ] **Step 1: Write failing parser/domain tests** for UTF-8 BOM and quoted CSV, valid XLSX, invalid extension/signature, malformed archive, empty/duplicate headers, multi-sheet XLSX, row/byte limits, ZIP limits, formula cells, strict FTE/profession/skills, exact department-name mapping and all duplicate-name rows.
- [ ] **Step 2: Run tests to verify they fail** with missing parser/domain exports.
- [ ] **Step 3: Add `csv-parse`, `exceljs`, `yauzl` and implement bounded parser + pure validator.** Use `csv-parse` sync API only after byte/row limits; inspect XLSX ZIP central-directory metadata before ExcelJS loads it; preserve worksheet row numbers and formula metadata. Parse skills as comma/semicolon-separated existing normalized codes. Root-level npm override pins ExcelJS's vulnerable transitive `uuid` to fixed CJS-compatible 11.1.1.
- [ ] **Step 4: Run parser/domain tests to verify they pass.**
- [ ] **Step 5: Commit** `feat(workforce): parse and validate personnel import files`.

### Task 2: Idempotency model and additive migration

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/<timestamp>_employee_import_receipts/migration.sql`
- Test: `apps/api/test/employee-import.integration.test.cjs`

**Interfaces:**
- Receipt key: `(organizationId, idempotencyKey)` unique; fields include `contentHash`, `createdBy`, safe JSON result, `createdAt`.
- Result JSON contains only source row numbers, status/error codes, employee IDs, and totals; no raw employee field values.

- [ ] **Step 1: Write migration/schema assertions** requiring a new receipt table, tenant composite uniqueness, and no destructive statements.
- [ ] **Step 2: Run schema checks** and verify the new model is missing.
- [ ] **Step 3: Add `EmployeeImportReceipt` and additive PostgreSQL migration** with org-scoped FK, unique key and result JSON; do not update/delete existing data.
- [ ] **Step 4: Run `npm exec --workspace @nobet/api -- prisma validate`, `npm exec --workspace @nobet/api -- prisma migrate deploy`, `npm exec --workspace @nobet/api -- prisma migrate status`, and the CI parity check `npm exec --workspace @nobet/api -- prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code`**; verify status is current and diff exits 0.
- [ ] **Step 5: Commit** `feat(workforce): persist employee import idempotency receipts`.

### Task 3: API import use case and guarded multipart endpoints

**Files:**
- Modify: `apps/api/src/modules/workforce/application/workforce-persistence.port.ts`
- Modify: `apps/api/src/modules/workforce/application/workforce.service.ts`
- Modify: `apps/api/src/modules/workforce/infrastructure/prisma-workforce-persistence.ts`
- Create: `apps/api/src/modules/workforce/presentation/employee-import.dto.ts`
- Modify: `apps/api/src/modules/workforce/presentation/workforce.controller.ts`
- Modify: `apps/api/test/employee-import.integration.test.cjs`

**Interfaces:**
- `POST /workspaces/:workspaceId/employees/imports/preview` multipart file + mapping preview; no writes.
- `POST /workspaces/:workspaceId/employees/imports` multipart file + mapping + `Idempotency-Key` UUID; imports ready rows, records receipt.
- Both endpoints inherit controller `@WorkspacePermission('staff:manage')` and actor from AccessGuard.

- [ ] **Step 1: Write failing Nest/PostgreSQL integration tests** for preview no-write, CSV/XLSX partial success, duplicate skip, department isolation, OWNER/SCHEDULER success, VIEWER/no token/foreign workspace rejection, formula and file limit errors, audit/outbox transaction rollback, retry idempotency, key/body mismatch `409`, concurrent same-key requests, and cleanup only own fixture rows.
- [ ] **Step 2: Run the new integration tests** and observe expected missing-route/model failures.
- [ ] **Step 3: Implement `WorkforceService.previewImport/importEmployees`** using existing normalization, tenant-scoped department lookup, source hash, stable idempotency receipt and one Prisma transaction for valid Employees, EmployeeSkills, audit/outbox and receipt. Handle unique receipt race by reading and returning matching receipt; reject hash mismatch.
- [ ] **Step 4: Add guarded multipart routes with strict mapping DTO, UUID key, Busboy in-memory stream parsing, 5 MiB file size and bounded field/file counts.** Do not use Nest's vulnerable Multer interceptor; return safe error codes and never log content.
- [ ] **Step 5: Run import and existing workforce integration tests to verify isolation, rollback, retry and existing CRUD.**
- [ ] **Step 6: Commit** `feat(api): import personnel in tenant-scoped idempotent batches`.

### Task 4: Secure Next.js proxy and personnel import UI

**Files:**
- Modify: `apps/web/src/server/request-security.ts`
- Modify: `apps/web/src/server/session-proxy.ts`
- Modify: `apps/web/app/api/backend/[...path]/route.ts`
- Modify: `apps/web/src/server/request-security.test.ts`, `apps/web/src/server/session-proxy.test.ts`
- Create: `apps/web/src/components/workforce/employee-import.tsx`
- Create: `apps/web/test/e2e/employee-import.spec.ts`
- Modify: `apps/web/test/e2e/mock-api.ts` or `apps/web/test/e2e/fixtures/*` as required.
- Modify: `apps/web/src/components/workforce/employee-list.tsx`
- Modify: `apps/web/src/components/workforce/employee-list.test.tsx`
- Modify: `apps/web/app/(protected)/app/personel/page.tsx` only if page wiring needs it.

**Interfaces:**
- Proxy accepts only the exact tenant employee import preview and import POST paths.
- Multipart requests forward the original FormData bytes and matching content-type boundary; proxy does not JSON/text-convert or set content-type manually.
- UI displays headers/sample rows, editable field selectors, import summary and source row status/error codes in Turkish.

- [ ] **Step 1: Write failing Playwright E2E** selecting a CSV, mapping required columns, importing a valid row alongside an invalid row, verifying the row-level result, and retrying the same idempotency key without a second employee.
- [ ] **Step 2: Run the E2E** and verify it fails because the import UI/route is absent.
- [ ] **Step 3: Write failing proxy tests** for upload allowlist, cross-origin mutation denial, multipart boundary/body preservation and session refresh retry with identical file body.
- [ ] **Step 4: Run proxy tests** and verify existing proxy incorrectly treats FormData as text / rejects routes.
- [ ] **Step 5: Implement allowlisted routes and binary-safe body forwarding** while retaining `filteredApiHeaders` safety and refresh cookie behavior.
- [ ] **Step 6: Write failing UI tests** for preview, mapping, disable-confirm until required fields mapped, progress/errors and line-by-line partial result.
- [ ] **Step 7: Implement responsive import dialog/panel** integrated with existing personel list and existing webApi session handling.
- [ ] **Step 8: Run web unit tests and typecheck.**
- [ ] **Step 9: Commit** `feat(web): preview and import workforce spreadsheets`.

### Task 5: End-to-end verification and migration safety

- [ ] **Step 1: Complete only test support needed to exercise the real UI/API workflow.**
- [ ] **Step 2: Run targeted unit/integration/E2E suites, `npm run check`, build, Prisma validate/migration status/drift checks; record exact pass/fail counts and any unavailable DB/browser prerequisite.**
- [ ] **Step 3: Commit** `test(workforce): verify safe personnel file imports`.

---

## Self-review

- Spec coverage: parser/limits/formulas (Task 1), safe schema and idempotency (Task 2), tenant and transaction/audit/outbox (Task 3), same-origin upload and preview/mapping/reporting UI (Task 4), end-to-end replay and partial success (Task 5).
- Shared interfaces: Task 1 `ParsedEmployeeFile` and row validator feed Task 3 service; Task 2 receipt model feeds Task 3 persistence; Task 3 routes feed Task 4 proxy/UI; Task 4 behavior feeds Task 5 browser test.
- Review Focus failures are pinned to Tasks 1, 3 and 4 above.
- No unrelated workforce CRUD, ADR policy or existing auth E2E behavior is changed.
