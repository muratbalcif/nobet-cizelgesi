# F4-09 — Kurumsal KVKK belge taslakları (YAYIN İÇİN DEĞİLDİR)

Bu belge hukuki görüş değildir. Sözleşme, müşteri/işleyen rolü, saklama süreleri, hukuki sebep, alıcı ve aktarım grubu doğrulanmadan kamuya sunulmamalı ve kullanıcılardan onay toplanmamalıdır.

## Rol belirleme

**Ön hipotez:** Hastane/birim işveren olarak nöbet, izin ve personel verilerinin işleme amaç ve vasıtalarını belirliyorsa **veri sorumlusu**, SaaS operatörü yalnız belgelenmiş talimatla bu verileri işliyorsa **veri işleyen** olabilir. Ancak hesap, platform güvenliği, pazarlama veya faturaya ilişkin verilerde SaaS operatörü kendi amaçlarını belirlediği ölçüde **ayrıca veri sorumlusu olabilir**. Tek tip rol tüm veri kategorileri için varsayılamaz. Alt işleyen ve yurt dışına aktarım ayrı incelenmeli. KVKK 2020/71 kararı: https://www.kvkk.gov.tr/Icerik/6874/2020-71

## Aydınlatma metni — doldurulacak taslak

**Veri sorumlusu:** [HASTANE/TÜZEL KİŞİ UNVANI — hukuken teyit]  
**İletişim / başvuru kanalı:** [TEYİT EDİLECEK KANAL]  
**İşlenen veriler:** Kurum tarafından sağlanan ad-soyad, meslek/birim, FTE, vardiya ve nöbet çizelgesi, izin ve uygunluk kayıtları, hesap/oturum bilgileri [kurum veri envanterine göre daralt/genişlet].  
**İşleme amaçları:** İşgücü/nöbet planlaması, izin/uygunluk yönetimi, mevzuata uygun kayıt ve erişim güvenliği [her amaç bazında doğrula].  
**Toplama yöntemi:** Yetkili yöneticinin manuel girişi, kurum entegrasyonu veya personel beyanı [yalnız gerçekten kullanılan kanallar].  
**Hukuki sebepler:** [Her veri kategorisi için 6698 sayılı Kanun m.5; özel nitelikli veri varsa m.6 kapsamındaki somut işleme şartı hukukça teyit edilecek. Açık rıza otomatik varsayılmaz.]  
**Alıcı grupları/aktarım:** [İşleyen, alt işleyen, barındırma, e-posta sağlayıcıları ve varsa yurt dışı aktarımlar; fiili duruma göre somut olarak.]  
**Saklama süresi ve ölçütleri:** [Kurum bazında somut süre/mevzuat/amaç ölçütleri.]  
**İlgili kişi hakları:** 6698 sayılı Kanun m.11 hakları ve başvuru usulü.  
**İletişim:** [Başvuru kanalı ve kimlik doğrulama prosedürü.]  

Aydınlatma açık rızadan **ayrı** sunulmalı; aydınlatma onayı hizmetin önkoşulu olarak kullanılmamalı. Kaynak: https://www.kvkk.gov.tr/Icerik/6765/AYDINLATMA-YUKUMLULUGUNUN-YERINE-GETIRILMESI-HAKKINDA-KAMUOYU-DUYURUSU

## Veri işleme sözleşmesi (DPA) — hüküm taslak iskeleti

1. **Taraflar ve veri rolleri:** İlgili işlem için veri sorumlusu/veri işleyen rolleri ve iletişim noktaları.
2. **İşleme talimatı:** Veri işleyen yalnız yazılı/takip edilebilir kurum talimatına göre hareket eder; alt işleyen kullanımı ve izin prosedürü.
3. **Kapsam:** Veri kategorileri, ilgili kişi grupları, amaç, süre, teknik/organizasyonel tedbirler, veri lokasyonu.
4. **Gizlilik:** Personel ve destek erişimi yalnız yetkili, gizlilik yükümlülüğü altında ve kayıtlı.
5. **Güvenlik:** Ayrı tenant, RBAC, şifreleme/anahtar yönetimi, audit minimizasyonu, güvenlik testleri, güvenlik olayı prosedürü.
6. **İhlal bildirimi:** İşleyen kurumun veri sorumlusu olabileceği senaryolarda gecikmeksizin kurum irtibatına haber verir; kurumun Kurula/ilgiliye bildirim kararına destek verir.
7. **İlgili kişi talepleri:** Kimlik ve tenant doğrulaması, erişim/düzeltme/silme/itiraz taleplerinde birlikte çalışma.
8. **İade/silme:** Sözleşme bitiminde veri iade ve mümkün/uygun olduğunda kontrollü silme, yasal saklama ve audit delili istisnaları.
9. **Alt işleyen/aktarım:** Güncel liste, değişiklik bildirimi, coğrafi konum, gerekliyse uluslararası aktarım mekanizması.
10. **Denetim ve sorumluluk:** Doğrulama, kanıt sunma, olay müdahale, iş sürekliliği, sorumluluk paylaşımı.
11. **Ekler:** Veri envanteri, erişim matrisi, alt işleyenler listesi, TOM listesi, saklama takvimi.

## Hukukçu ve kurumsal onay kapıları

- Fiili veri sorumlusu, kurum işletim modeli (kamu/özel), kimlik ve ticari ilişki.
- İzin/mazeret serbest metinleri/sağlık çıkarımları için m.6 şartları ve 2018/10 yeterli önlemler.
- Her işleme faaliyetinin hukuki sebebi, veri işleyen talimatları, çalışan bilgilendirmesi.
- VERBİS/işleme envanteri yükümlülüğü, kategoriler, alıcılar, saklama ve başvuru kanalları.
- Yurt dışı erişim/hosting/alt işleyen durumları, m.9 aktarım mekanizmaları.
- İlgili kişinin silme talebi ile published revision/audit bütünlüğü çatışmasının çözümü.

Kaynaklar: https://www.kvkk.gov.tr/Icerik/4132/aydinlatma-yukumlulugunun-yerine-getirilmesinde-uyulacak-usul-ve-esaslar-hakkinda-teblig ; https://www.kvkk.gov.tr/Icerik/8183/Ozel-Nitelikli-Kisisel-Verilerin-Islenmesine-Iliskin-Rehber
