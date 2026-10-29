# F1-08 — Vardiya türleri ve ihtiyaç planı

## Niyet

Birim yöneticisinin gündüz/gece vardiya türlerini ve vardiya başına meslek/yetkinlik/personel ihtiyacını tanımlayıp bu kuralları takvim günlerine göre görebilmesi. Bu veriler ileride schedule revision ve solver girdisinin kaynağıdır; F1-08 solver çalıştırmaz ve yayınlanmış çizelge oluşturmaz.

## Yaklaşımlar

1. Her tarih ve vardiya için tek seferlik ihtiyaç satırı: en açık kayıt modeli, ancak her dönem için kuralı tekrar girmeyi gerektirir.
2. **Vardiya kataloğu + tenant kapsamlı tekrar kuralları + birimin tuttuğu tatil takvimi (seçilen):** tekrar eden ihtiyacı bir kez tanımlar, belirli tarih aralığında günlük ihtiyaçları hesaplar ve mevcut `ShiftType`/`ShiftInstance` diline uyar. Tatil kaynağı belirtilmediği için resmi tatili varsaymaz; workspace yöneticisi tarihleri yönetir.
3. ADR-003'teki immutable schedule revision ve yayınlama akışını şimdi kurmak: doğru uzun vadeli aggregate olabilir, ancak API/model henüz yok ve F1-08'in kataloğundan daha geniştir.

## Kapsam ve kurallar

- Var olan `ShiftType.startMinute` ve `durationMinutes` korunur; vardiya dönemi `DAY`/`NIGHT`, etkinlik bilgisi eklenir. Süre 60–1440 dakika olabilir; yaygın 8/12/24 saat bu aralıkta temsil edilir. Mevcut katalog satırlarında yeni dönem alanı nullable kalır; eski veriyi sessizce gündüz saymayız.
- `ShiftNeedRule`, `WEEKDAY`, `WEEKEND` veya `HOLIDAY` kapsamı için vardiya türü, gerekli `Profession`, isteğe bağlı yetkinlik kodu, kişi sayısı ve isteğe bağlı haftanın günü saklar. Belirli gün kuralı aynı kapsamın genel kuralını geçersiz kılar. Tanımlı tatilde tatil kuralları kullanılır; tatil kuralı yoksa normal hafta içi/sonu kuralları devreye girer.
- `WorkspaceHoliday`, her workspace'te tarih + görünen ad tutar. Aynı tarih aynı workspace'te bir kez bulunabilir. Workspace'ler arasında tatil/kurum eşleştirmesi veya veri paylaşımı yoktur.
- Kurallar DB'de pasifleştirilerek korunur. Shift type veya kural silme yerine soft deactivate kullanılır. Bütün yazımlar workspace `schedule:edit` yetkisi, üyelik guard'ı ve aynı transaction'daki audit/outbox ile çalışır. Okuma `schedule:read` ister.
- `GET /workspaces/:id/shift-plan/daily-needs?from=YYYY-MM-DD&to=YYYY-MM-DD` en çok 93 günlük tarih aralığını, workspace saat dilimini ve günlük vardiya ihtiyaç satırlarını döndürür. Satırlar yerel tarih + başlangıç dakikası + süreyi içerir; F1-09 schedule revision oluştururken bunları UTC `ShiftInstance` değerlerine dönüştürecektir.
- CSV, özel resmi tatil servisi, vardiya ataması, gerçek solver/iş kuyruğu, yayın/revizyon ve mevzuat garantisi kapsam dışıdır.

## Güvenlik, veri ve doğrulama

- Prisma migration yalnızca additive olmalı; mevcut vardiya türü/instance kayıtlarını değiştirmemeli veya silmemeli.
- Her rule ve holiday `organizationId` taşır; rule -> `ShiftType` ilişkisi `(shiftTypeId, organizationId)` composite FK kullanır. API tüm sorgu ve güncellemeleri tenant filtresiyle yapar.
- `startMinute` 0–1439, `durationMinutes` 60–1440, `requiredCount` 1–99, weekday kapsamla tutarlı, yetkinlik kodu tanımlı biçimde doğrulanır. Tarihler gerçek `YYYY-MM-DD` günleri olmalıdır.
- Unit testler gün sınıflama/önceliği, weekday override, tarih ve sayısal sınırları; PostgreSQL testleri CRUD, audit rollback ve tenant izolasyonunu; Playwright testleri Türkçe yönetim ekranı, günlük görünüm ve salt-okunur rolü doğrular.

## Arayüz

`/app/vardiyalar` sekmeli, responsive panel: vardiya türleri, ihtiyaç kuralları, workspace tatilleri ve tarih aralığı için günlük ihtiyaç görünümü. Üretim ekranı yalnız API verisi kullanır; boş, yükleniyor, hata ve yetkisiz görünümü net olmalıdır.
