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


## 2026-10-30 — Kritik işleri kapatma ilerlemesi (ek geliştirme)

Bu ek çalışmada aşağıdaki somut parçalar tamamlandı:
1. `20261031010000_gp_05_solver_v3_version_metadata` migration'ı: V2 default koruyan `contractVersion`, nullable `ruleProfileVersionId`, snapshot profile checksum, DB CHECK ve **tenant composite FK**. Uygulanmış migration dosyaları ve existing records değiştirilmedi. **Migration henüz çalıştırılmadı.**
2. `SolverSnapshotStore.getForWorker` V3 şifre çözme sonrası canonical SHA-256, tenant/job/schedule/revision ve immutable profile checksum kontrolü yapabiliyor. V2 okuma davranışı korunuyor. V3 snapshot yaratma henüz kuyruğa bağlanmadı.
3. Worker, V3 input geldiğinde V2 runner/attestation'a düşürmeden **`SOLVER_V3_PUBLICATION_NOT_READY`** ile fail-closed davranır. Böylece eksik V3 publish safety gate atlanmaz.
4. V3 Python solver personel tercihini CP-SAT objective'e bağladı. V3 çıktısının fairness ledger'ı API doğrulayıcısında alan/weight/bütünlük açısından denetleniyor.
5. `gp05-version-migration.test.cjs` ve ilgili TypeScript sözleşme testleri eklendi. Çalıştırılmadı.

### Kapanmayan kritikler ve neden NO-GO

- Gerçek V3 **transactional input assembler** (current tenant profile, active JobCategory, shifts, approved absence, manual locks, FTE history, reliable day type) henüz yok.
- V3 **encrypted snapshot CREATE**, idempotent queue commit ve secure outbox publish bağlantısı yok. Read/verify tek başına yeterli değil.
- BullMQ V3 subprocess dispatch / cancellation / retry / independent V3 attestation / publication assignment projection yok. Worker'daki fail-closed guard bu boşluğu bilerek korur.
- Generic sektorlerde `ScheduleRevision` oluşturma/publish hala legacy RuleSet V2 bağımlılıklarına sahip. Bu değiştirilmedikçe "V3 çalışıyor" denemez.
- Full build/test/integration/performance, V2 replay parity ve restore testleri **çalıştırılmadı**.

Önerilen zorunlu tamamlama sırası: (a) izole DB migration & Prisma validate, (b) generation adapter + profile verified snapshot, (c) version-aware BullMQ dispatch, (d) bağımsız V3 rule attestation, (e) publish/READY projection + manual edits, (f) sentetik E2E + perf & replay, (g) kademeli staging flag, (h) production release onayı.

Yalnız sentetik disposable PostgreSQL üzerinde:
```bash
npx prisma validate --schema apps/api/prisma/schema.prisma
npx prisma generate --schema apps/api/prisma/schema.prisma
npm run typecheck --workspace @nobet/api
npm run build --workspace @nobet/api
node --test apps/api/test/gp05-version-migration.test.cjs
node --test apps/api/test/solver-contract-v3.test.cjs
python -m unittest discover -s apps/solver/tests -p 'test_generic_solver_v3.py' -v
```
**Bu geliştirme production GO kararı vermez.**


## 2026-10-30 — GP-05 uçtan uca entegrasyon uygulaması

Bu turda eklenen kod:
- `20261031020000_gp_05_shift_category_identity` migration: ShiftInstance.jobCategoryId ve ScheduleRevision.ruleProfileVersionId, tenant-scoped composite FK, mevcut kayıtları NULL bırakan eklemeli veri geçişi.
- Genel kurumda `prepareDraftShifts` seçili immutable RuleProfileVersion'a bağlanır; eski RuleSet V2 sağlık akışı ayrı kalır.
- `create-generic-generation.ts`: kategori/beceri, izin, availability, manuel atama, history, GP-04 policy ile V3 snapshot assembler; AES-GCM şifreli kayıt, job, optimistic revision state ve audit/outbox aynı DB transaction'ında oluşturulur.
- `PrismaSolverSnapshotStore`: eski V2 akışına dokunmadan yeni genel sektör dalını açar; snapshot AAD/hash ve profile identity kontrol edilir.
- `GenerationWorker`: V2 veya V3 kontratına göre Python subprocess/worker transport ve sonuç doğrulayıcıyı seçer. V3 çalışan mevcut personel/kategori/beceri/shift, leave, published duties ve UNVERIFIED_EXTERNAL konularını yeniden doğrular; V3 bağımsız attestation v3 yazar.
- `verifiedGenericSolverAssignments`: v3 attestation/tenant/hash/profile tam eşleşme olmadan projeksiyon sunmaz.
- `prisma-generic-publisher.ts`: READY V3 revizyonu için mevcut izin, personel becerisi, requiredQualifications, yayınlanmış diğer duties, manuel atamalar ve rule profile üzerinden yeniden kontrol ve atomik publish/audit; eski V2 publisher'dan ayrıdır.
- `GP05_GENERIC_SOLVER_ENABLED=true` **açık opt-in bayrağı** olmadan yeni genel shift hazırlama, generation, worker ve publish etkinleşmez.
- Yeni projection ve migration güvenlik testleri eklendi.
- `.github/workflows/gp05-v3-validate.yml` Github Actions'ta tetiklendi; çalıştırma **adımlara başlamadan başarısız** (run 41097929159). Derleme/test sonucu alınamadı. Önceki Github faturalandırma engeli olası nedenlerden biridir ancak log içeriği mevcut olmadığından kesin tanı değildir.
- Repo kaynak dosyaları üzerinde statik çapraz-kontrol **PASS**; bu, Prisma validate veya uygulama derlemesi kanıtı değildir.

