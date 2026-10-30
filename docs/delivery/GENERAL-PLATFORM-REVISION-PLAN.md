# Genel Platform Revizyonu — Uygulama Planı

**Durum:** Planlandı, henüz uygulama yapılmadı.
**Bağlı ADR:** `docs/adr/ADR-010-general-purpose-scheduling-platform.md`
**Başlangıç:** F3 tamamlanmış sağlık MVP; F4 security/migration/billing çalışmaları kısmi. **F4-01 ve F4-08 güvenlik kapılarını atlama.**

## Öncelik sıralaması ve teslim paketleri

| Paket | İş | Değişiklik | Test / kanıt | Bağımlılık |
|---|---|---|---|---|
| GP-01 | Sektörsüz terminology ve kapsam | health-hardcode envanteri, API/UI/solver boundary listesi, ADR onayı | dosya/route envanteri | ADR-010 |
| GP-02 | Genel sektör profili | additive IndustryProfile, Organization industry association, legacy HEALTHCARE fallback | fresh+upgrade migration, 2 tenant | F4-01 |
| GP-03 | Genel görev kategorileri | JobCategory, Employee/ShiftNeedRule generic role association, legacy enum dual-read | import/create/update/count/tenant tests | GP-02 |
| GP-04 | Kural/şablon registry | immutable versioned templates, generic rule schema, override+checksum | checksum, hard-soft priority, version tests | GP-03 |
| GP-05 | Solver V3 kontratı | `jobCategoryCode`, skills ve general scheduling needs; V1/V2 compatibility adapter | contract, encrypted snapshots, retry, fairness, replay | GP-04 |
| GP-06 | Genel onboarding ve panel | Kurum/Sektör/Birim/Senaryo seçimi; var olan sağlık onboarding backward compatible | desktop/tablet/mobile Playwright | GP-02,03 |
| GP-07 | İlk sektörel template'ler | HEALTHCARE, SECURITY, MANUFACTURING (sadece örnek şablon, mevzuat iddiası yok) | gerçek olmayan 20/50/100 kişi fixture | GP-04,05 |
| GP-08 | Generic izin/vardiya UX | takvimden izin; role-specific etiket; rapor ve export sektörsüz metin | Playwright, PDF/XLSX content tests | GP-06 |
| GP-09 | Tenant/Billing alignment | OWNER-based cap değerlendirmesi; BillingAccount'a geçiş kararı, module entitlements | cross-tenant read/write, quota race | GP-02, F4-11 |
| GP-10 | Migration + Pilot acceptance | old healthcare snapshots immutable; isolated migration; health parity + 2 non-health E2E | F3/F4 check full PASS, backup restore | bütün paketler |

## Domain dönüşüm haritası

| Bugünkü alan | Hedef | Geçiş stratejisi |
|---|---|---|
| `Organization.name` | Kurum/çalışma alanı ismi | değiştirme |
| `Organization.unitName` | Varsayılan birim | değiştirme, sektör etiketleri UI'da |
| `hospitalName` API parametresi | `organizationName` | additive alias, legacy API testleri |
| `Profession` enum | `JobCategory` kayıtları | dual read/write, explicit mapping, eski enum'u hemen silme |
| `Employee.profession` | `Employee.jobCategoryId` | nullable additive FK, backfill, sonra yeni validasyon |
| `ShiftNeedRule.profession` | `ShiftNeedRule.jobCategoryId` | nullable additive FK, eski kural replay |
| `RuleSetVersion.requiredQualifications` | Genel `RuleProfileVersion` | versioned adapter, published checksum değiştirme |
| `ShiftType` | Genel shift | aynı tablo, template ile sektör varsayılanları |
| `SolverInputV2` | `SolverInputV3` | yan yana yaşat, asla inplace overwrite etme |
| `TemporaryStaffingRequest` | Genel dış personel görevlendirmesi | ADR-009 doğrulama semantiği korunarak adapter |
| `WorkspaceSubscription` | sektörsüz plan | tenant scoped kalır, ileride billing account |

## İş kuralları

