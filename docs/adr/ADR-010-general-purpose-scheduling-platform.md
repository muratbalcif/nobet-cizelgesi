# ADR-010 — Genel Amaçlı Nöbet ve Vardiya Planlama Platformu

**Durum:** Önerildi (onay ve uygulama bekliyor)
**Tarih:** 2026-10-30
**Kapsam:** `feat/healthcare-mvp-foundation`, mevcut F3/F4 ürün çekirdeğinin genişletilmesi

## Karar

Nöbet Çizelgesi sağlık sektörü için tekil uygulama değil, **genel amaçlı çok kiracılı nöbet/vardiya planlama SaaS'ı** olacaktır. Sağlık, ilk sektörel template/modül olarak çalışacaktır. İş kuralı profili tenant seviyesinde, gerektiğinde departman düzeyinde override edilebilir; planlama çekirdeği ve solver sektör isminden bağımsız kalır.

**Sektörler (ilk adaylar):** HEALTHCARE, SECURITY, PUBLIC_SERVICES, MANUFACTURING, RETAIL_SERVICES, CUSTOM. Sektör anahtarlarının kapalı enum olmaması değerlendirilmeli; yeni sektörün production schema migration gerektirmemesi hedeflenir. Hiçbir sektörün hukuki uyumluluğu otomatik vaat edilmez.

## Bugünkü sağlık bağımlılıkları

- Prisma `Profession` enum: `DOCTOR/NURSE/MIDWIFE/TECHNICIAN/OTHER`; `Employee.profession`, `ShiftNeedRule.profession`.
- `WorkspacesService.create`/DTO: `hospitalName`, `unitName` ve varsayılan departman.
- `RuleSetVersion` ve `requiredQualifications` meslek tipleri sağlık varsayımlarını yansıtır.
- Solver V2 kontratı `employees[].profession`, `shifts[].profession`; snapshot ve checksum/attestation buna bağlıdır.
- Web onboarding, ana sayfa ve sağlık örnekleri.
- Billing F4-11, workspace/OWNER temelli; kurumsal billing account ileride ayrıca kurulmalıdır.
- ADR-009 `UNVERIFIED_EXTERNAL`, geçici dış birim personeli kimliği; bu güvenlik kuralı kaldırılmamalı.

## Hedef domain sınırları

1. **Identity/Tenancy:** User, Membership, Organization/Workspace; sektör bağlamı `IndustryProfile`, `TemplateVersion` ile ilişkilidir. Tenant izolasyonu sabit.
2. **Workforce:** Employee (genel adlandırma ileride StaffMember olabilir), Role/JobCategory, Skill/Qualification, Department, Capacity/FTE, active. Meslek katalogu tenant scoped veya sektörel seed olarak tanımlanır.
3. **Availability & Leave:** Genel izin, mazeret, uygun olmama ve tercihleri tutar; özel izin alt türleri template metadata ile sağlanır.
4. **Scheduling:** ShiftType, ShiftNeed, Assignment, ScheduleRevision, published snapshot; sektör bilgisi değil, iş kuralı ve nitelik kısıtları girdi olur.
5. **Rules:** Hard/soft rule registry, versioned RuleProfile, portable template snapshots, per-tenant overrides, canonical checksum.
6. **Optimization:** Versioned, sektörsüz solver contract V3; genel `jobCategoryCode`, `requiredSkillCodes` ve capability özellikleri. V1/V2 replay/verification geçiş sürecinde korunur.
7. **Billing/Audit/Outbox:** Her sektörde aynı temel platform kabiliyetleri; sektör paketleri modül entitlement'larıyla genişletilebilir.

## Temel veri modeli (öneri; bu ADR migration değildir)

- `IndustryProfile(id, code, displayName, version, active)`: versioned registry/catalog.
- `Organization.industryProfileId?`, `Organization.industryContextVersion?`: eski workspace için fallback `HEALTHCARE`.
- `JobCategory(id, organizationId, code, label, active)` ve `Employee.jobCategoryId?`: tenant-scoped yeni model.
- `ShiftNeedRule.jobCategoryId?`: eski `profession` kolonu ile bir süre birlikte tutulur.
- `ScheduleTemplate(id, industryCode, code, version, rulesSnapshot, checksum, active)`.
- `WorkspaceTemplateSelection(organizationId, departmentId?, templateId, selectedVersion, configuredSnapshot, checksum)`.
- `RuleProfileVersion` immutable snapshot; healthcare `RuleSetVersion` bir compatibility adapter üzerinden çalışır.
- İleride `BillingAccount` organizasyon gruplarını tutabilir; bunu sektör geçişiyle aynı migration'a yığma.

### Legacy mapping

