# F3-12 Faz 3 E2E ve Teslim Raporu

**Tarih:** 2026-10-29  
**Dal:** `feat/healthcare-mvp-foundation`  
**Teslim commit'i:** `c7ed1cd fix`  
**Fixture politikası:** Tüm test personeli sentetiktir. Testler yalnızca geçici `nobet-f312-postgres` ve `nobet-f312-redis` servislerini kullandı; geliştirici veritabanı `55434` portuna bağlanılmadı.

## Doğrulanan akış

NestJS, PostgreSQL, Redis/BullMQ ve yerel Python/OR-Tools worker ile şu akış gerçek servisler üzerinde çalıştırıldı:

`Generate → READY → Manual Edit → READY validation → Publish → New Revision → PDF/XLSX Export`

- Solver gerçek gece vardiyası için atama üretti; NestJS bağımsız hard-rule doğrulaması sonucu onayladı.
- Aynı `expectedVersion` ile eşzamanlı iki editten biri başarılı, diğeri `409` oldu.
- Stale publish isteği `409` döndü; geçerli sürüm yayımlandı.
- Yayından yeni taslak açıldı; önceki revision, atama satırları ve yayımlanmış pointer değişmedi.
- Kimliksiz export `401`, viewer export `403`, başka tenant üzerinden export `404` döndü.
- PDF Poppler `pdftotext` ile metin olarak incelendi: `UNVERIFIED_EXTERNAL`, geçici personel notu ve gece vardiyasının `+1 gün` bilgisi çıktı.
- XLSX dört beklenen sayfa ile açıldı; atama toplamı, gece vardiyası bitiş günü, personel ve geçici personel durumu doğrulandı. Yabancı tenant personeli dosyada bulunmadı.
- PDF ve XLSX audit kayıtlarındaki SHA-256 dosya baytlarıyla eşleşti.

## Test ve kalite sonuçları

| Kontrol | Sonuç |
|---|---|
| `npm run check` | Geçti: boundary scan, API typecheck/build/unit, web typecheck/build/unit, Playwright |
| Playwright | 33/33 geçti; stale edit 409 sonrası önizlemenin geri alınması dahil |
| NestJS API integration | 42/42 geçti; PostgreSQL + Redis + Python solver dahil |
| Python solver/contract/property | 41/41 geçti |
| Prisma migrate deploy | 22 migration temiz, geçici PostgreSQL veritabanına uygulandı |
| Prisma migrate status | `Database schema is up to date!` |
| Prisma migrate diff | `No difference detected.` |
| `npm audit signatures` | Geçti; 599 paket imzası ve 68 provenance attestation doğrulandı |
| `npm audit --audit-level=critical` | Geçti. npm raporu 21 bağımlılık bulgusu gösteriyor: 7 high, 9 moderate, 5 low; workflow yalnız critical seviyesinde başarısız ediyor |
| `prisma validate` | Şema geçerli; mevcut `currentPublishedRevision` `SetNull` / required relation için Prisma uyarısı verdi |
| Node | Node 22.23.4 |
| GitHub Actions uzak sonucu | Doğrulanamadı: bu ortamda `gh` kimliğiyle oturum açılmamış ve yeni bir push yapılmadı |

F2-11 performans entegrasyonu altı sentetik 20/50 personel ölçek koşusunu tamamladı. Son temiz Node 22 koşusunda p95 toplam süre 61.97 saniye, p95 queue gecikmesi 31.00 saniye, solver p95 çalışma süresi 30.93 saniye ve ölçülen tepe RSS 193.56 MiB oldu. Eşzamanlı koşular kuyruk gecikmesini yükseltti.

## Kod değişiklikleri

- Gerçek worker yaşam döngüsü ve PDF/XLSX güvenlik/içerik kontrolleri `apps/api/test/solver-e2e.integration.test.cjs` içine eklendi.
- V2 solver contract sonuçlarının takvim/atama projeksiyonunda reddedilmesi düzeltildi; V1 ve V2 kabul edilir, hash/tenant/revision ve bağımsız doğrulama eşleşmeleri zorunlu kalır.
- Elle düzenlenmiş bir revision yayınlanırken eski solver projeksiyonu kullanılmıyor; tamamlanmış işin bağımsız attestation'ı doğrulanıyor ve güncel veriye karşı publish hard-rule validator çalışıyor.
- Export audit payload'ı `fileBytes` ve `publishedOnly` türlerini koruyor. Published export proxy yanıtlarına `nosniff`, `no-referrer` ve cache kapatma başlıkları eklendi.
- Published export policy uygulama katmanına taşındı; domain katmanından NestJS ve application bağımlılıkları kaldırıldı.
- Erken `revisionId` indeks referansı temiz kurulumda başarısız olduğundan, indeks oluşturması F2-04'ten sonraki eklemeli migration'a taşındı.
- Mevcut integration fixture'ları yayımlama kurallarına göre güncellendi: idempotency key, shift need, ruleset ve audit metadata filtreleri.
- GitHub Actions'a PDF metin doğrulaması için `poppler-utils` kurulum adımı eklendi.
- Tekrar XLSX export testi, arşiv baytlarının exportlar arasında birebir aynı olmasını varsaymıyor; her yanıtın hash ve boyutunu kendi audit kaydıyla eşleştiriyor.

