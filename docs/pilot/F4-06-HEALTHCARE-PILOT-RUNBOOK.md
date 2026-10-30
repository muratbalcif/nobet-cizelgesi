# F4-06 Sağlık Kurumu Pilot Provası

Bu runbook yalnızca sentetik çalışanlar ve sentetik hastane adlarıyla yürütülür. Bu çalışma hukuki görüş, mevzuata uygunluk belgesi veya gerçek hastane pilotu onayı değildir. Kurumun kendi çalışma kuralları yetkili kişilerce ayrıca değerlendirilip uygulamada yeni bir `RuleSetVersion` olarak onaylanmalıdır.

## Senaryolar

`apps/api/test/fixtures/healthcare-pilot-profiles.json` içinde aynı hastane görünen adına sahip, tenant olarak birbirinden bağımsız iki profil bulunur:

- Sentetik devlet hastanesi: Acil birim, üç sentetik hemşire, farklı FTE değerleri.
- Sentetik özel hastane: Yoğun bakım birimi, üç sentetik hemşire, farklı FTE değerleri.

Kural değerleri sadece test girdisidir. Bir profilin dinlenme, haftalık süre veya ardışık gün değerleri diğer kuruma kopyalanmamalıdır. Yerel yönetici/İK/çalışan temsilcisi onayı pilot öncesi kaydedilmelidir. Test, uygulamanın bir kuruma ait değerleri diğer tenant'a taşımadığını doğrular.

## Roller ve görevler

| Hastane görevi | Uygulamadaki karşılık | Kapsam |
| --- | --- | --- |
| Hastane yöneticisi | Workspace başına açıkça atanmış `OWNER` | Sadece üye olduğu birim; kullanıcı/çalışan yönetimi, yayınlama ve dışa aktarma |
| Başhemşire | Yetki devrine göre `OWNER` veya `SCHEDULER` | Yayınlama gerekiyorsa OWNER; çizelge hazırlama ve düzenleme için SCHEDULER |
| Birim sorumlusu | `SCHEDULER` | Birim çalışanı, planlama, düzenleme, doğrulama ve dışa aktarma; yayınlama yok |
| Çalışan | Workforce `Employee` kaydı; uygulama girişi değildir | Çalışan kaydı için ayrıca login/öz servis kapsamı tanımlı değildir |
| Salt-okunur üye | `VIEWER` | Üyesi olduğu workspace'in çizelgesini okuma; personel yönetimi, düzenleme, yayınlama ve export yok |

Bu roller hastane genelinde otomatik yetki vermez. Aynı ada sahip iki kurum/birim arasında üyelik kurulmaz. Pilot için her `OWNER` yalnızca kendi workspace'ine atanır.

## Hazırlık ve kullanım akışı

1. `npm run test:solver-e2e --workspace @nobet/api` komutunu boş/ayrılmış test veritabanı ve test Redis üzerinde çalıştır. Test F4-06 profillerini, kullanıcılarını ve iş kayıtlarını sentetik UUID/e-posta/adlarla üretir.
2. Browser provasında `apps/web/test/e2e/auth-workspace.spec.ts` ile workspace kurulumu, giriş ve personel/FTE; `availability.spec.ts` ile izin/uygun olmayan gün; `shift-planner.spec.ts` ile vardiya ve hafta içi/sonu/tatil ihtiyaçları çalıştır.
3. Kurum yerel kural değerlerini gözden geçirir, kural sürümü oluşturur ve onay sorumlusunu belirler. Değerler uygulamada doğrulanır; mevzuata uygunluk otomatik olarak kanıtlanmaz.
4. `Generate → Review → Manual Edit → Validate → Publish → New Revision → Export` akışını her profilin workspace'inde tamamla. Uygulama açık vardiya/kadro ihtiyacını ve doğrulama hatalarını anlaşılır biçimde göstermelidir.
5. `temporary-staffing.spec.ts` ve API solver E2E, başka birimden gelen sentetik dış personelin `UNVERIFIED_EXTERNAL` uyarısını doğrular. Kaynak birim kayıtları veya özel bilgileri bu tenant'a açılmaz.
6. Owner PDF/XLSX alır. Published revision dışa aktarımı aynı immutable revision'a bağlı kalır; yeni değişiklik fork edilmiş draft'ta yapılır.

