# F3-12 — Faz 3 E2E ve teslim tasarımı

## Amaç

F3 çizelge akışının API, PostgreSQL, Redis/BullMQ, Python solver ve web arayüzü boyunca kanıtını toplamak. Üretim davranışı değişmeden, yalnız sentetik verilerle, yayınlanmış revizyonların değişmezliği ve workspace sınırları doğrulanacak.

## Mevcut durum

- `apps/api/test/solver-e2e.integration.test.cjs` PostgreSQL, transactional outbox, Redis/BullMQ ve gerçek Python worker ile 20/50 personel senaryolarını çalıştırıyor; fakat manual edit, publish, fork ve dosya indirmeyi aynı gerçek akışta birleştirmiyor.
- `schedule-revision.integration.test.cjs` concurrency, stale publish, audit rollback ve revision fork'u API/DB üzerinde doğruluyor; gerçek worker üretiminden başlamıyor.
- `schedule-export.integration.test.cjs` PDF/XLSX formatını, tenant RBAC'i, geçici personel uyarılarını, hash audit'ini ve revision pinning'i doğruluyor; ayrı bir iş akışında çalışıyor.
- Playwright `test/e2e` gerçek Next.js panelini açıyor, fakat API mock server kullanıyor. Web arayüzünün stale edit reddini ayrıca göstermesi gerekiyor.
- `quality.yml` migration deploy/drift, build/typecheck, unit, Playwright ve tüm NestJS entegrasyonlarını zaten çalıştırıyor.
- İlk temiz migration denemesi `20261029190000_schedule_revision_logical_shift_id` aşamasında, `ShiftInstance.revisionId` henüz eklenmeden bileşik indeks oluşturduğu için başarısız oldu. Bu mevcut sıralama hatası E2E'den önce onarılmalı.

## Yaklaşımlar

1. **Mevcut canlı solver E2E testini genişletmek (seçilen):** Aynı gerçek servis zinciri ve test yardımcıları ile küçük, sentetik bir çizelge üzerinden generate → edit → yeniden doğrulama/READY → publish → yeni revizyon → PDF/XLSX akışı çalıştırılır. Concurrency ve tenant/export kontrolleri aynı kayıtlarda sınanır. Yeni altyapı kopyalanmaz.
2. **F3 için ayrı bir NestJS/Redis/solver harness'i kurmak:** Test izolasyonu artar; ancak worker, outbox, veritabanı ve temizleme kodu çoğalır, CI'daki gerçek solver testinin kapsamı yine tekrar edilir.
3. **Tüm akışı Playwright ile kurmak:** Mevcut web paneli generation, yayın ve revizyon oluşturma akışlarının tamamını sunmuyor ve Playwright backend'i mock'luyor. UI üzerinden olmayan işlemleri tarayıcı testine suni şekilde eklemek gerçek kullanıcı akışını temsil etmez.

Seçim: (1) ile gerçek backend akışını kapsamak; Playwright'ta mevcut UI davranışını, özellikle 409 stale edit sonrası önizlemenin geri alınmasını doğrulamak. Böylece API/DB/worker kanıtı gerçek kalırken UI testi var olmayan ekranlar uydurmaz.

## Kapsam ve invariants

- Üç sentetik, yetkinlikli personel ve gece vardiyası içeren kısa bir çizelge gerçek worker'dan geçirilir.
- Solver tamamlandıktan sonra aynı revision'da yetkili manuel değişiklik yapılır; aynı `expectedVersion` ile iki eşzamanlı editten yalnız biri başarılı olur.
- Manuel editin ardından hard-rule validation ile READY ve idempotency UUID kullanarak publish yapılır. Eski version ile publish 409 alır.
- Yeni draft, yayımlanmış revision'dan kopyalanır; eski revision/status/version/assignment'lar değişmeden kalır.
- Takvim aralığında, nöbetle çakışmayan sentetik bir geçici personel kaydı PDF/XLSX notlarında görünür ve UNVERIFIED uyarısı taşır. Başka workspace personel/verisi dosyaya girmez.
- Anonim, VIEWER ve başka workspace kullanıcısı published PDF/XLSX indirme girişimlerinde sırasıyla 401, 403 ve 404 alır.
- PDF imzası/içeriği; XLSX'in açılabilirliği, dört sayfası, assignment ve geçici personel satırları ile export audit hash'i kontrol edilir.
- Testler mevcut migration'ları yeni, geçici bir PostgreSQL veritabanına uygular; paylaşılan/developer veritabanına reset veya destructive migration çalıştırılmaz.
- Temiz kurulumda migration bağımlılığı onarılır: erken migration yalnızca `logicalShiftId` ekler; `(revisionId, logicalShiftId)` indeksi, F2-04 `revisionId` kolonunu ekleyip doldurduktan sonra ayrı additive migration ile oluşturulur.
- Playwright stale mutation 409 yanıtının iyimser önizlemeyi kaldırdığını ve kullanıcıya güvenli hata gösterdiğini kanıtlar.

## Kapsam dışı

- Scheduling domain/API runtime davranışının değiştirilmesi (test açık bir ürün hatası bulursa ayrı TDD düzeltmesi gerekir).
- Üretim verisi, gerçek kullanıcı hesabı, kurum bağlantısı veya çapraz tenant geçici personel doğrulaması.
- Mevzuat uygunluğu, PDF'yi hastane onayı sayma, gerçek e-posta dağıtımı, başka bir migration değişikliği.
- GitHub Actions'ın uzaktan tetiklenmesi/branch protection durumu hakkında kanıt üretme; yalnız yerel CI komutları doğrulanabilir.

## Tasarım kararları

- Gerçek solver entegrasyonu `solver-e2e.integration.test.cjs` içine eklenir; CI `npm run test:integration --workspace @nobet/api` altında bunu zaten çalıştırır.
- UI conflict testi mevcut `mock-api.ts` içinde belirli sentetik workspace fixture'ına özel 409 üretir; production kodu değişmez.
- Kabul raporu `docs/delivery/F3-12-ACCEPTANCE.md` içinde komut, sayı, migration ve CI kanıtı sınırlarıyla güncellenir.

## Açık uygulama kararları

- Fixture başlangıç tarihi dinamik ve yakın gelecek olur; gece vardiyası UTC zamanları çalışma alanı timezone'unda gece yarısını geçecek şekilde seçilir.
- Integration test kendi kayıtlarını önceki F2-11 fixture temizliği ile aynı tenant-izole cleanup yolundan kaldırır.
- `20261029190000` migration'ı daha önce uygulanmış veritabanları için checksum/başarı kanıtı ayrıca denetlenmeden uygulama yapılmamalı; bu çalışma gerçek/dev veritabanına migrate çalıştırmaz.
