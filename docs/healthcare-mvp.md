# Sağlık çalışanları — MVP kapsamı

## Ürün akışı
1. Hastane/kurum oluştur, servis ekle.
2. Doktor, hemşire, ebe ve teknisyenleri servislere tanımla; yetkinliklerini kaydet.
3. Gündüz/gece/24 saat gibi düzenlenebilir vardiya tiplerini tanımla.
4. Personel izinlerini ve uygunluk tercihlerini ekle.
5. Tarih aralığı ve gereken kişi sayılarıyla taslak çizelge oluştur.
6. Solver ile aday plan üret; yönetici kontrolü sonrası yayımla.

## Kural motoru (ilk pilot)
**Zorunlu:** görevin kapsanması, çalışan ve görev çakışmalarının engellenmesi, onaylı izinler, görevin yetkinlik gereksinimi, yapılandırılmış asgari dinlenme süresi.
**Tercih:** gece yükü dengesi, hafta sonu yükü dengesi, kişisel tercihler ve geçmiş ay yükü.

Kural değerleri kurumun çalıştırdığı mevzuata ve toplu sözleşmelere göre yetkili yönetici tarafından yapılandırılmalıdır. Şablon değerleri otomatik hukuki uygunluk garantisi değildir.

## Tenant / güvenlik
- Tüm veri okuma-yazmalarında organizationId ve kurum üyeliği doğrulanacak.
- İstemciden gelen organizationId yetki kanıtı olarak kabul edilmeyecek.
- Çizelge yayını ve manuel değişiklikler audit log'a kaydedilecek.
- Çalışan hesabı ile çalışan kaydı farklı kavramlar.
- Sağlık verisi, tanı veya hasta kaydı tutulmayacak; yalnızca nöbet için gerekli çalışan bilgileri tutulacak.

## Pilot kabul testleri
- 20 hemşire, 3 vardiya, 30 günlük çizelge senaryosu.
- İzinli personele atama yapılamaz.
- Yetersiz uygun personel olduğunda solver zorunlu kuralı gevşetmez ve açıklama döner.
- Nöbet sonrası dinlenme ve gece yarısını aşan vardiyalar doğru hesaplanır.
- Başka kuruma ait personele atama API katmanında reddedilir.

## Plan
- F0: Repo, DB, API ve sağlık şablonu
- F1: Organizasyon, departman, personel ve izin CRUD
- F2: Vardiya/çizelge talebi ve solver
- F3: Takvim editörü, Excel/PDF, yayınlama
- F4: Gerçek kurum pilotu ve güvenlik/performans testleri