**Ortak hard rule örnekleri:** Aynı anda çakışan atama yok, minimum dinlenme, uygun olmama, görev niteliği, vardiya ihtiyaç sayısı, yasal/kurumsal zorunlu koşullar. Bu koşullar tenant ve template ile versiyonlanmalı; tüm sektörlere aynı varsayılan mevzuat süresi uygulanmamalı.

**Ortak soft rule örnekleri:** Gece/hafta sonu/özel gün dengesi, çalışan tercihleri, eşit vardiya yükü, son vardiyadan sonra toparlanma. Ağırlıklar sektör ve kurum seçimine bağlı kalmalı.

**Sektörel temalar:** Sağlık: uzmanlık ve servis/nöbet. Güvenlik: lokasyon, sertifika, gece, kapsama. Üretim: hat/makine yetkinliği, rotasyon, kesintisiz vardiya. Kamu: ekip, olay ve görev bölgesi. Çok lokasyon desteği eklenmeden güvenlik lokasyon constraint'leri tamamen destekleniyor denmemeli.

## Mimari kalite ilkeleri

1. `domain` sadece saf policy ve contract'a bağlı; `infrastructure` Prisma, NestJS ve BullMQ adapter'larını içerir.
2. `OrganizationId` her write/read/solver/export/filter işleminde sunucudan doğrulanır. Sektör template ID'si tenant erişimini by-pass etmez.
3. Versioned templates checksum, current revision ve archived snapshots ayrı; publish immutable.
4. Migration dual-write döneminde tekrar çalıştırılabilir, idempotent ve en son eski kolon kaldırmaya gerek duyulursa ayrı release onayına bağlı.
5. Tüm fixture/testler sentetik ve farklı tenant sektörlerini içerir.
6. Mevcut sağlık kullanıcılarının açılış/giriş/çizelge PDF/XLSX davranışları geriye dönük korunur.

## Başlangıç için hazır Codex görevi — GP-01

```text
NÖBET ÇİZELGESİ — GP-01 GENEL PLATFORM MİMARİ REVİZYONU
Repo: muratbalcif/nobet-cizelgesi
Branch: feat/healthcare-mvp-foundation

Amaç: Sağlık odaklı mimariyi çok sektörlü SaaS'a dönüştürmek için önce hardcode bağımlılık envanteri, ADR ve sınırlı, güvenli hazırlık refactor'ü oluştur.

1. docs/adr/ADR-010-general-purpose-scheduling-platform.md ve docs/delivery/GENERAL-PLATFORM-REVISION-PLAN.md dosyalarını incele.
2. Prisma Profession enum, Employee.profession, ShiftNeedRule.profession, RuleSetVersion qualification, solver input V1/V2, workspaces hospitalName, import/exports, API, BFF, UI, SEO/landing copy ve test fixture'lardaki sağlık bağımlılıklarını dosya bazında listele.
3. Her bağımlılığı COMMON_CORE, HEALTHCARE_ADAPTER, LEGACY_COMPATIBILITY ya da UI_COPY olarak sınıflandır.
4. Hangi DTO/API/DB/solver sözleşmelerinin sürüm gerektireceğini göster; yayımlanmış revision ve encrypted snapshot hash'lerini asla değiştirme.
5. Mimarinin monolit içinde modüler çekirdek + adapter biçimini koru. Ayrı microservice üretme.
6. IndustryProfile, JobCategory ve generic rule template için additive migration taslağı hazırla; migration uygulama.
7. Mevcut sağlık akışının regresyon ve iki sağlık dışı tenant test planını yaz.
8. Her aşama için acceptance/rollback adımlarını belirle.

Zorunlu: Var olan applied migration'ları değiştirme. Gerçek DB'ye müdahale etme. ADR-009 ve tenant RBAC/audit/billing korunsun. Kod yazarsan typecheck/testleri çalıştır. Testleri çalıştırmadıysan PASS deme.
```

## Kabul ve yayın kapısı

Bu dönüşüm **Faz 3'ü sıfırlamaz**; F3 sağlık MVP özellikleri korunarak genel platforma taşınır. GP-10 tamamlanmadan yeni sektörler 'production ready' olarak ilan edilmemelidir. F4 staging/security/backup/ops işleri paralel yürüyebilir, ancak eski şema migrate edilmeden F4-01 kanıtı gerekir.
