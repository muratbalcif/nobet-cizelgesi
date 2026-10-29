# F3-09 — Excel nöbet çizelgesi çıktısı tasarımı

## Amaç

Birim sorumlusu seçtiği çizelge revizyonunu kurum içinde düzenlenebilir ve raporlanabilir bir XLSX dosyası olarak indirebilir. Çalışma kitabı revision snapshot'ına bağlıdır; erişim workspace membership üzerinden denetlenir.

## Yaklaşımlar

1. **Sunucuda XLSX, açık revision ID ile (seçilen yaklaşım):** F3-08'in tenant kapsamlı snapshot sorgusu, `schedule:export` guard'ı, audit/outbox ve Next.js byte proxy'si kullanılır. ExcelJS projede zaten mevcut. Aynı URL aynı immutable revision'a bağlanır.
2. **Tarayıcıda workbook üretimi:** Mevcut takvim verisi yalnız seçili ay ve en yeni özetleri içerir; eski revizyonların tüm alanlarını garanti etmez ve tarayıcıya export verisi/veri doğrulaması taşır. Bu yüzden uygun değil.
3. **Kuyrukta export işi:** Büyük rapor veya çok yüksek hacimli export için düşünülebilir; mevcut indirme boyutu için gereksiz altyapı ve gecikme ekler.

## Kapsam ve kararlar

- API: `GET /v1/workspaces/:workspaceId/schedules/:scheduleId/revisions/:revisionId/xlsx`; yalnız `schedule:export` DB-membership izni olan roller. Son revizyonu endpoint kendisi çözmez.
- F3-08 `ScheduleExportSnapshotQuery` aynen kullanılır; published revision salt okunur kalır. Export edilen kişi ve vardiya bilgisi revision'ın mevcut güvenilir snapshot/atamalarından gelir.
- XLSX'te `Aylık Çizelge`, `Kişi Toplamları`, `Vardiya Detayları`, `Geçici Personel Notları` sayfaları bulunur. Kişi bazlı sayım atama kayıtlarından hesaplanır. Geçici görevlendirmeler vardiya ataması gibi gösterilmez; `UNVERIFIED_EXTERNAL` ve `MANUALLY_CONFIRMED` kısıtları ADR-009 açıklamasıyla ayrı sayfada gösterilir. İptal edilmiş istekler dışarıda kalır.
- XLSX string hücreleri açık metin olarak yazılır ve `=`, `+`, `-`, `@` ya da kontrol/boşluk karakterlerinden sonra formül işaretiyle başlayan kullanıcı verileri güvenli biçime normalize edilir. Hücrelere formül nesnesi konmaz. Sayfa adları sabit ve güvenli tutulur.
- Başlık satırları sabitlenir, tablo filtreleri, sütun genişlikleri, yazdırma alanı, tekrarlanan başlık satırları ve yatay A4/A3 benzeri okunabilir baskı ayarları eklenir.
- Başlık revision numarası/durum/hash, çalışma alanı, dönem ve saat dilimini taşır; çıktı uygulama raporudur ve resmî idari onay iddiası taşımaz.
- Export başarılı üretildikten sonra PII içermeyen `scheduling.schedule.xlsx_exported` audit/outbox olayı yazılır. Format adı audit portuna eklenir; mevcut PDF audit davranışı korunur.
- Next.js yalnız workspace/schedule/revision UUID'lerine bağlı XLSX GET yolunu proxy allowlist'e alır; byte'ları korur ve güvenli attachment filename geçirir. Takvimdeki ve revizyon geçmişindeki her indirme açık revision ID kullanır; VIEWER'a export kontrolü gösterilmez.
- Prisma migration gerekmez; ExcelJS mevcut bağımlılıktır.

## Kabul ve doğrulama

- XLSX gerçek workbook parser ile yeniden açılır; dört sheet, hücre değerleri, sayım, freeze/filter/print ayarları ve formül hücresi olmaması doğrulanır.
- API integration: OWNER/SCHEDULER izinli; VIEWER, oturumsuz ve başka workspace reddedilir; eski published revision yeni draft varken değişmeden export edilir; audit/outbox payload'ında personel verisi yoktur.
- Web unit/proxy ve Playwright: UUID allowlist, byte pass-through, seçili/eski revision indirme filename'i ve unauthorized UI/HTTP davranışı.
