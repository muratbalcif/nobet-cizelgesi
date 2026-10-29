# F1-06 Personel Dosya Aktarımı Tasarımı

## Amaç

Workspace yöneticileri ve scheduler rolündeki kullanıcılar, personel listesini CSV veya XLSX dosyasından aktarabilsin. Kullanıcı dosyanın nasıl yorumlandığını görüp kolonları eşleyebilsin; hatalı ve mükerrer satırlar anlaşılır biçimde raporlansın; geçerli satırlar güvenli ve tekrar gönderime dayanıklı biçimde eklensin.

## Hedefler

- CSV ve XLSX dosyalarını sınırlı boyut ve satır sayısıyla sunucuda ayrıştırmak, desteklenmeyen/bozuk dosyaları yazma yapmadan reddetmek.
- Başlıkları, örnek satırları ve eşlenebilir alanları döndürmek; aktarım öncesi alan eşlemesi ve satır bazlı doğrulama göstermek.
- Ad soyad, meslek, yetkinlikler, FTE ve isteğe bağlı birim/department alanlarını mevcut çalışan kayıt kurallarıyla doğrulamak.
- Dosya içindeki tekrarları ve yalnızca aynı workspace’teki trim + büyük/küçük harf duyarsız tam ad eşleşmelerini mükerrer olarak göstermek. Mükerrer kayıtları güncellemeden atlamak. Dosyada aynı normalize ad birden çok kez varsa o ada sahip tüm satırlar atlanır.
- Geçerli satırları bir DB transaction’ında eklemek; her yeni çalışan için mevcut audit/outbox davranışını sürdürmek.
- Sabit idempotency anahtarı ve dosya özetiyle tekrar denemelerde aynı sonucu vermek; aynı anahtarla farklı içerik gönderimini reddetmek.
- Tenant izolasyonunu ve mevcut `staff:manage` DB üyelik kontrolünü önizleme ve aktarım uçlarında korumak.
- Hücre/formül içeriklerini çalıştırmamak; XLSX formül hücrelerini ve CSV formülü gibi görünen hücre değerlerini güvenli hata olarak raporlamak; içerikleri loglara yazmamak.

## Kapsam dışı

- Mevcut çalışanı otomatik eşleştirip güncellemek, silmek veya pasifleştirmek.
- Workspace’ler arasında kişi aramak, isim eşleşmesiyle kayıt bağlamak veya ADR-009’daki dış personel iş akışını başlatmak.
- Tıbbi veri, vardiya, izin veya program bilgisi aktarmak.
- Yüklenen dosyanın kalıcı saklanması ya da kullanıcıya indirilebilir bir dosya üretmek.

## Yaklaşımlar

1. **Sunucu önizlemesi ve idempotency kaydı (seçilen):** API dosyayı önizlemede ayrıştırır; aktarım çağrısında aynı dosya ve alan eşlemesi yeniden gönderilir. Dosya diske yazılmaz. Başarılı/kısmi aktarım sonucu ve içerik özeti, çalışanlar ve audit/outbox kayıtlarıyla aynı transaction’da kalıcı idempotency tablosuna yazılır. İstemci değiştirilebilir bir önizleme göndermez; backend aktarımda tüm değerleri yeniden doğrular. İki upload ve küçük bir additive migration gerektirir; sağlam tekrar deneme ve çökme davranışı sağlar.
2. **Tarayıcıda ayrıştırma:** Önizleme için ek sunucu upload’ı gerekmez; bunun karşılığında XLSX ayrıştırıcısı istemciye eklenir, yükler JSON olarak API’ye taşınır ve değiştirilmiş istemci verisinin backend’de yeniden doğrulanması gerekir. Yetkili doğrulama ve idempotency yine API/DB’de kalır.
3. **Tek adımda yükle ve aktar:** En az durum ve API çağrısı gerektirir; fakat kullanıcı sunucunun doğruladığı satır hatalarını aktarım öncesinde inceleyemez, bu nedenle istenen önizleme ve kolon eşleme akışını eksik karşılar.

## Akış

