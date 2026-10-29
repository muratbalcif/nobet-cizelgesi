# F3-02 — Takvim tasarımı ve mobil uyumluluk

## Amaç

Birim sorumlusu çizelgeyi bilgisayar, tablet ve telefonda taşma olmadan okuyabilsin; gün, personel, vardiya dönemi, tatil ve doğrulanmamış geçici görev bilgisini ayırt edebilsin.

## Mevcut durum ve kısıtlar

- F3-01 `/app/cizelge` içinde ay/hafta takvimi, vardiya kartları, personel/vardiya filtreleri ve klavye gezinmesi vardır.
- Calendar GET yalnız schedule:read izniyle erişilir; Workforce çalışan listesi mevcut API'de staff:manage ister. Bu nedenle salt-okunur takvime ayrı, dar kapsamlı bir Workforce read portu gerekir.
- WorkspaceHoliday aktif tarih/ad bilgisi mevcut model ve schedule:read korumalı endpoint'e sahiptir. Evrensel/resmî tatil kataloğu yoktur; sadece çalışma alanında tanımlı tatiller işaretlenebilir.
- Assignment henüz TemporaryStaffingRequest/ExternalPerson ile doğrudan ilişkili değildir. UI yalnız backend'in açıkça döndürdüğü `UNVERIFIED_EXTERNAL` kanıtını vardiya düzeyinde gösterecek; kişi veya atama türü tahmin etmeyecektir.
- Published revision salt okunur kalır; bu özellik yalnız okuma projeksiyonu ve sunum değişikliğidir. Migration planlanmıyor.

## Yaklaşımlar ve karar

1. **Seçilen — composed workspace calendar read model:** Scheduling'in salt-okunur ay projeksiyonu; schedule:read yetkisi içinde Workforce uygulama portundan yalnız personel adı/kimliği/aktiflik, Scheduling'in WorkspaceHoliday kayıtlarından tarih/ad ve vardiya/revizyon verisini birleştirir. Web bir endpoint kullanır; tenant ve timezone filtreleri sunucuda kalır. Çapraz bağlam okuması Prisma erişimiyle değil açık Workforce portuyla yapılır.
2. **Web fan-out:** Web takvim, çalışan ve tatil endpoint'lerini ayrı çağırır. Daha az API düzenlemesi gerekir; ancak çalışan listesi şu anda `staff:manage` ister ve üç istek arasında tutarsız/eksik görünüm oluşabilir. Seçilmedi.
3. **Yalnız CSS uyarlaması:** Mevcut vardiya kartlarını küçültüp yatay kaydırır. Personel matrisi ve mobil günlük listeyi sağlamaz; klavye/renk durumlarını da yeterince anlatmaz. Seçilmedi.

## Kapsam

- API takvim yanıtı, aktif tenant personelinin minimum kimlik/ad/aktiflik alanlarını ve seçilen ayın aktif WorkspaceHoliday `{date, name}` kayıtlarını taşır. Aktif olmayan personel tarihî çizelge ataması varsa atama kartında görünmeye devam eder; aktif personel matrisi listesi olarak ayrıca döner.
- Masaüstünde mevcut ay/hafta takvimi ve bir erişilebilir personel matrisi görünümü bulunur. Matris satırları aktif personel, sütunları seçili ayın tarihleri, hücreleri kişinin o günkü vardiyalarıdır. Uzun ay matrisi kendi kapsayıcısında yatay kayar; tüm sayfayı genişletmez.
- Telefonda takvim ay/hafta deneyimi günlük listeye dönüşür: tarih seçici/önceki-sonraki gün, o güne ait vardiya kartları ve personel adları. Personel matrisi modu seçili gün için okunabilir personel/vardiya listesine dönüşür; geniş tablo telefonda gösterilmez.
- Tablet grid ölçüleri ve kart metni sıkışmadan uyarlanır; gerekli matris yatay kaydırması kendi bölgesinde kalır.
- Hafta sonu takvim tarihinden, tatil adı aktif WorkspaceHoliday verisinden, gece vardiyası `shiftPeriod=NIGHT` verisinden gösterilir. Her durumda metin ve simge kullanılır; renk tek başına anlam taşımaz.
- `UNVERIFIED_EXTERNAL` vardiya uyarısı kontrastlı metin/ikon ile görünür ve tooltip/title içinde açıklanır. Doğrulanmamış kaynak birim onayı veya kişisel veri iddiası gösterilmez.
- Focus görünürlüğü, semantik tablo başlıkları/row başlıkları, roving tab stop ve grid klavye gezinmesi korunur. Tooltip bilgisi klavyeyle erişilebilir metinde de bulunur.
- Published revision'lar değişmez. Mevcut schedule:read merkezi RBAC, same-origin proxy, tenant scoped query ve correlation/error davranışı korunur.

## Dış kapsam

- Ulusal resmî tatil verisi kaynağı veya takvimi eklenmeyecek. Workspace'e girilmiş aktif tatiller gösterilecek.
- Assignment ile geçici personel isteği arasında modelde olmayan bir ilişki varsayılmayacak; ilişki bulunmadıkça geçici kişi adı veya atama rozeti uydurulmayacak.
- Çizelge düzenleme/yayımlama veya audit/outbox yazımı eklenmeyecek.

## Doğrulama

- API unit/integration: takvim personel dizininin yalnız yetkili tenant ve minimum alanları içerdiği; schedule:read ile okunabildiği; aktif tatil adlarının tarih aralığına göre dönmesi; başka tenant'ın personel/tatil verisinin dönmemesi; mevcut revision/assignment verisinin değişmemesi.
- Web unit: hafta sonu/tatil/gece/UNVERIFIED işaretlerinin anlaşılır metinleri; matris tarih ve assignment hücre gruplaması.
- Playwright: desktop ay-gridi ve personel matrisi, dar viewport günlük kart/listesi, yerel tatil/gece/geçici uyarı durumları, keyboard focus/ok gezinmesi, sayfa yatay taşmasının olmaması ve tenant değiştirmede veri temizliği.
- Root quality gate: typecheck, build, unit ve E2E; API integration, ortam elverdiğinde.

## Tasarımın uygulamaya bıraktıkları

Mevcut Tailwind/React desenlerini kullan; yeni UI bağımlılığı ekleme. Renklerde mevcut slate/teal/amber/rose paletini koru, her durumu görünür metin ve simge ile destekle. İki görünümde aynı canonical API verisini kullan.
