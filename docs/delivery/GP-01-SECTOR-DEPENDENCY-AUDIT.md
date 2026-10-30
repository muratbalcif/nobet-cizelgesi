# GP-01 — Sektör Bağımlılık Envanteri ve Geçiş Analizi

**Tarih:** 2026-10-30 · **Durum:** İnceleme ve risksiz UI metin revizyonu tamamlandı; GP-02 migration henüz uygulanmadı.
**Temel karar:** `docs/adr/ADR-010-general-purpose-scheduling-platform.md`.
**Referans plan:** `docs/delivery/GENERAL-PLATFORM-REVISION-PLAN.md`.

## Tarama sonucu — sektör bağımlılıkları

| Dosya/katman | Gözlenen bağ | Sınıf | Güvenli hedef ve taşıma sırası |
|---|---|---|---|
| `apps/api/prisma/schema.prisma` | `Profession` enum DOCTOR/NURSE/MIDWIFE/TECHNICIAN/OTHER, `Employee.profession`, `ShiftNeedRule.profession` | HEALTHCARE_ADAPTER + LEGACY_COMPATIBILITY | GP-02/03 nullable sektörel profile + tenant-scoped `JobCategory`; enum ve kolonlar hemen silinmez |
| `apps/api/src/modules/tenancy/presentation/create-workspace.dto.ts` | `hospitalName` required | LEGACY_COMPATIBILITY | GP-06 `organizationName` ile server-side canonical DTO; ikisinin aynı anda çelişmesi reddedilmeli |
| `apps/api/src/modules/tenancy/application/workspaces.service.ts` | `hospitalName`, `HOSPITAL_NAME_INVALID` | HEALTHCARE_ADAPTER | Normalizasyon ayrı domain policy; eski alan hala kabul edilir |
| `apps/api/src/modules/workforce/presentation/employee.dto.ts` | `Profession` DTO validasyonu | HEALTHCARE_ADAPTER | Generic `jobCategoryId` doğrulaması ve tenant scoped lookup; eski DTO'yu deprecate etmeden koru |
| `apps/api/src/modules/workforce/domain/employee-import.ts` | Sabit sağlık meslekleri; `profession` zorunlu | HEALTHCARE_ADAPTER | CSV `jobCategoryCode` mapping + eski `profession` legacy adapter; hata kodları korunur |
| `apps/web/src/components/workforce/employee-import-mapping.ts` | `profession` zorunlu mapping alanı | LEGACY_COMPATIBILITY | Tenant profile'a göre job category; eski CSV dosyaları yine geçerli |
| `apps/api/src/modules/scheduling/presentation/shift-plan.dto.ts` | `ShiftNeedRule.profession` beşli enum | HEALTHCARE_ADAPTER | Generic shift requirement: `jobCategoryId`, `requiredSkillCodes` |
| `apps/api/src/modules/policies/domain/rule-set-policy.ts` | `RuleProfession` ve `requiredQualifications[].profession` | LEGACY_COMPATIBILITY | RuleProfile V3; immutable V1/V2 rule-set snapshots doğrulaması aynen korunur |
| `apps/api/src/modules/optimization/infrastructure/prisma-solver-snapshot-store.ts` | `employee.profession`, `ShiftNeedRule.profession`, tekil profession eşleştirme | HEALTHCARE_ADAPTER | Versioned assembler: legacy V2 ve generic V3, tenant+revision snapshot identity korunur |
| `packages/contracts/solver-input-v2.schema.json` | Employee/shift profession enum; strict `additionalProperties:false` | LEGACY_COMPATIBILITY | V2 şeması hiç değiştirilmez, yeni `solver-input-v3.schema.json` eklenir |
| `apps/api/src/modules/optimization/domain/solver-contract-v2.ts` | V2 Ajv doğrulama + snapshotHash | LEGACY_COMPATIBILITY | V3 validator ayrı; worker dispatch V2/V3 seçimi |
| `apps/solver/solver_contract.py` | V1/V2 input-output validators, worker protocol V1 | LEGACY_COMPATIBILITY | V3 Pydantic/JSONSchema validation ayrı; eski işlerin replay'i sürer |
| `apps/web/app/page.tsx` | 'Sağlık birimleri', 'Hastane', Acil Servis örnekleri | UI_COPY | GP-01 yalnızca genel ürün metinlerine dönüştürüldü |
| `apps/web/src/components/dashboard/workspace-dashboard.tsx` | Çoğunlukla 'birim', 'personel', 'vardiya' genel terimler | COMMON_CORE | Değişiklik gerekmiyor |
| `apps/api/src/modules/tenancy/domain/access-policy.ts` | Workspace OWNER/SCHEDULER/VIEWER ve tenant guard | COMMON_CORE | Olduğu gibi kalır |
| `apps/api/prisma/schema.prisma` | LeaveRequest, Availability, ShiftType, ScheduleRevision, AuditEvent, OutboxEvent, Subscription | COMMON_CORE | Mevcut domain korunur, ihtiyaç olduğunda sektörel policy adapter |
| `apps/api/prisma/schema.prisma` | TemporaryStaffingRequest/ExternalPerson ve UNVERIFIED_EXTERNAL | COMMON_CORE + LEGACY_COMPATIBILITY | Sektör özel UI/etiketler opsiyonel, ADR-009 verification güvenliği sabit |

