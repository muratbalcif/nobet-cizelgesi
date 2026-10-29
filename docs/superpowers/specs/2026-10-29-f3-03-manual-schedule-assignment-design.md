# F3-03 — Manuel nöbet atama ve değiştirme tasarımı

## Amaç

Birim yöneticisi, solver tarafından oluşturulan ya da mevcut taslak vardiyalardaki kendi workspace personeli atamalarını ekleyebilsin, kaldırabilsin veya değiştirebilsin. Her komut revizyon sürümünü karşılaştırır, işlem ve audit/outbox kaydını tek transaction’da yazar. Yayımlanmış çizelge değişmez; kullanıcı önce yeni bir taslak revizyon açar.

## Yaklaşım seçenekleri

1. **Komut tabanlı atama API’si (önerilen):** `ASSIGN`, `REMOVE`, `REPLACE` işlemleri ayrı ayrı doğrulanır, audit’te açıkça görünür ve aynı transaction’da tek assignment değişikliğine uygulanır. Mevcut ScheduleRevision/Assignment sınırları korunur.
2. **Revizyonun tüm atamalarını değiştiren bulk PUT:** Web istemcisi revizyonun tamamını gönderir. Tek transaction olsa da eksik/yanlış istemci snapshot’ı çok sayıda doğru atamayı silebilir ve audit’i belirsizleştirir; tercih edilmedi.
3. **Geçici dış personeli de atamaya bağlamak:** Assignment modelini, solver girdisini ve bağımsız yayın doğrulamasını genişletir. Kullanıcı bu görevi workspace’in kendi personeliyle sınırladı; bu kapsam dışıdır.

## Kabul edilen kapsam ve mimari

- Tenant üyeliği ve merkezi `schedule:edit` izni mevcut workspace guard’ından doğrulanır. Body’den tenant veya rol alınmaz.
- Tek komut endpoint’i: `PATCH /workspaces/:workspaceId/schedules/:scheduleId/revisions/:revisionId/assignments`.
- DTO: `expectedVersion`, `operation` (`ASSIGN | REMOVE | REPLACE`), `shiftId`, `employeeId` ve yalnız `REPLACE` için `replacementEmployeeId`. Bilinmeyen alanlar reddedilir.
- Draft revizyon değiştirilebilir. `READY` revizyonun ataması değiştirilirken geçerlilik iptal edilir ve yeni revizyon durumu `DRAFT` olur. `PUBLISHED` revizyon doğrudan düzenlenemez; mevcut fork API’si ile parent ilişkili bir yeni taslak oluşturulur ve bu taslakta düzenleme yapılır.
- `expectedVersion` transaction içindeki schedule advisory lock ve revision compare-and-swap ile kontrol edilir. Eski veya eşzamanlı istek `409 SCHEDULE_REVISION_VERSION_CONFLICT` döner; kayıp yazma olmaz.
- Atama sorgusu ve güncellemesi `organizationId`, `scheduleId`, `revisionId` ve `shiftId` ile tenant içinde sınırlandırılır. Personel aynı workspace’e ait ve aktif olmalıdır.
- Tek vardiyada çift atama/tekrar, gereksinim sayısını aşma, etkin olmayan veya yabancı personel, gerekli yetkinlik, onaylı izin, draft içi çakışma ve aynı tenant’taki başka schedule’ların mevcut yayımlanmış nöbetleriyle çakışma reddedilir. Kaynak yayımlanmış revizyondan çatallanan aynı schedule’ın aynı plan dönemi, yayımlama öncesi karşılaştırmada kendi kaynak revizyonuyla çakışma sayılmaz. Yayımlama anındaki bağımsız validator son güvenlik kapısıdır.
- `UNVERIFIED_EXTERNAL` üreten doğrulanmış solver sonucu bulunan revision fork veya manuel atama için kilitlenir; arayüz uyarıyı gösterir ve kullanıcıya bu geçici görevlendirmelerin ayrı akışta ele alınacağını söyler. Kaynak birimin personeli kopyalanmaz ve uyarı sessizce kaybolmaz.
- Calendar projection doğrulanmış solver sonucunu Assignment satırlarından önce gösterebilir. Değişiklikten önce, yalnız kimliği/hash’i ve bağımsız doğrulama attestasyonu güncel revizyonla eşleşen sonuç mevcut başlangıç atama kümesi sayılır; transaction bu home-personel atamalarını `GENERATED` kaynakla draft Assignment satırlarına materialize eder, sonra komutu uygular. Yayımlanmış revision satırlarına dokunulmaz.
- `ASSIGN` yalnız kapasitede açık yer varken ekler; `REMOVE` mevcut aynı vardiya/çalışan çiftini kaldırır; `REPLACE` eski atamayı yeni aktif workspace çalışanıyla atomik değiştirir.
- Assignment değişikliği, revision version/status artışı, Schedule version artışı ve `schedule.assignment.*` audit/outbox olayı tek PostgreSQL transaction’ında yazılır. Audit payload’ı sadece employee/shift kimliklerini ve operation türünü içerir; isim, izin nedeni veya hassas veri içermez.
- UI mevcut takvimde atama kartından düzenleme paneli açar. `DRAFT` ve `READY` revizyonlar için atama işlemleri gösterilir; `PUBLISHED` için önce “Yeni taslak oluştur ve düzenle” komutu görünür. Düzenleme sonrası takvim tekrar okunur ve güncel version kullanılır. `VIEWER` hiçbir mutasyon kontrolü görmez ve API guard’ı da işlemi reddeder.
- Prisma migration beklenmiyor. Cross-unit/temporary assignment bağlantısı ve yeni veri temizliği bu tasarımın dışında kalır.

## Başarı ölçütleri

- Atama, kaldırma, değiştirme ve açık vardiyayı doldurma aynı revision üzerinde denetlenebilir komutlarla çalışır.
- Her başarılı komut expectedVersion’ı bir artırır; aynı eski version’ı gönderen ikinci komut HTTP 409 alır ve hiçbir assignment değişmez.
- Published revision’ın alanları, vardiyaları ve atamaları değişmeden kalır; fork yeni DRAFT revision üretir.
- Aynı isimli başka workspace çalışanları ve vardiyaları hiçbir API/UI yanıtına girmez.
- Geçici dış görevlendirme uyarısı UI/API işlemiyle kaybolmaz.

## Test kapsamı

- Domain/unit: ASSIGN/REMOVE/REPLACE kuralları; tekrar, kapasite, status, version ve validation hataları.
- API integration/PostgreSQL: başarılı komut, audit/outbox transaction, rollback, iki eşzamanlı expectedVersion isteğinden yalnız birinin kazanması, published immutability + fork, aynı adlı tenant isolation, VIEWER engeli ve unverified warning kilidi.
- Web unit: assignment modal/command payload validation ve hataların Türkçe karşılığı.
- Playwright E2E: draft atama ekle/sil/değiştir, açık vardiya doldurma, published revizyonu fork etme, stale 409 gösterimi ve viewer/tenant sınırları.

## Varsayımlar ve sınırlar

- Vardiya ihtiyacının tümü karşılanmayan draft düzenlenebilir; `ASSIGN` yalnız mevcut `requiredCount` kapasitesi dolana kadar izinlidir.
- Hard-rule validator yayınlama öncesi son doğrulamadır; manuel komut, veritabanından güvenle türetilebilen uygunluk ve çakışma kurallarını erken reddeder.
- Geçici dış personel atamasının var olan Assignment şemasında temsil edilebilir bir bağı yoktur. Ayrı F3 kapsamı bu ilişkiyi kurana kadar unverified içerikli revision manuel düzenlemeye kapalıdır.
