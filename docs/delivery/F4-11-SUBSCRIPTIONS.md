# F4-11 — SaaS abonelikleri ve kota altyapısı

**Durum (2026-10-30): KISMİ UYGULAMA / RELEASE NO-GO.** Kod GitHub dalına aktarıldı; bu oturumda derleme, migration, PostgreSQL entegrasyon, Playwright veya uzak CI testi **çalıştırılmadı**. Tamamlandı/ücret almaya hazır olarak yorumlanmamalı.

## Mimari ve kaynak

- Her `Organization` mevcut uygulamada bir workspace/tenant'tır. `WorkspaceSubscription` tenant başına tek kayıt, `BillingUsageCounter` uzun vadeli sayaç ve `BillingWebhookReceipt` sağlayıcı+eventId tekillik kaydı olarak eklendi.
- Yeni workspace kaydında aynı transaction içinde **14 günlük TRIAL** açılır. Eski workspace'lerde otomatik abonelik yaratılmaz; sözleşmeleri değiştirilmeden `LEGACY` (grandfathered, limitsiz) okunur. Bu bilerek seçilmiş geçiş stratejisidir.
- Paketler kodla yapılandırılabilir (`subscription-policy.ts`). Mevcut deneme politikası tam özellikli trial'dır. Entitlements, kurum içi yasal çalışma kuralları değildir.
- `BillingEntitlementsService`: bağımsız, tenant scoped paket/kullanım raporu ve süre dolunca salt-okunur erişim. `GET /v1/workspaces/:workspaceId/billing` sadece OWNER (`workspace:manage`), auth zorunlu, BFF sadece GET allowlist. Ön yüz dashboard'a yalnız OWNER için gösterilir.
- `AccessGuard` önce mevcut RBAC/tenant doğrulamasını yapar; sonra abonelik statüsü kontrol edilir. Deneme süresi dolmuş veya iptal edilmiş kurum yeni personel/çizelge/kural/izin gibi yazma işlemi yapamaz. Mevcut geçmişi ve yayımlanmış revizyonu okuyabilir. Dosya exportu ayrıca feature izni gerektirir.
- Aktif personel limiti, reaktivasyon ve CSV import edilen READY satırları için `PrismaWorkforcePersistence` transaction'ında; generation limitiyse idempotency tekrar kontrolünün ardından `PrismaSolverSnapshotStore` transaction'ında doğrulanır. Aynı tenant PostgreSQL advisory xact lock kullanılır. `ReadCommitted` snapshot, lock beklemesinden sonra güncel sayımı yapar. Quota failure durumunda yeni employee/job oluşmaz.
- Workspace limiti **şimdilik authenticated OWNER user kimliğine** göre ölçülür; aynı kullanıcının sahip olduğu tüm kurumlar sayılır. Bu geçici MVP yaklaşımıdır: satın alıcı/kurum grubu kimliği farklı kullanıcılarla paylaşılacaksa ayrı `BillingAccount` ve membership/domain modeli gerekir. Mevcut tenant izolasyonundan ödeme hakkı miras alınmaz.
- Plan kesildiyse veya süre biterse hiçbir revision, assignment, audit, outbox, çalışan veya export geçmişi otomatik silinmez.

## Taslak paketler (fiyatlandırma değil)

| Hak | TRIAL (14 gün) | STANDARD | ENTERPRISE | LEGACY |
|---|---:|---:|---:|---:|
| Aktif personel / workspace | 20 | 100 | sınırsız | sınırsız |
| OWNER başına workspace | 2 | 5 | sınırsız | sınırsız |
| Aylık yeni generation | 20 | 200 | sınırsız | sınırsız |
| PDF / XLSX export | Var | Var | Var | Var |
| Gelişmiş yetkinlik kuralı | Var (deneme) | Var | Var | Var |
| Kullandıkça ödeme / checkout | **Yok** | **Yok** | **Yok** | **Yok** |

Kullanım raporu `activeEmployees`, `ownedWorkspaces`, `generationsThisMonth`, `periodKey` değerleri döndürür. Kota limitleri değişince tenant durumunu silmez. Kayan 30 gün değil **UTC takvim ayı** bazlı generation sayılır; kurum timezone takvimiyle farklılık kabul edilip onaylanmalıdır.

## Yaşam döngüsü ve ödeme sınırı

`subscription-lifecycle.ts` trial, active, renewal, schedule cancel, canceled, expired geçişlerini saf fonksiyonla ele alır. Plan/cycle güncellemeleri version ile optimistic lock ve provider event receipt tekilliğine sahip `BillingEventProcessor` üzerinden **yalnız doğrulanmış event** iç işleyicisine hazırlanmıştır. `BillingProviderPort.verifyWebhook(rawBody, headers)` sözleşme olarak eklendi. Bu süreçlerin hiçbirinde gerçek checkout sağlayıcısı, halka açık webhook endpoint'i veya canlı tahsilat etkin değildir; `billingEnabled:false` kullanıcıya da döndürülür.