**ÇOK ÖNEMLİ:** GP-05 production ve pilot için halen **NO-GO**. Bu turda gerçek npm/Prisma/Python/Playwright/DB migration çalıştırılamadı. Gerçek database modeli üzerindeki migration, eski V2 snapshot replay, V3 worker retry/cancel, E2E READY/PUBLISH, immutable archive ve concurrent publish testleri geçmeden `GP05_GENERIC_SOLVER_ENABLED` açılmamalıdır. Ayrıca kod incelemesinde yeni shift need doğrulaması, çoklu tenant concurrency ve sahadaki personel preference fairness raporlaması manuel risk değerlendirmesi gerektirir.

Bu rapordaki önceki 'V3 queue bağlanmadı' satırları, bu ek uygulamadan önceki durumu açıklamaktadır; yeni kod bağları eklenmiş olsa da **çalışır halde doğrulanmış değildir**.

## GP-05 devam kontrolü — 2026-10-30

Feature dalında aşağıdaki ek sertleştirmeler uygulandı:

- `@nobet/contracts` paketinin `files` ve `exports` listesine `solver-input-v3`, `solver-output-v3`, `solver-worker-request-v2`, `solver-worker-response-v2` şemaları eklendi. Önceki haliyle runtime `require.resolve` çağrıları bu modülleri yükleyemiyordu.
- Genel sektörün READY durumuna geçmesi artık eşleşen `contractVersion=3.0`, `ruleProfileVersionId`, source revision version ve bağımsız sonuç doğrulamasını gerektirir. Eski V2 davranışı korunur.
- Genel yayınlamada `JobCategory.active` kontrolü vardiya ve personel için yeniden uygulanır; değiştirilen/kaldırılan aktif vardiya ihtiyaçları reddedilir; SWAP ve MANUAL kaynaklı atamalar atlanmadan korunur.
- V3 geçmiş resmî tatil iş yükü hesaplaması geçmiş tatil takvimini kullanır.
- Eski `SOLVER_V3_PUBLICATION_NOT_READY` beklentisini taşıyan statik test güncellendi. V3 shared schema exports, READY kapısı, tenant bazlı FK ve sonuç projeksiyonu için regresyon testleri eklendi.
- Paket export ve migration bağlantıları statik olarak kontrol edildi; **geçerli bir npm/Prisma/OR-Tools test PASS kanıtı hâlâ yok**.

### CI engeli ve kabul

Feature dalının GitHub Actions akışları oluşturuldu. Bazı run'lar birkaç saniyede failed statüsüne geçti; jobs/steps loglarında test çıktısı alınamadı. Hesap faturalandırması veya runner erişimi engeli olasıdır, fakat yalnız status bilgisiyle kesin neden doğrulanmadı.

Bu nedenle:
- `GP05_GENERIC_SOLVER_ENABLED` varsayılan olarak false/kapalı kalmalı.
- Migration'lar production ya da mevcut development DB üzerinde uygulanmadı.
- Release onayı **NO-GO**: isolated Prisma validate/migrate, TS build, V3 Python CP-SAT, V2 byte replay, 2-tenant/2-sector E2E, READY/PUBLISHED rollback ve concurrency kontrolü geçmeli.
- Özellikle yeni çalışan iş kategorisi/izin güncellemesi ile çözücü sonucu arasındaki yarış koşulları ve 20/50/100 kişi performans benchmark'ları gerçek testle doğrulanmalı.