## Otomatik senaryo eşlemesi

| Kabul/riski | Otomasyon |
| --- | --- |
| İki kurum profili, aynı görünen ad ve tenant izolasyonu | `apps/api/test/solver-e2e.integration.test.cjs` — F4-06 public/private lifecycle; karşı workspace çalışan okuması 403 |
| Generate, onaylı izin/uygun olmayan gün, Review, edit, Validate, Publish, yeni revision | Aynı API+PostgreSQL+Redis+Python solver E2E; her iki profilde çalışır |
| SCHEDULER yayınlayamaz, VIEWER export yapamaz, foreign tenant export alamaz | F4-06 lifecycle ve `published-export-security.spec.ts` |
| Published revision değişmez; eski expectedVersion 409 | F4-06 lifecycle |
| Gece vardiyası, gece yarısı aşımı ve UNVERIFIED dış personel uyarısı PDF/XLSX içinde | F4-06 lifecycle; `temporary-staffing.spec.ts` |
| Personel/FTE/yetkinlik/izin/uygun olmayan gün/shift/need girişleri | `auth-workspace.spec.ts`, `availability.spec.ts`, `shift-planner.spec.ts` |
| Hafta sonu ve resmî tatil ihtiyaçları, eksik yetkinlik/kadro | `shift-planner.spec.ts`; solver sentetik property/performance senaryoları |
| İki profil fixture'ının sentetik ve hukuki iddiasız kalması | `apps/api/test/healthcare-pilot-profiles.test.cjs` |

## Pilot başarı ölçütleri

- Her iki profilde ilk taslak, kurum kullanıcısı tarafından teknik destek olmadan oluşturulup gözden geçirilebilir.
- Personel sayısı, eksik kadro, vardiya/yetkinlik gereği ve solver sonucu kullanıcı tarafından anlaşılır.
- Yalnızca Owner yayınlar; stale yayın isteği reddedilir; yayımlanmış revision değişmez.
- Farklı workspace'ten hiçbir personel/çizelge verisi okunamaz veya dışa aktarılamaz.
- Geçici dış personel her görünüm ve çıktıda `UNVERIFIED_EXTERNAL` olarak belirtilir.
- Pilot geri bildiriminde sıfır Severity 1 güvenlik/veri kaybı sorunu; Severity 2 sorunlarda sahibi ve çözüm tarihi belirlenir.

Bunlar pilot çıkış hedefidir; başarı önceden varsayılmaz. Test raporu ve kullanıcı gözlemleri ayrı ayrı saklanır.

## Hata kategorileri

- **SECURITY/TENANT:** yetkisiz rol, başka workspace verisi, export/IDOR sızıntısı.
- **DATA/INTEGRITY:** yanlış personel, tarih, vardiya, FTE, toplam veya revision değişikliği.
- **RULE/VALIDATION:** izin, dinlenme, yetkinlik, kapasite veya kural doğrulama hatası.
- **SOLVER/USABILITY:** uzun bekleme, anlaşılmaz INFEASIBLE açıklaması, eksik kadronun görünmemesi.
- **ACCESSIBILITY:** klavye, mobil taşma, kontrast veya ekran okuyucu sorunu.
- **EXPORT:** PDF/XLSX açılmıyor, Türkçe/overnight/totaller/uyarı yanlış.
- **OPERATIONS:** bağlantı, readiness, zaman aşımı veya tekrar deneme sorunu.

Severity: S1 güvenlik/veri bütünlüğü/yanlış yayımlama; S2 kritik akış bloklanıyor; S3 işlev var ama anlaşılmıyor/erişilemiyor; S4 görsel iyileştirme.

## Geri bildirim ve veri koruma

Kullanıcı geri bildirimi için [form şablonunu](./F4-06-PILOT-FEEDBACK.md) kullan. Gerçek çalışan adı, e-posta, leave/mazeret açıklaması, erişim token'ı veya sağlık bilgisi toplama. Sorunu bulmak için correlation ID yeterli değilse yalnız sentetik kayıtlara ait test kimlikleri kullan. Ekran görüntülerini göndermeden önce kişisel veriyi kaldır.