## Migration ve veri güvenliği

Taze kurulum, yalnızca ayrılmış Docker veritabanında doğrulandı. Uygulama tablosu satırlarını silen veya dönüştüren bir migration eklenmedi. Yeni `20261030110001_shift_logical_revision_unique` migration'ı mevcut `ShiftInstance` satırları üzerine revision kapsamlı unique index koyar.

**Kalan migration riski:** Önceki `20261029190000_schedule_revision_logical_shift_id` dosyasından erken index yaratımı çıkarıldığı için migration checksum'u değişti. Eski dosya migration geçmişinde uygulanmış görünen herhangi bir veritabanı checksum farkı bildirebilir. Bu ortamlara deploy, migration geçmişi uzlaştırılana kadar blokludur. Mevcut geliştirici/üretim veritabanlarına migrate edilmedi; yalnızca yeni/izole veritabanı doğrulandı. Temiz CI kurulumu başarılıdır.

## Değişen dosyalar

- `.github/workflows/quality.yml`
- `apps/api/prisma/migrations/20261029190000_schedule_revision_logical_shift_id/migration.sql`
- `apps/api/prisma/migrations/20261030110001_shift_logical_revision_unique/migration.sql`
- `apps/api/src/modules/audit/application/audit-outbox.port.ts`
- `apps/api/src/modules/scheduling/application/published-export-policy.ts` (domain'den taşındı)
- `apps/api/src/modules/scheduling/application/published-roster.service.ts`
- `apps/api/src/modules/scheduling/application/schedule-export.service.ts`
- `apps/api/src/modules/scheduling/application/schedule-xlsx-export.service.ts`
- `apps/api/src/modules/scheduling/domain/schedule-calendar.ts`
- `apps/api/src/modules/scheduling/infrastructure/prisma-schedule-revision-persistence.ts`
- `apps/api/test/audit-outbox-writer.test.cjs`
- `apps/api/test/published-export-domain.test.cjs`
- `apps/api/test/schedule-calendar-domain.test.cjs`
- `apps/api/test/solver-e2e.integration.test.cjs`
- `apps/api/test/schedule-calendar.integration.test.cjs`
- `apps/api/test/schedule-export.integration.test.cjs`
- `apps/api/test/solver-input-snapshot.integration.test.cjs`
- `apps/web/src/server/safe-response.ts`
- `apps/web/test/e2e/mock-api.ts`
- `apps/web/test/e2e/schedule-calendar.spec.ts`
- `docs/delivery/F3-12-ACCEPTANCE.md`
- `docs/superpowers/plans/2026-10-29-f3-12-phase-3-e2e-acceptance.md`
- `docs/superpowers/specs/2026-10-29-f3-12-phase-3-e2e-acceptance-design.md`

## Açık kalanlar

1. Uzak GitHub Actions sonucu kimlik bilgisi olmadığından görülemedi; bu rapor yerel CI eşdeğerindeki test kanıtına dayanır.
2. Eski migration'ı uygulanmış kaydeden ortamlar, migration checksum/ geçmişi uzlaştırılana kadar deploy edilemez; bu senaryo burada doğrulanmadı.
3. `npm audit` yedi high ve dokuz moderate bağımlılık bulgusu gösterdi. Kritik seviyede bulgu olmadığından mevcut CI eşiği geçiyor; bu rapor bağımlılık güncellemesini kapsamıyor.
4. Prisma mevcut `Schedule.currentPublishedRevision` relation'ı için required field + `SetNull` uyarısı veriyor; schema validate yine başarılı.
5. Uygulama içi yayın, hastanenin resmî idari onayı değildir; export bunu belirtmeye devam eder.

Temel uygulama, migration ve yeni testler `c7ed1cd` commit'indedir. Son integration fixture güncellemeleri, plan işaretleri ve bu teslim raporu yerel çalışma ağacında kaldı; commit edilmedi.
