# GP-04 — Çok sektörlü kural şablonu ve sürümlü kural profili

**Tarih:** 2026-10-30
**Durum:** KOD EKLENDİ / TESTLER HENÜZ ÇALIŞTIRILMADI / PRODUCTION NO-GO
**Dal:** `feat/healthcare-mvp-foundation`
**Mimari karar:** `ADR-010-general-purpose-scheduling-platform.md`

## Kapsam ve sınırlar

GP-04, eski sağlık `RuleSetVersion` V1/V2 modelini değiştirmeden yeni `GenericRuleProfileV3` yapılandırmasını ekler. `RuleProfileVersion` imzalı, JSON snapshot + checksum + template source referansı saklar. `WorkspaceRuleProfile.currentVersion` tenant scoped ve monoton ilerleyen sürüm pointer'ıdır.

**GP-05 öncesi bu profil solver/worker/generation/publish akışında uygulanmaz.** Sağlık `RuleSetVersion` V1/V2'daki gerçek görev kısıtları ve published revision checksum'ları aynen kalır. Yeni profilleri `GP-05` ile generic solver'a dahil edince ilgili profile ID/version/checksum input contract, snapshot encryption ve replay korunarak bağlanmalıdır.

## Eklenenler

- `apps/api/src/modules/policies/domain/generic-rule-profile-v3.ts`: strict schema version 3, minimum dinlenme, kayan 7 günlük azami çalışma, ardışık gün, 4 soft fairness ağırlığı, tenant scoped görev kodu ile beceri koşulları; canonical JSON ve SHA-256 hash.
- `apps/api/src/modules/policies/domain/industry-rule-templates.ts`: HEALTHCARE, SECURITY, MANUFACTURING, PUBLIC_SERVICES, RETAIL_SERVICES ve CUSTOM için **immutable kod kayıtlı** başlangıç şablonu v1; versiyon/hash pin testleri. Seçilebilir şablonlar her zaman workspace sektörüne göre filtrelenir.
- `apps/api/prisma/migrations/20261030230000_gp_04_rule_profile_versions/migration.sql`: yalnız yeni profil ve version tabloları, tenant FK, unique index, version CHECK, DB UPDATE immutability trigger. Tenant gerçek silinmesi sırasında cascade saklı tutulur. Mevcut tablolarda ALTER/DROP/TRUNCATE yoktur.
- `RuleProfileService`: kurum sektörünü sunucudan çözer, şablonun o sektörde bulunmasını zorlar, strict overrides doğrular, requiredQualifications içindeki jobCategoryCode için tenant-scope active JobCategory doğrular, transaction advisory lock ile sıra garantiler, expectedVersion optimistic locking uygular ve audit/outbox ile aynı transaction'da append-only version saklar. Tüm okumalar checksum'ı yeniden doğrular.
- `RuleProfileController`: RBAC read/edit, billing entitlement guard.
- Next BFF allowlist yeni GET/POST yollarını kontrollü iletir; DELETE/PATCH/PUT erişimi yoktur.
- Genel sektörler için `GenericRuleTemplatePicker` (rule settings); sağlık için eski form aynen sürer.
- Statik hash/regresyon ve sentetik tenant entegrasyon/Playwright testleri eklendi; **bu oturumda çalıştırılmadı**.

## API

```http
GET  /v1/workspaces/:workspaceId/rule-profiles/templates
GET  /v1/workspaces/:workspaceId/rule-profiles
GET  /v1/workspaces/:workspaceId/rule-profiles/versions
POST /v1/workspaces/:workspaceId/rule-profiles/versions
```

POST örneği:
```json
{
  "templateCode": "BALANCED",
  "templateVersion": 1,
  "expectedVersion": 0,
  "overrides": {
    "minimumRestMinutes": 720,
    "maximumWorkMinutesPerRolling7Days": 2880,
    "maximumConsecutiveShiftDays": 5,
    "fairnessWeights": {
      "night": 35, "weekend": 35, "holiday": 20, "preference": 10
    },
    "requiredQualifications": [
      { "jobCategoryCode": "GUARD", "skillCode": "CCTV" }
    ]
  }
}
```

