# F4-10 Yönetici Dostu UX Tasarımı

## Hedef

Başhemşire ve birim sorumlularının mevcut Next.js sayfalarını kullanarak ilk çalışma alanı kurulumunu rahatça tamamlamasını; izin, kural ve çizelge ekranlarında sıradaki işi kolayca bulmasını sağlamak.

## Kararlar

- Yeni backend endpoint'i, Prisma migration'ı veya veri sözleşmesi eklenmeyecek.
- Ana sayfadaki `missingDefinitions` alanı kurulum kontrol listesinin gerçek veri kaynağı olacak. Sıra: Hastane/birim, personel, vardiya türleri ve ihtiyaç, kurallar, çizelge.
- İlk dört adım tamamlanma durumunu mevcut workspace/dashboard verilerinden gösterecek. Çizelge adımı açık bir sonraki işlem olarak `/app/cizelge` bağlantısı sunacak; ek API çağrısı yapıp var olmayan bir durum varsaymayacak.
- Kurallar ekranında çalışma sınırları temel ayar olarak kalacak. Nöbet dengesi ve yetkinlik gibi daha seyrek değiştirilen alanlar kapalı, anlaşılır açıklamalı “İsteğe bağlı ayarlar” altında kalacak. Checksum teknik ayrıntısı geçmiş sürümlerde zaten isteğe bağlıdır ve öyle kalacak.
- İzin takviminden tarih seçme akışı korunacak. Dialog Escape ile kapanacak, açılınca seçilen başlangıç alanına odaklanacak ve kapandığında tetikleyici tarihe odağı geri verecek. Kayıt başarılı olduğunda erişilebilir durum mesajı gösterilecek. Silme, onaylama veya yayımlama otomatik yapılmayacak.
- İzin etiketleri mevcut enum'a bağlı kalacak: `ANNUAL` Yıllık izin, `PERSONAL` Mazeret izni, `UNPAID` Ücretsiz izin, `OTHER` Diğer izin.
- Takvimde gece ve doğrulanmamış geçici personel uyarıları mevcut server/read-model verisinden türetilecek. Eksik atamalar “N kişi eksik” diye gösterilecek; atama çakışması sunucu kodundan kullanıcı dilinde açıklanacak. Yeni kural veya API davranışı olmayacak.
- Küçük ekranlarda yatay taşma önlenecek; nav ve takvim kullanılabilir kalacak. Focus-visible stilleri ve mevcut renk kontrastı korunacak.

## Durumlar

Mevcut `LoadingState`, `EmptyState`, `ErrorState` korunacak. Başarı ve onay bekliyor durumları için erişilebilir ortak `FeedbackState` eklenecek; mevcut API hatalarının güvenli metni ve correlationId desteği değişmeyecek.

## Test yaklaşımı

Dashboard'daki beş adımlı sıralı rehber, missing-definition kombinasyonları ve link hedefleri Playwright ile; izin takvimi klavye/Escape, seçilen tarih odağı, tür etiketleri ve başarı bildirimi Playwright ile doğrulanacak. Dar UI sunum yardımcıları varsa unit test eklenecek. İlgili testler ve web typecheck/build çalıştırılacak.

## Güvenlik ve uyumluluk

Workspace kapsamı ve RBAC mevcut API'nin sorumluluğunda kalır. Published revision ve var olan kayıtlar değişmez. Testler sentetik veriyi kullanır. Kullanıcı onayı gerektiren silme ve yayımlama adımları otomatikleştirilmez.
