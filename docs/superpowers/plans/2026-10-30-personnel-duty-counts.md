# Personel Nöbet Toplamları Uygulama Planı

**Amaç:** Seçili çizelge döneminde her aktif workspace personelinin kaç vardiya ataması olduğunu web takviminde, PDF ve XLSX çıktılarında göstermek.

**Yaklaşım:** Sayımlar seçili takvim dönemindeki doğrulanmış/kalıcı atamalardan türetilir. Takvim API'si tenant kapsamlı aktif personel listesini kullanır; export snapshot'ı çizelgenin birimindeki aktif personeli ekler. Böylece ataması olmayan kişiler de `0` olarak görünür. TemporaryStaffingRequest kayıtları vardiya ataması sayılmaz.

**Dokunulacak alanlar:** `prisma-schedule-export.ts`, `schedule-export.port.ts`, PDF/XLSX renderer'ları ve `schedule-calendar.tsx` / matrix bileşeni. Migration gerekmez; veri kaynağı mevcut assignment ve employee kayıtlarıdır.

**Kararlar:** Nöbet sayısı, dönem içindeki atanmış vardiya sayısıdır (saat veya FTE ağırlıklı değildir). Web, PDF ve XLSX aynı revizyon ve atama kümesini esas alır. Export çıktıları aktif birim personelini sıfır sayımla dahil eder. Testler bu hızlı değişiklik için çalıştırılmayacak.

**PDF düzeni:** Matris çıktısı A3 yatayda ayın günlerini tek tabloda sütun yapar; A4 yatayda okunabilirlik için günleri 15'li gruplara böler. Personel ve toplam nöbet sütunları her sayfada tekrarlanır. Bu düzen varsayılan PDF indirme seçeneğidir.
