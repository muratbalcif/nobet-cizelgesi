# Sektör bağımsız onboarding — meslek, çoklu birim ve saat bazlı kurallar

**Durum:** Feature branch üzerinde kod eklendi; henüz test PASS / production onayı yok.

## İstek ve uygulama

1. **Belediye gibi sağlık dışı kuruluşlar:** `HEALTHCARE` dışında yeni kurum oluşturulduğunda `JobCategory` varsayılan kayıtları oluşturulmaz; doktor/hemşire/ebe yalnız sağlık dalının legacy uyumluluğunda başlangıç kategorileridir. Kurum dashboard'unda OWNER ve SCHEDULER kendi meslek/görev kategorilerini kod ve isimle oluşturabilir. Personel listesi araması için sabit sağlık meslek filtresi yerine aynı kuruma ait kategori listesi gelir. Personel düzenleme formu da `jobCategoryId` kullanır. Sektörler arası kategori taşınmaz.
2. **İkinci ve sonraki birimler:** Mevcut `Department` modeli kullanılır; yeni migration gerekmez. `GET /v1/workspaces/:workspaceId/departments` workspace okuma izniyle; `POST .../departments` yalnız `workspace:manage` (OWNER) ile. İsim doğrulama, aynı tenant içinde duplicate kontrolü ve audit/outbox aynı transaction'dadır. Dashboard'da birim listesi ve yeni birim ekleme formu bulunur. Personel formunda bağlı birim seçimi `departmentId` ile tenant-scoped FK doğrulamasına gider.
3. **Dakika yerine saat:** Sağlık tarafının kural ekranı zaten saat biçimindedir; genel sektör kural şablonu ekranındaki minimum dinlenme ve kayan 7 gün çalışma değerleri de saat olarak düzenlenir. API ve Solver ile geriye uyumluluk için süreler arka planda dakika tam sayısı olarak saklanmaya devam eder. Kural sürümleri ve checksum'a toplu migration yapılmadı.

## Güvenlik ve test kapsamı

- `apps/api/test/workspace.integration.test.cjs`: sağlık dışı tenant'ın başlangıçta 0 meslek kategorisi olması, varsayılan birim, ikinci birim oluşturma, yinelenen ad 409, farklı tenant erişimi 403.
- `apps/web/test/e2e/auth-workspace.spec.ts`: belediye oluşturma, sağlık mesleği görmeme, özel meslek ve ikinci birim ekleme, personel formunda kategori/birim.
- `apps/web/test/e2e/mock-api.ts`: belediyede sahte hemşire/personel/calendar verisi olmaması, tenant-scoped birim listesi.
- `apps/web/src/server/request-security.test.ts`: departmanlar için yalnız geçerli UUID ve GET/POST BFF allowlist.
- Kurum türü, rol, kategori ve departmentId kullanıcı girdisinden körü körüne kabul edilmez; backend JWT/session + workspace membership üzerinden RBAC denetler.
- Yeni birim oluşturma OWNER yetkisine, kategori oluşturma staff:manage yetkisine tabidir.

## Henüz doğrulanmayanlar

Bu çalışmada GitHub'a dosyalar aktarıldı ama Prisma/API TypeScript, web build, PostgreSQL entegrasyon ve Playwright E2E testleri yürütülemedi. GitHub Actions geçmişinde failed run'lar var; özel bu commit zinciri için başarılı kanıt yok. **Production NO-GO**.

Yerelde:
```bash
git checkout feat/healthcare-mvp-foundation
git pull --ff-only
npm ci
npm run typecheck --workspace @nobet/api
npm run typecheck --workspace @nobet/web
npm run build --workspace @nobet/api
npm run build --workspace @nobet/web
```

Entegrasyon testleri yalnız sentetik izole test PostgreSQL üzerinde çalıştırılmalı. Dev/prod DB üzerinde reset/drop/truncate yok.
