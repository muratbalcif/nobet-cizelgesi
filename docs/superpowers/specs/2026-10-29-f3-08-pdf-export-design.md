# F3-08 — PDF nöbet çizelgesi çıktısı tasarımı

## Amaç

Birim sorumlusu, seçtiği çizelge revizyonunu A4 yatay veya A3 yatay PDF olarak indirebilir. İndirme server-side üretilir ve workspace üyelik/`schedule:export` RBAC kontrolünden geçer.

## Kararlar

- API yolu: `GET /v1/workspaces/:workspaceId/schedules/:scheduleId/revisions/:revisionId/pdf?paper=A4|A3&layout=detail|matrix`.
- Revision kimliği zorunludur. API hiçbir zaman “en güncel revizyonu” kendiliğinden çözmez; aynı URL her zaman aynı revision içeriğine bağlanır.
- Snapshot projection revision, schedule ve workspace kimlikleriyle birlikte tek tenant-scoped Prisma okumasından kurulur. Revision’a ait materialized atamalar esas alınır. Varsa solver sonucu yalnız mevcut `verifiedSolverAssignments` doğrulaması ve aynı revision version kontrolü başarılıysa kullanılır.
- `schedule:export` permission kontrolü merkezi Workspace AccessGuard’da kalır. Export başarıyla üretildikten sonra revision ID/version, format ve actor içeren audit/outbox kaydı yazılır; personel adları event payload’ına yazılmaz.
- PDFKit ile server-side PDF; Türkçe karakterleri kapsayan, projeye paketlenmiş Noto Sans fontu. A4 ve A3 yatay kâğıt boyutu, detail ve personel matrix görünümü desteklenir. Matris dar kâğıtta haftalık tarih dilimlerine bölünür.
- Başlıkta hastane/workspace ve birim adı, dönem, çizelge/revision numarası ve durumu, saat dilimi, üretim zamanı, shift tarih/saatleri, personeller, kişi başı ve toplam nöbet sayıları yer alır. Gece yarısını geçen vardiyanın bitişi doğru yerel tarih/saatle gösterilir.
- Geçici görevlendirme kayıtları revision dönemiyle örtüşüyorsa ayrı dipnot bölümünde gösterilir. `UNVERIFIED` veya `MANUALLY_CONFIRMED` uyarıları açıklanır; kaynak birim onayı ya da diğer birim çizelgesi kontrolü iddia edilmez. Modelde vardiyayla açık ilişki yoksa personel vardiyaya atanmış gibi gösterilmez.
- Tüm PDF’lerde uygulama çıktısının hastanenin resmî idari onayı olmadığı notu görünür. Published revision değiştirilemez; export yalnızca okur.
- Next.js same-origin proxy yalnız PDF export GET yolunu allowlist’e alır ve `application/pdf` response’unu byte-for-byte geçirir. UI revision seçicisi, A4/A3 ve detail/matrix seçenekleri ile download sunar.
- Prisma migration gerekmez.

## Doğrulama

- Unit: timezone/overnight biçimleme, sayfa boyutu/yönü, Türkçe metin gömme, toplam ve kişi başı sayaç, temporary footnote ve resmî onay notu.
- API integration: OWNER/SCHEDULER export erişimi; VIEWER/başka workspace reddi; revision ID’ye bağlı çıktı; audit/outbox; published revision değişmezliği.
- Web server tests: allowlisted proxy path, unsupported route denial, PDF content type ve byte koruması.
- E2E: ekrandan seçili revision, paper/layout seçenekleriyle PDF indirme; içerik fixture marker’larını doğrulama; unauthorized session yönlendirme/hata davranışı.
