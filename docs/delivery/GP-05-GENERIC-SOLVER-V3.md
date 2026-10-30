# GP-05 — Generic Solver V3 / sektor bagimsiz planlama

**2026-10-30 | IMPLEMENTATION PARTIAL | NO-GO**
Dal: `feat/healthcare-mvp-foundation`. Bu teslimatta legacy V1/V2 worker, encrypted snapshot, RuleSetVersion, yayimlanmis revision, audit/outbox veya production queue degistirilmedi.

## Kapsam

- `packages/contracts/solver-input-v3.schema.json`, `solver-output-v3.schema.json`: V2'den tamamen ayri, strict V3 schema. `profession` yerine `jobCategoryCode`; tek beceri yerine `requiredSkillCodes[]`; `ruleProfileVersionId`, `ruleProfileSchemaVersion=3`, `ruleProfileChecksum` ve `ruleProfileHash`. Identity: tenantId, jobId, scheduleId, revisionId, snapshotHash, ruleProfileVersionId.
- `packages/contracts/solver-worker-request-v2.schema.json`, `solver-worker-response-v2.schema.json`: ayrilmis Python worker protocol 2.0. Production worker protocol 1.0 degistirilmedi.
- `apps/api/src/modules/optimization/domain/solver-contract-v3.ts`: Ajv V3 input/output; tenant/revision/seed identity; duplicate ID, foreign employee/shift, lock, absence, kategori ve beceri, dinlenme, rolling 7 gun ve ard arda gun siniri; fairness report bütünlük denetimi. Sadece output validation ile saldirganin urettigi veriye guvenilmez.
- `apps/api/src/modules/optimization/domain/solver-input-snapshot-v3.ts`: canonical sorted input, SHA-256 snapshot hash, verified replay/tamper rejection.
- `apps/api/src/modules/optimization/domain/solver-worker-contract-v2.ts`: worker transport v2 create/verify ve schemaVersion dispatch policy (saf fonksiyon; canli worker baglantisi yok).
- `apps/solver/generic_solver_v3.py`: ayrilmis CP-SAT generic sector solver. Kategori/çoklu beceri, izin, uygun olmama, kilitli atama, cakisma/dinlenme, kayan 7 gun, ard arda calisma gunu, FTE agirlikli total/night/weekend/holiday fairness hedefleri ve hesaplanmis adalet raporu. Python OR-Tools bağımlılığı mevcut solver requirements'ından gelir.
- `apps/api/test/solver-contract-v3.test.cjs` ve `apps/solver/tests/test_generic_solver_v3.py`: sentetik contract, integrity, tenant identity, kategoriler, çoklu beceri ve izin testleri.

## Mimari kritik sinir — Canli production GECISI YAPILMADI

API'deki `PrismaSolverSnapshotStore.create`, `GenerationWorker`, `validateIndependentSolverResult`, `ScheduleRevision` publication validator, `SolverInputSnapshot` DB encryption/outbox ve `GenerationJob` su anda V2 yolundadir; generic tenant zaten `SOLVER_V3_REQUIRED_FOR_SECTOR` ile reddedilir. Bu koruma KALACAK. Yeni domain/standalone runner kodunu canli queue'da kullaniliyor gibi yorumlamayin.

**Kalan zorunlu tamamlama:**
1. `ScheduleRevision`/DB uzerinden ayni tenant'a ait aktif `JobCategory`, ShiftNeedRule, GP-04 immutable `RuleProfileVersion` ve `ruleProfileChecksum` dogrulanarak V3 input assembler (kurum zaman dilimi, izin, history, locks) gelistir. SnapshotHash DB'de canonical/ciphertext olarak saklanmali.
2. Yeni `GenerationJob`/snapshot contractVersion ve ruleProfileVersionId metadata; *additive* migration; legacy row'lara V2 fallback; eski checksum, AES-GCM, expiry ve replay degismemeli.
3. Worker schemaVersion'a gore executable/validator dispatch etmeli. Protocol 1.0 legacy, 2.0 generic. Subprocess input-output size, timeout, cancellation, retry, dead-letter ve resource limits aynen uygulanmali.
4. V3 independent attestation geri bildirimden bagimsiz, approved absences, conflicts, qualification, rest, rolling window, consecutive, fairness ve published external unverified kuralini kontrol etmeli. Hatalı/eksik fairness report kabul edilmemeli.
5. `ScheduleRevision` publish/generation result, manual assignment, PDF/XLSX ve GP-04 rule profile snapshot ile V3 baglanmali; eski V2 immutable published revision korumali.
6. `preferences` soft objective GP-05 standalone solver'da **henüz optimize edilmiyor**; yalnız raporlanıyor. Tam preference objective ve FTE fairness decomposition testlerle dogrulanmadan full parity yok.
7. 20/50/100 sentetik HEALTHCARE, SECURITY ve MANUFACTURING fixture ve property/regression testleri; eski V2 fixture ve encrypted replay hash byte-identical kalmali.

## Limitler, guvenlik ve hukuki notlar

Bu mimari genel vardiya planlama is kurallarini modellemektedir; belirli sektorun hukuki dinlenme, mesai ve sertifika uygunlugunu **garanti etmez**. GP-04 sample limits sadece kullanıcı/kurum onayli politika girdileridir. Sektor ve tenant kategorileri birbirine karistirilmaz. Cozucuye gercek personel verileri ile bu asamada test yapma.

## Testler — bu oturumda CALISTIRILMADI

Bu oturumda GitHub uzerinden kod yazildi. Uzak repo icin calisir kod checkout/CI runtime erisimi yoktu. Mevcut konteynerde `ortools` Python paketi bulunmadigi icin Python CP-SAT testi calistirilmadi. Testlerin PASS oldugu iddia edilmez.

```bash
git pull --ff-only
npm ci
npm run typecheck --workspace @nobet/api
npm run build --workspace @nobet/api
node --test apps/api/test/solver-contract-v3.test.cjs
node --test apps/api/test/solver-contract-v2.test.cjs
python -m unittest discover -s apps/solver/tests -p 'test_generic_solver_v3.py' -v
python -m unittest discover -s apps/solver/tests -v
```

Staging/test database gerekiyorsa yalniz sentetik ve disposable PostgreSQL 16 kullanin. GP-05 yeni migration icermemektedir ve herhangi bir DB'ye uygulanmamistir.

## Kabul tablosu

| Kanit | Durum |
|---|---|
| Sektor bagimsiz V3 schema ve domain validator | Kod eklendi, calistirilmadi |
| Ayri V3 Python CP-SAT runner | Kod eklendi, calistirilmadi |
| Ayri worker protocol v2 | Kod eklendi, production dispatch yok |
| Snapshot canonical/hash | Kod eklendi, veritabani baglantisi yok |
| End-to-end gen job → V3 → independent attestation → publish | **YOK, release blocker** |
| V2 byte-level replay ve checksum parity | **Dogrulanmadi** |
| 20/50/100 kisi performance | **Calistirilmadi** |
| Cross-tenant DB security | **Test edilmedi** |
| Production activation | **KAPALI** |

**Karar: GP-05 temel teknik iskelet tamamlandi fakat GP-05 tum kabul kriterleri tamamlanmadi. Bu asama production icin NO-GO.** Sonraki is eklenecek koddan önce izole CI/typecheck ve V3 result validation testlerini duzeltmek; daha sonra V3 persistence + worker + attestation uyarlamasini tek atomik test dizisiyle bitirmek.
