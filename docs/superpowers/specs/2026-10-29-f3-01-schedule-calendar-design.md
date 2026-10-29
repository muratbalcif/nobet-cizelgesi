# F3-01 — Nöbet çizelgesi ana ekranı tasarımı

## Amaç

Birim sorumlusu seçtiği ayın nöbetlerini kendi çalışma alanında takvim olarak görebilsin; haftalık/aylık görünüm, personel ve vardiya filtreleriyle vardiya doluluğunu ve revizyon durumunu anlayabilsin.

## Yaklaşımlar ve karar

1. **Önerilen ve seçilen — API takvim projeksiyonu:** Scheduling modülüne workspace-scoped salt-okunur ay sorgusu ekle. Backend, çalışma alanının saat diliminde gün aralığını hesaplasın; her schedule için en yeni ve ayla kesişen revizyonu, vardiyaları, asgari personel ihtiyacını, tenant içi atamaları ve yalnızca doğrulanmış son solver sonucunu döndürsün. UI haftalık/aylık görünüm ve filtreleri tek projeksiyon üzerinde uygulasın. Tek istek, merkezi workspace RBAC, timezone kuralları ve doğrulama aynı yerde korunur.
2. **Web fan-out:** Takvim önce schedule listesi alıp schedule/revision/job başına ayrı istek yapsın. Bugün schedule listesi endpoint’i yok; çoklu istek ve tutarsız snapshot riski doğurur. Seçilmedi.
3. **Solver sonucunu assignment tablolarına yazmak:** Üretim sonucunu kalıcı atamalara dönüştürür. Bu ayrı bir state transition ve audit/publish tasarımı gerektirir; salt-okunur ekran kapsamını aşar ve yayımlanmış revizyon değişmezliğiyle risklidir. Seçilmedi.

Aynı dönem için yayımlanmış revizyonun yanında daha yeni taslak varsa **en yeni revizyon** gösterilir. Bu tercih kullanıcı tarafından onaylandı. Gösterilen verinin DRAFT/GENERATING/READY/PUBLISHED durumu görünür olur.

## Kapsam

- `/app/cizelge` altında Türkçe, responsive çizelge ekranı ve korumalı uygulama menüsüne bağlantı.
- Workspace saat dilimine göre ay/yıl seçimi; aylık takvim ve Pazartesi başlayan haftalık görünüm.
- Personel ve vardiya türü filtreleri, günlük vardiya kartları, dolmayan pozisyon uyarısı, revizyon durum rozeti.
- Geçici dış personel doğrulaması belirsizse ADR-009 uyarısını `UNVERIFIED_EXTERNAL` olarak göster; kaynak birimin kişisel verisini veya çizelgesini sorgulama.
- Gerçek, workspace-scoped API verisi; loading, empty, error/retry halleri. Üretim ekranında mock data yok.
- API route’u `schedule:read` merkezi permission guard kullanır. Endpoint read-only olduğundan state mutation/audit event üretmez; erişim denetimini merkezi guard ve request correlation middleware sağlar.
- Prisma modeli değişmeyecek; migration yok.

## Güvenli veri projeksiyonu

- Ay sorgusu workspace ID ve IANA timezone ile kapsamlanır; request body/JWT içinden rol veya tenant yetkisi türetilmez.
- Schedule içindeki en yeni revision seçilir; o revizyon ayla kesişmiyorsa eski yayımlanmış revizyonu takvimde onun yerine gösterme.
- Shift/assignment kayıtları seçilen revision ve tenant üzerinden okunur; ekranda sadece gerekli ad, meslek, vardiya ve zaman alanları yer alır.
- Solver çıktısı ancak job ve tenant/schedule/revision/hash kimlikleri eşleşiyor, sonuç `OPTIMAL`/`FEASIBLE` ve bağımsız doğrulama kanıtı `valid` ise assignment görünümüne katılır. Aksi halde sonuç atama gibi sunulmaz.
- Dolu/boş sayısı, kayıtlı atamalar ve doğrulanmış solver assignments üzerinden hesaplanır; eksik pozisyon açık uyarı olur.
- Kaynak workspace veya diğer birim kayıtları bu endpoint’in query planına girmez.

## Test kapsamı

- Unit: timezone ile gün gruplama, ay sınırı/overnight shift, hafta görünümü, filtreler, eksik kadro ve durum/UNVERIFIED etiketleri.
- API integration: workspace RBAC ve cross-tenant reddi, tarih aralığı, en yeni revision seçimi, assignment adları, doğrulanmamış/mismatched solver sonucunun dışarı verilmemesi, yalnız okuma davranışı.
- Web route/security unit: sadece izinli workspace calendar GET path’i proxy edilsin; diğer method/path reddedilsin.
- Playwright E2E: seçili ay, aylık/haftalık geçiş, personel/vardiya filtresi, status/coverage uyarısı, boş/error/loading, farklı workspace verisine erişimin olmaması ve dar ekran.
- Mevcut build, typecheck ve test suite çalıştırılır. Sentetik personel verisi kullanılır.

## Kabul ölçütü

Kullanıcı seçtiği ayda kendi biriminin gün ve vardiya eşleşmelerini görür; filtreler ve görünüm geçişi doğru çalışır. Yayımlanmış kayıtlar değiştirilmez, tenant sınırı korunur, doğrulanmamış cross-unit bilgisi güvenli biçimde uyarı olarak kalır.

## Açık olmayan uygulama tercihleri

Controller route’u `/workspaces/:workspaceId/schedules/calendar?year=YYYY&month=MM` olacaktır. Mevcut `webApi`, same-origin Next proxy ve workspace permission guard kullanılacaktır. Metriklerin tamamı workspace timezone takvimine göre gösterilecektir.