İmzalı olay işleminin gerçek entegrasyonu öncesinde ödeme sağlayıcısı seçilmeli, ham body imzası gerçek adapter ile doğrulanmalı, event ordering, replay, retry/dead-letter, plan sözleşmeleri, fiyat/vat/fatura/iadeler, failover ve sağlayıcı `providerRef` bağlama akışı ayrı acceptance testlerine bağlanmalıdır. Admin plan mutasyon endpoint'i **yoktur**. Üretimde plan değişikliği mümkün olduğu iddia edilmemelidir.

İç event processor aynı transaction'da subscription update, receipt ve PII içermeyen audit/outbox yazmayı hedefler. Sağlayıcı olayları asla kullanıcı girdisine güvenilerek işlenmemelidir. Operatör düzeyinde yetkisiz plan tanımlama yolu oluşturulmamıştır.

## Veri ve güvenlik

- `WorkspaceSubscription.organizationId` UNIQUE; `BillingUsageCounter(organizationId,metric,periodKey)` UNIQUE; `BillingWebhookReceipt(provider,eventId)` UNIQUE; `WorkspaceSubscription(provider,providerRef)` UNIQUE.
- Prisma migration eklemeli: yeni üç tablo ve indeksler; mevcut personel/atama/revision verisi değiştirilmez. Workspace **gerçekten silindiğinde** subscription/counter metadata cascade silinir (mevcut geliştirme fixture temizliği uyumu); abonelik iptalinde workspace silinmez. Webhook receipt uygulama tanımlayıcısı olarak kalır.
- SQL migration geçmişi F4-01 onayı olmadan var olan sunucu veritabanına uygulanmamalı. F4-08 backup/restore testi ve izole migration preflight zorunlu.
- Hata kodları: `BILLING_SUBSCRIPTION_READ_ONLY`, `BILLING_EMPLOYEE_LIMIT_REACHED`, `BILLING_GENERATION_LIMIT_REACHED`, `BILLING_WORKSPACE_LIMIT_REACHED`, `BILLING_ACCOUNT_SUBSCRIPTION_READ_ONLY`, `BILLING_ADVANCED_RULES_NOT_INCLUDED`. İstemci bu kodları açık Türkçe mesajlara dönüştürmelidir.

## Test kanıtı / komutlar (henüz çalıştırılmadı)

Yalnız **izole disposable PostgreSQL 16** ve Redis kullan. Mevcut `nobet`, prod veya staging volume'u ile migration/test yürütme.

```bash
npm ci
npm run typecheck --workspace @nobet/api
npm run build --workspace @nobet/api
npm run typecheck --workspace @nobet/web
npm run build --workspace @nobet/web
npm run test:unit --workspace @nobet/api
npm run test:unit --workspace @nobet/web
# Disposable test DATABASE_URL ve Redis hazırken:
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
node --test apps/api/test/billing.integration.test.cjs
npm run test:e2e --workspace @nobet/web -- --grep 'subscription|billing|workspace owner'
npm run db:check-integrity
```

`billing-domain.test.cjs` ve `billing-quota-domain.test.cjs` domain/kota testleri, `billing.integration.test.cjs` iki tenant, OWNER auth, expired read-only, eşzamanlı personel oluşturma ve workspace sınırını sınar. `billing-summary.spec.ts` sadece **sentetik mock API** üstünde owner dashboard ve VIEWER denial senaryosunu kapsar; gerçek NestJS ödeme yetkisini tek başına doğrulamaz.

## Kabul durumu

| Kriter | Gerçekleşen |
|---|---|
| Veri modeli, plan policy, trial kuruluşu | Kod eklendi, migration uygulanmadı |
| Personel, toplu import ve generation DB transaction kotası | Kod eklendi, eşzamanlı test yazıldı ama çalıştırılmadı |
| Workspace üst sınırı | OWNER bazlı MVP uygulaması; kurumsal billing account açık |
| Export ve gelişmiş kural izni | RBAC sonrası backend policy check; test koşumu yok |
| Süre bitimi / iptal / yenileme modeli | Domain ve doğrulanmış event iç processor; ödeme adapterı yok |
| Sahte webhook/ödeme güvenlik sınırı | Public webhook veya checkout yok, canlı risk yüzeyi kapalı |
| Admin özet ekranı | OWNER dashboard UI ve BFF GET; Playwright yazıldı, çalıştırılmadı |
| Mevcut published revision / audit korunması | Silme yolu eklenmedi; gerçek DB testi henüz yapılmadı |
| Migration, build, CI, security testleri | **Doğrulanmadı** |

**F4-11 tamamlandı sayılmadan önce:** CI/build/migration testleri PASS, gerçek tenant izolasyonu ve kota race testi PASS; gerçek provider seçimi, webhook signature/replay/retry, plan yönetim operasyonu, kurum grubu faturalanması ve geçmiş saklama politikasının onaylanması gerekir.