### Ek risk: hardcoded varsayımlar

- `ShiftPeriod` sadece DAY/NIGHT; kesintisiz üretim için 3 vardiya veya özel zaman blokları gerekebilir. `ShiftType.startMinute/durationMinutes` genel veri olarak kullanılabilir, ancak V2 fairness gece varsayımını değiştirmek replay riskidir.
- `ShiftNeedRule` tek profession ve tek required skill kullanır; güvenlikte sertifika/lokasyon, üretimde çoklu makine yetkinliği için V3 çoklu kısıt tasarımı gerekir.
- `RuleSetSnapshot` sabit dinlenme/7-gün/ardışık vardiya sınırlarını bütün tenant'lara aynı schema ile uygular; sektör şablonu bu değerleri hukuki doğrulama yapmadan otomatik atamamalıdır.
- Billing F4-11 `Organization` ve user OWNER üzerinden hesaplanır; sektör/template kimliği otomatik yeni billing hakkı sağlamamalıdır.
- Sağlık dışı meslekleri mevcut `Profession.OTHER` olarak kaydetmek kalıcı çözüm DEĞİLDİR; kimlik, nitelik ve solver hard-rule kaybı doğurur.

## Geçiş sözleşmesi (kırmadan genişlet)

1. **GP-02:** `IndustryProfile` sektör registry + nullable `Organization.industryProfileId`. `Organization.name` ve tüm primary/foreign key'ler korunur; mevcut tenant'lar için HEALTHCARE fallback **okuma adaptörüdür**, aniden toplu update değil. Yeni sektör kodları validate edilir; profile seçimi tenant yetkisi gerektirir.
2. **GP-03:** `JobCategory(organizationId, code, displayName, active)`, nullable `Employee.jobCategoryId` ve `ShiftNeedRule.jobCategoryId`. Deterministic `HEALTHCARE:* ` eşleştirme her tenant içinde yapılır. `profession` legacy alanları dual-read/dual-write aşamasında silinmez.
3. **GP-04:** Immutable `ScheduleTemplateVersion` + `RuleProfileVersion` ile hard/soft registry. Her aktif plan template hash/version referansı tutar. Eski `RuleSetVersion` checksum/verileri aynen saklanır.
4. **GP-05:** `SolverInputV3` generic `jobCategoryCode` ve qualification capabilities taşır; V2 solver ve worker contract olduğu gibi tutulur. Mevcut encrypted snapshots V2 olarak geri doğrulanabilir.
5. **GP-06:** Yeni onboarding API'yi `organizationName` kabul edecek biçimde genişletir; eski `hospitalName` alias ile devam eder. Çift gönderimde, farklı değerler varsa 400; her ikisi yoksa 400. Next BFF allowlist korunur.
6. **GP-07/10:** HEALTHCARE parity + SECURITY/MANUFACTURING sentetik smoke ve integration testleri, eski published revision'lar byte+checksum sabitliği.

