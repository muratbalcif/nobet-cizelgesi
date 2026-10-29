# Birim sorumlusu — ana kullanıcı yolculuğu
Karar tarihi: 2026-10-28 | Durum: Planlanan ürün akışı

## Kullanıcı
Herhangi bir kamu, özel veya üniversite hastanesindeki servis/birim sorumlusu kendi personelinin nöbet çizelgesini oluşturur. Bir hastane kurumsal hesabı olmadan başlanabilir.

## İlk 10 adım
1. Hesap oluştur veya giriş yap.
2. Hastane adı (serbest metin, resmî doğrulama değil) ve birim adını yaz.
3. Sistem kullanıcıya ait izole birim çalışma alanı oluşturur.
4. Personeli elle ekle veya CSV ile içeri al; çalışanların hesap açması gerekmez.
5. Gündüz, gece, 24 saat veya kuruma özel vardiya tanımla.
6. Görev başına kaç uygun personel gerektiğini belirt.
7. Onaylı izin, uygun olmayan günler ve yetkinlikleri kaydet.
8. Kuralları doğrula ve otomatik çizelge önerisi oluştur.
9. Çakışmaları, hafta sonu/gece dağılımını incele ve gerekirse düzenle.
10. Uygulama içinde yayımla, PDF/Excel dışa aktar; resmî hastane onayı gerekiyorsa kendi kurum sürecinde ilerle.

## İlk sürüm ekranları
Giriş; Birimimi Oluştur; Birim Paneli; Personeller; İzinler ve Tercihler; Vardiya ve Kurallar; Nöbet Oluştur; Çizelge Düzenle; Geçmiş ve Dışa Aktar; Ayarlar.

## UX ilkeleri
- İlk girişte bir hastane yöneticisinin davetini veya hastane genelinde kurulum yapılmasını isteme.
- Aynı hastane ismine ait bağımsız çalışma alanlarını otomatik birleştirme.
- Kullanıcının kendi birimi dışındaki nöbetleri bildiğini varsayma.
- Personel kaydı için çalışan e-postası şart koşma.
- Uygulama içi yayımlama ile resmî hastane onayını ayır.
- Sağlık/patient bilgisi toplama; sadece görevlendirme için gerekli personel verilerini al.