1. Personel ekranındaki “Dosyadan aktar” girişinden kullanıcı `.csv` veya `.xlsx` dosyası seçer.
2. Web aynı-origin proxy üzerinden dosyayı workspace kapsamlı `preview` uç noktasına yollar. API dosya imzasını/uzantısını, boyutunu, satır sayısını, kolon başlıklarını, hücre tiplerini ve formül içeriğini kontrol eder; yalnızca önizleme verisi döndürür.
3. Web alan eşleme ekranını açar. Gerekli alanlar `fullName` ve `profession`; isteğe bağlı alanlar `skills`, `fte`, `department` olur. Varsayılan eşlemeler başlık adından tahmin edilebilir, kullanıcı düzenleyebilir.
4. Onayda web sabit bir UUID idempotency anahtarı üretir ve aynı dosya + eşlemeyi `import` uç noktasına yollar. API tekrar ayrıştırır, bütün satırları doğrular, dosya içi ve workspace kapsamlı mükerrerleri işaretler.
5. Mükerrer/hatalı satırlar atlanır. Diğer geçerli satırlar tek transaction’da eklenir. Satır sonuçları, özet ve içerik özeti idempotency kaydına yazılır; audit/outbox her yaratılan çalışanla transaction içinde eklenir.
6. İstemci satır numarası, durum ve güvenli hata kodlarıyla sonucu gösterir. Aynı anahtar ve aynı içerik yinelenirse API saklanan sonucu verir; aynı anahtar ve farklı içerik `409` olur.

## Sınırlar ve güvenlik

- Domain doğrulamaları workforce domain’inde; iş akışı workforce application service/port’unda; dosya çözümleme ve Prisma işlemleri infrastructure adapter’larında; HTTP multipart doğrulaması presentation katmanında kalır.
- Workspace, URL’deki `workspaceId` ve `AccessGuard` tarafından DB üyeliği üzerinden belirlenir. Dosya/satır içindeki hiçbir tenant/owner/role değeri yetkilendirme için kullanılmaz.
- Önerilen sınırlar: tek dosya en çok 5 MiB, en çok 5.000 veri satırı, formül hücresi yok, yalnızca tek worksheet. XLSX ZIP ön kontrolünde en çok 100 girdi, en çok 25 MiB açılmış toplam içerik ve en çok 100:1 sıkıştırma oranı kabul edilir; macro-enabled/encrypted içerik reddedilir. CSV UTF-8/BOM destekler.
- XLSX formül metadata’sı taşıyan hücreler reddedilir. CSV’de eşlenen metin alanları için baştaki whitespace/control karakterleri sonrasında `=`, `+`, `-` veya `@` ile başlayan değerler hata sayılır. Sayısal alanlar sıkı parse ve domain aralığı doğrulaması görür. Hiçbir değer çalıştırılmaz ve yüklenmiş hücre içeriği loglanmaz.
- Kabul edilen aktarım sonucu satır numarası, sonuç durumu, hata kodu ve oluşturulan employee ID’siyle sınırlıdır; kişi alanları saklanan idempotency sonucuna kopyalanmaz.
- Migration yalnızca yeni idempotency modelini/tablosunu ekler; mevcut personel, görev ve tenant verilerine update/delete yapmaz.

## Başarı ve test beklentileri

- Domain/unit: hücre parse/normalize kuralları, FTE/meslek/skill/department doğrulaması, formula benzeri değerler, dosya içi tekrarlar ve satır numarası koruması.
- API integration: CSV/XLSX fixture’ları, bozuk/limit üstü dosya, yanlış workspace department, yetkisiz ve viewer çağrısı, aynı workspace duplicate, kısmi başarı, transaction rollback, idempotent retry ve anahtar/içerik çakışması.
- Web unit: dosya formu, alan eşlemesi ve satır hata sonucunun gösterimi; API hata/401 akışı.
- Playwright E2E: personel sayfasından CSV seçme, önizleme/kolon eşleme, aktarım ve hata satırlarını görme; tekrar onayın yinelenen çalışan yaratmaması.
- Build, typecheck, unit, PostgreSQL integration, migration drift ve web E2E doğrulanır. Test cleanup yalnızca kendine ait test verisini siler.

## Açık uygulama tercihleri

- CSV ve XLSX için güvenlik güncellemeleri sürdürülen parser paketleri seçilecek; dosya formatı doğrulaması parser’a tek başına bırakılmayacak.
- API’de upload ve import uçları aynı controller ve `staff:manage` policy’si altında olacak; web proxy yalnızca bu iki POST alt yolunu allowlist’e ekleyecek.
- Eşlenmeyen kolonlar aktarım modeline alınmaz. Zorunlu kolon eşlemesi yoksa aktarma başlatılamaz.
- Department sütunu department adı olarak yorumlanır; yalnızca aynı workspace’te tam normalize edilmiş ad eşleşmesi çözülür. Olmayan department otomatik yaratılmaz ve satır hatası olur.
- Skills hücresi mevcut skill kodlarını virgül veya noktalı virgülle ayırır. Kodlar mevcut domain biçiminde normalize edilir; kodların ayrıca merkezi bir sözlükte bulunması gerekmez.
- Bir dosyada aynı normalize ada sahip iki veya daha fazla satır varsa tümü `DUPLICATE_IN_FILE` sonucu alır ve hiçbiri oluşturulmaz.