`DOCTOR -> HEALTHCARE:DOCTOR`, `NURSE -> HEALTHCARE:NURSE`, `MIDWIFE -> HEALTHCARE:MIDWIFE`, `TECHNICIAN -> HEALTHCARE:TECHNICIAN`, `OTHER -> HEALTHCARE:OTHER`.

Mevcut veriler için mapping explicit, idempotent ve tenant scoped olmalı. Yeni sektörler `OTHER` enum'una zorlanmamalı. `Employee.profession` DB alanı hemen silinmeyecek veya zorunluluğu kaldırılmadan önce bütün okuma/yazma yolları migrate edilecek.

## Mimari sözleşmeler

- API V1 mevcut route/DTO ve snapshot'ları bozulmadan kalmalı; yeni genişletilmiş route/DTO yalnız additive olmalı veya V2 public API açılmalı.
- Solver V3 geliştirmesi V2'yi overwrite etmemeli. Worker contract version'a göre dispatch etmeli; published snapshot ve checksum yeniden hesaplanmamalı.
- Template'ler **kurumun seçtiği başlangıç kurallarıdır**, mevzuat uygunluğu garantisi değildir; hard rule/soft rule ayrımı net.
- Bir kuruma sektör atamak başka tenant'ın staff, schedule veya billing haklarına erişim sağlamaz.
- Sektör değişimi otomatik ve sessiz olmamalı. Mevcut yayınlar immutable; açıkça onaylı migration, preview ve yeni revision/kurallar gerekir.
- Audit/outbox, optimistic locking, idempotency, restored published pointers, ADR-009 UNVERIFIED_EXTERNAL aynen korunur.
- Sektör modülü ayrımı UI gizleme ile değil, backend validation + entitlement + tenant scoped template seçimleriyle zorlanır.

## UX

İlk giriş:
1. Kurum adını gir.
2. Sektör seç: Sağlık / Güvenlik / Kamu / Üretim / Diğer.
3. Birim oluştur.
4. Sektöre özgü meslek/görev kataloğu ve vardiya şablonu öner.
5. Personel, izin ve vardiya bilgilerini gir.
6. Kuralları özelleştir ve çizelge oluştur.

Onboarding `hospitalName` yerine `organizationName` kullanır; sağlık template seçilmişse kullanıcıya 'Hastane adı' etiketi gösterilebilir. Mevcut API tüketicileri için `hospitalName` geçici legacy alias olabilir. Takvimden izin girişi, yayınlama, export ve revision UX ortaktır.

## Sıralı geçiş kapıları

- G0: ADR ve her modülün sağlık bağımlılık envanteri onaylanır.
- G1: Yeni katalog/tenant profile additive migration, eski veriler için deterministic mapping ve karşılaştırma testleri.
- G2: API adapter ve UI onboarding; V1 backwards compatibility testleri.
- G3: Kural profili ve sektör template registry; sağlık template parity testleri.
- G4: Solver V3 schema/worker adapter ve V2 replay testleri.
- G5: Diğer iki farklı sektörün sentetik pilotu (SECURITY ve MANUFACTURING) + HEALTHCARE regresyon.
- G6: Billing/entitlement ve governance iyileştirmeleri; genel ürün landing/onboarding.
- G7: F3/F4 smoke/integration/Playwright, backup/restore, migration ve pilot acceptance.

## Kabul kriterleri

- Sağlık için mevcut tüm davranışlar parity ile çalışıyor.
- En az 2 sağlık dışı sektör, sabit `Profession` alanlarına ihtiyaç olmadan plan oluşturabiliyor.
- Genel solver input ve rule snapshots, sector label yerine generic codes taşıyor.
- Tenant isolation, quota ve veri bütünlüğü testleri başarılı.
- Yayınlanmış revizyonlar/legacy V2 snapshot'ları değişmeden doğrulanabiliyor.
- Yeni sektör kuralları schema migration gerektirmeden tanımlanabiliyor.
- Migration testleri yalnız izole, sentetik PostgreSQL'de çalışıyor.

## Alternatifler

1. **Tüm sağlık tablolarını topluca rename et:** Reddedildi; migration, CI ve yayınlanmış snapshot hash riskleri yüksek.
2. **Her sektör için ayrı uygulama ve solver:** Reddedildi; ortak planlama, billing ve audit tekrarları ve bakım maliyeti artar.
3. **Ortak çekirdek + sektör adapter/template:** **Seçildi**; aşamalı geçiş ve bağımsız politika sürdürülebilir.

**Uygulama durumu:** Bu ADR tasarımdır. DB migration ve iş akışı değişimi yapılmadı; code/build/e2e çalıştırılmadı.