## Additive migration taslağı (UYGULANMADI)

Bu aşamada **SQL migration dosyası oluşturulmadı**. GP-02 için şu DDL, mevcut şemaya göre uyarlanarak yeni timestamp ile planlanmalıdır:

```sql
CREATE TABLE "IndustryProfile" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "code" VARCHAR(64) NOT NULL UNIQUE,
  "displayName" VARCHAR(120) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true
);
ALTER TABLE "Organization" ADD COLUMN "industryProfileId" TEXT;
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_industryProfileId_fkey"
  FOREIGN KEY ("industryProfileId") REFERENCES "IndustryProfile"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "JobCategory" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "displayName" VARCHAR(120) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "JobCategory_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id"),
  CONSTRAINT "JobCategory_organizationId_code_key" UNIQUE ("organizationId", "code"),
  CONSTRAINT "JobCategory_id_organizationId_key" UNIQUE ("id", "organizationId")
);
ALTER TABLE "Employee" ADD COLUMN "jobCategoryId" TEXT;
ALTER TABLE "ShiftNeedRule" ADD COLUMN "jobCategoryId" TEXT;
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_jobCategoryId_organizationId_fkey"
  FOREIGN KEY ("jobCategoryId", "organizationId")
  REFERENCES "JobCategory"("id", "organizationId");
ALTER TABLE "ShiftNeedRule" ADD CONSTRAINT "ShiftNeedRule_jobCategoryId_organizationId_fkey"
  FOREIGN KEY ("jobCategoryId", "organizationId")
  REFERENCES "JobCategory"("id", "organizationId");
```

Notlar: `Organization` insert default sektör seçimi application tarafında zorunlu kılınmadan önce DB nullable tutulmalı. `gen_random_uuid()` seed stratejisi, Unicode code kontrolü ve Prisma model isimleri GP-02 implementation sırasında netleştirilmeli. Sektöre özgü rol seed'leri tenant başına deterministik ve idempotent yapılmalı. Uygulanmış migration'lar asla düzenlenmemeli.

## Regresyon ve veri güvenliği senaryoları

- V1 API: eski `hospitalName` payload ile workspace oluşturma; workspace isolation ve default department aynı kalır.
- V1 employee import ve role mapping, eski `profession` sonuçları aynen.
- Legacy RuleSet V1/V2 canonical checksum yeniden hesaplandığında mevcut checksum sabit.
- Solver V2 snapshotHash ve published revision assignment'ları, V3 özelliği açık olsa bile değişmez.
- Yeni tenant SECURITY personeli SECURITY:GUARD rolü ve sertifika kaydıyla, MANUFACTURING personeli operator rolüyle V3 solver üzerinden planlanır; birbirine veri sızmaz.
- V3 hard-rule guard: yanlış nitelik, başka tenant'ın JobCategory'si, aynı anda iki görev, yetersiz dinlenme, izin ve açık kadro.
- Legacy ve yeni sektörlerde PDF/XLSX export, audit/outbox, optimistic locking, revision lifecycle değişmez.
- Staging/prod migration için F4-01 drift/backup/restore kapıları zorunlu.

## İş dağıtımı ve kabul

**GP-01 teslim:** envanter ve bu geçiş taslağı; yalnız risksiz landing UI metinleri değiştirildi; DB, API, solver/worker sözleşmesi, F3 published snapshot'lar değişmedi.

**GP-01 henüz doğrulanmayanlar:** tüm dosyalarda otomatik source scan, Node/TS build, Playwright ve gerçek DB. Tam repo grep/CI taraması GP-02 öncesi yapılmalı.

**GP-02 başlamadan önce:** ADR-010 onayı, F4-01 migration kanıtı, sağlık compatibility fixture ve sentetik ayrı DB mevcut olmalı.