Bu örnekten önce GUARD kategorisinin aynı workspace içinde aktif tanımlı olması gerekir. Kural profiline yetkinlik eklemek beceri belgesi veya mevzuat doğrulaması yapmaz. Uygulanması GP-05 solver/validation işidir.

## Hard ve soft kurallar

- Hard: minimum vardiyalar arası dinlenme, kayan 7 günlük azami dakika, ardışık vardiya günü, görev kodu + gerekli beceri.
- Soft: gece/hafta sonu/tatil/tercih dengesi ağırlıkları, 0–100.
- Aynı personelin çakışan atamaları, izin/uygun olmama, kapsama/shift kapasitesi vb. ortak hard constraints GP-05 solverdaki mevcut domen kural kontrolleriyle aynı doğruluk seviyesinde korunmalıdır; GP-04'e otomatik uygulanıyor denmemeli.
- Tüm başlangıç değerleri **ürün örneğidir**: sektör, çalışan statüsü, sözleşme, toplu iş sözleşmesi ve mevzuata göre yetkili tarafından onaylanmadan kullanılmamalıdır.

## Geçiş / veri koruma

1. F4-01 migration checksum ve bağımsız backup/restore kalite kapıları ön şart.
2. İlk olarak izole sentetik PostgreSQL 16 DB'de legacy migration zincirini oluştur; eski `RuleSetVersion`, `ScheduleRevision`, `Assignment`, `AuditEvent` satır sayısı/checksum başlangıç kanıtı al.
3. GP-04 migration eklenerek migrate deploy çalıştır; öncesi/sonrası eski tablo satırları ve checksum'ları karşılaştır. Yeni iki tablonun tenant FK'si doğrulanmalı.
4. Sahte HEALTHCARE/SECURITY tenant'larında template filtrelemesi, her iki tenant'ın başka profile erişememesi, CREATE v1/v2, sürüm çatışması (409), beceri kategorisi foreign tenant (400), audit/outbox, DELETE/PATCH proxy 404 testleri.
5. DB trigger ile eski `RuleProfileVersion` üzerinde UPDATE başarısızlığı doğrulanmalı. Tenant silme cascade'ı yalnız disposable test ortamında sınanmalı.
6. Legacy V2 solver encrypted snapshot ve published revision hash'leri bit düzeyinde korunmalı.
7. Prod migration veya canlı sektör satışına **GO** yalnız bağımsız test, migration ve risk onayından sonra verilebilir.

## Doğrulama komutları (hiçbiri burada çalıştırılmadı)

```bash
git pull --ff-only
npm ci
npx prisma validate --schema apps/api/prisma/schema.prisma
npx prisma generate --schema apps/api/prisma/schema.prisma
npm run typecheck --workspace @nobet/api
npm run build --workspace @nobet/api
npm run typecheck --workspace @nobet/web
npm run build --workspace @nobet/web
npm run test:unit --workspace @nobet/api
npm run test:unit --workspace @nobet/web
# npm run build tamamlandıktan sonra:
node --test apps/api/test/gp04-rule-profiles.test.cjs

# Yalnız izole sentetik GP04 TEST DATABASE_URL kullanıldığında:
npm run db:preflight
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
npm run db:check-integrity
npm run test:integration --workspace @nobet/api
npm run test:e2e --workspace @nobet/web
```

**Production ve local development DB üzerinde migrate reset, drop, truncate veya restore yapma.**

## Kabul tablosu

| Kriter | Durum |
|---|---|
| Genel şablon ve domain tipi | Kodlandı, test edilmedi |
| Sektöre ait template filtreleme | Kodlandı, integration testi eklendi |
| Immutable version + SHA256 + update trigger | Kodlandı, DB çalıştırılmadı |
| Tenant RBAC + category kontrolü + billing | Kodlandı, test sonucu yok |
| Next BFF allowlist | Kodlandı, unit testi eklendi |
| Web GP04 şablon seçimi | Kodlandı, mock/Playwright testi eklendi |
| Legacy V1/V2 checksum ve published revision korunması | Kod eski modellere dokunmadı; gerçek DB fixture kanıtı eksik |
| Production deploy | **Yapılmadı** |

**Faz durumu: kısmi, release NO-GO.**
**Sıradaki GP-05:** SolverInputV3, worker version dispatch, generic jobCategory + requiredSkillCodes, fairness/constraint parity, legacy V2 replay.
