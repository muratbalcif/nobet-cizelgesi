# F4-09 — Veri talebi ve güvenlik ihlali runbook'u (TASLAK)

## A. İlgili kişi talebi / DSAR

1. Talebi yalnız belirlenmiş güvenli iletişim kanalı üzerinden kaydet; raw sağlık/izin belgesini ticket/log içine yapıştırma.
2. Başvuru sahibini yetkili yöntemle doğrula; kullanıcıdan parola veya oturum tokenı isteme.
3. Başvurunun ilgili tenant ile ilişkisini doğrula. Başka workspace veri görüntüleme veya export yetkisi verme.
4. Veri sorumlusu rolündeki kurumun görevlisini ve hukuki birimini bilgilendir; veri işleyen, tek başına hukuki silme kararı vermez.
5. Veri kategorilerini, aktif/silinen/arsivlenmiş/published revision, audit/outbox, snapshot ve yedek nüshalarını ayrı envanterle.
6. Talebi 6698 m.11 kapsamındaki haklara göre değerlendir: bilgi/erişim, düzeltme, şartları oluşmuşsa silme veya yok etme, m.7 ve 11 kapsamında bildirim, münhasıran otomatik analiz sonucuna itiraz ve hukuka aykırı işlem nedeniyle zararın giderilmesi. “Veri taşınabilirliği”ni KVKK m.11 hakkı diye vaat etme; kopya/aktarılabilir format talebini hukuk ve sözleşme kapsamında ayrı değerlendir.
7. Silmenin yayınlanmış çizelgeyi, audit bütünlüğünü veya yasal saklama yükümlülüğünü bozacağı yerde doğrudan hard delete YAPMA. Kurum/hukuk kararıyla erişim kısıtlama, uygun anonimleştirme veya saklama istisnası değerlendir.
8. İfa edilip edilemeyeceği, hukuki gerekçe, sorumlu/onaylayan, zaman çizelgesi ve sonuç kaydını personel verisi ifşa etmeden sakla.
9. Veri sorumlusu başvuruyu niteliğine göre en kısa sürede, en geç **30 gün içinde** ücretsiz sonuçlandırır. Hukuk/kurum sorumlusu son tarihi ve gerekçeli kabul/ret yanıtını takip eder. Ürün henüz DSR vaka kuyruğu veya otomatik son tarih takibi sunmaz; geçici süreç kurumun güvenli kayıt sistemiyle işletilmelidir. Kaynak: https://www.kvkk.gov.tr/Icerik/2046/Ilgili-Kisiler-Tarafindan-Yapilan-Basvurularin-Cevaplanmasi-Yukumlulugu

## B. İhlal müdahalesi — saat başlangıcı: fiilen öğrenme

**Hızlı bildirim:** Güvenlik ekibi ve olay sorumlusu; hizmet sağlayıcı, etkilenmiş kurumun veri sorumlusunu gecikmeksizin haberdar etmelidir.

**0–2 saat operasyon hedefi (hukuki süre değildir):**
- Olay kaydı oluştur: ilk öğrenme zamanı (UTC + lokal), bildirimi alan, etkilenen tenant/servis, olay tipi, severity ve correlationId.
- Token/secret ifşası varsa erişimi kes, anahtar rotasyon planı başlat, kanıtı gizlilik içinde koru.
- Olası kötü amaçlı erişimi kapat; veritabanı ve disk imajlarını kontrollü koru.

**2–24 saat operasyon hedefi (hukuki süre değildir):**
- Hangi kişisel verilerin gerçekten etkilenmiş olabileceğini, kopya/export/backup yolunu, kapsam ve erişim geçmişini analiz et.
- Kök neden, zararı azaltıcı önlemler, etkilenen tenant ve ilgili kişileri belirle.
- Kurum hukuk/uyum ekibiyle Kurul ve ilgili kişiye bildirim gerekliliğini karara bağla.

**Resmî süre:** Veri sorumlusu, ilgili bildirim koşulları oluştuğunda ihlali öğrendiği tarihten itibaren gecikmeksizin **en geç 72 saat içinde** Kurula bildirimde bulunmalıdır. Etkilenen kişilere makul olan en kısa sürede bildirim değerlendirilir. Bu, işleyenin kurum veri sorumlusuna hızlı bildirim sorumluluğunun yerine geçmez. Kaynak: https://www.kvkk.gov.tr/Icerik/8595/kamuoyu-duyurusu

**24–72 saat kontrol kapısı:** Bildirim kararı, yasal form ve kanıt; bazı bilgiler henüz bilinmiyorsa aşamalı güncelleme. Süre kaçırılıyorsa gerekçe belgelendirilir. Her olay için otomatik 72 saat bekleme YOK.

**Kapanış:**
- Olayın etkisi, uygulanan tedbir, ispat kanıtları, iletişim ve aksiyon sahiplerini sakla.
- Test edilmiş düzeltme, yeniden yayına alma, lessons learned ve yetki/anahtar/retention iyileştirmesi.
- İhlal tutanaklarında tam personel listesi, izin nedeni veya solver snapshot payload yerine erişim kontrollü kanıt lokatörleri ve metaveri kullan.

## C. İlgili log alanları

**Operasyon logu allowlist'i:** timestamp, service, environment, correlationId, requestId, operationCode, statusCode, durationMs, fixed errorCode ve gerektiğinde jobId. F4-07 metrik/log standardı tenant/personel/actor kimliğini operasyon loguna koymaz.

**Kısıtlı iş erişim denetim kaydı:** İş gereği bir kaydın okunması, değiştirilmesi veya export edilmesi için tenantId, actorId, resource type/opaque ID, action, izin sonucu, zaman ve request/correlation ID gerekebilir. Bunlar ayrı erişim yetkisi ve kurumca belirlenmiş saklama süresi olan audit alanında tutulur; log/metric/uygulama hata izleme sistemlerine kopyalanmaz. Audit kaydına payload, kişi adı, izin nedeni, token veya dosya içeriği yazılmaz. Pseudonymous kimlikler de kişisel veri sayılabileceğinden süre ve erişim kontrolü gerekir.

**Asla ham olarak yazma:** Authorization/Cookie/Set-Cookie, parolalar, tokenlar, istek/yanıt body, fullName, e-posta, telefon, TC no, izin/mazeret açıklaması, dış personel displayName, kaynak birim serbest metni, solver snapshot, PDF/XLSX içeriği.

**Kontrol:** Reverse proxy, Next BFF, Nest exception logging, worker/stdout, Docker logs, APM, CI, error tracking, support sistemi ve dışa aktarılmış raporlar için redaction testi yapılmalı. Kod incelemesi tek başına kanıt değildir.
