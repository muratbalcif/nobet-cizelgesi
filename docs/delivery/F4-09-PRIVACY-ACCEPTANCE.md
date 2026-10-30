# F4-09 — KVKK, mahremiyet ve erişim güvenliği kabul raporu

**Tarih:** 2026-10-30  
**Karar:** PARTIAL / pilot ve production hukuk-güvenlik kapısı açık  
**Kaynak dal:** `feat/healthcare-mvp-foundation`

## Eklenen teslimler
1. `docs/compliance/F4-09-DATA-INVENTORY-AND-ACCESS.md`: veri kategorileri, controller/ORM kanıtları, rol matrisi ve privacy gap analizi.
2. `docs/compliance/F4-09-LEGAL-DRAFTS.md`: veri sorumlusu/işleyen değerlendirmesi, henüz doldurulmamış aydınlatma metni ve DPA hüküm taslağı.
3. `docs/operations/F4-09-PRIVACY-INCIDENT-AND-DSR.md`: ilgili kişi talepleri, ihlal müdahalesi, erişim güvenliği ve log allowlist.
4. `apps/api/test/privacy-access-domain.test.cjs`: saf RBAC/tenant inaktif üyelik, VIEWER ve SCHEDULER negatif senaryoları.

## Kanıtlı mevcut kod davranışı
- `WorkspaceAccessService.authorize` aktif üyeliği, tenant kimliğini ve rol iznini kontrol eder.
- `ScheduleExportController` PDF/XLSX için `schedule:export`, published summary için `schedule:read` gerektirir; çıktıda cache kapalı ve nosniff.
- `PrismaScheduleExportSnapshotQuery` schedule, revision, employee ve temporary staffing filtrelerinde workspaceId/organizationId kullanır.
- `PrismaScheduleExportAudit.record` fileSha256, fileBytes, format, revisionVersion gibi metaveri kaydeder; PDF/XLSX gövdesini kaydetmez.
- `TemporaryStaffingController` people read için `schedule:read` kullanır: **VIEWER dış görevlendirme adlarını okuyabilir.**
- `PublishedRosterService.summary` VIEWER dahil `schedule:read` sahiplerine personel isimlerini verir. Bu görünürlük modelinin kurumsal veri minimizasyonu açısından onaylanması gerekir.
- Mevcut F3-12 teslim raporu 42 API entegrasyon / 33 Playwright / 41 Python testi geçtiğini **önceki yerel çalışma olarak raporlar**; F4-09 başlığı altında yeni temiz koşum kanıtı değildir.

## Yeni test çalıştırma prosedürü
Kaynak kodun bulunduğu ortamda Node 22, Prisma Client generate ve API build sonrasında:
```bash
npm ci
npm run build --workspace @nobet/api
node --test apps/api/test/privacy-access-domain.test.cjs
```
İzole/silinebilir, migration uygulanmış yerel PostgreSQL test DB ve Redis ile:
```bash
export DATABASE_URL='postgresql://nobet:localdev@127.0.0.1:55434/nobet_test?schema=public'
npm run test:integration --workspace @nobet/api
```
**DİKKAT:** Integration suite cleanup yapar; geliştirme veya üretim veritabanında çalıştırmayın. Gerçek kişi verisi içeren DB'de test gerçekleştirmeyin.

## Kabul kriterleri / durum
| Gereklilik | Durum | Eksik |
|---|---|---|
| Veri envanteri ve erişim matrisi | DOCUMENTED | Hukuki sebep, alıcı, süre, altyapı teyidi |
| Veri sorumlusu/işleyen | DRAFT | Müşteri bazlı sözleşme/hukuk onayı |
| Aydınlatma ve DPA | DRAFT | Boş alanların doldurulması ve yayımlama onayı |
| DSR / ihlal prosedürü | DOCUMENTED | Tatbikat, sahiplik, bildirim kanalı |
| Domain RBAC negatif test | CODED, NOT RUN | Node 22 üzerinde gerçek koşum |
| Gerçek API, export, worker ve audit izolasyonu | PARTIAL | Temiz izole DB E2E ve otomatik mahremiyet taraması |
| Rol bazlı veri minimizasyonu | GAP | VIEWER isim ve geçici personel görünürlüğü için karar |
| Silme/anonimleştirme/retention | DOCUMENTED POLICY ONLY | Kurum saklama politikası, DSR workflow, yedekler ve published/audit çözümü |
| Log redaction | GUIDANCE ONLY | Nginx/Next/Nest/BullMQ/APM teknik kontrolleri ve negatif test |
| ADR-009 sınırı | EXISTING CODE | Dış birim etiketi ve displayName minimizasyon kararı |

## Pilot öncesi blokajlar
1. Hukuk danışmanı aydınlatma, DPA, özel nitelikli veri ve saklama/aktarım mekanizmasını onaylamalı.
2. VIEWER kullanıcılarının personel adı / geçici personel kimliği ve izin türü görünürlüğüne kurum kararı verilerek gerekirse DTO alan bazlı sınırlanmalı.
3. Access log, APM, error monitoring ve worker process üzerinden gerçek PII/token redaction testi tamamlanmalı.
4. Testlerin CI/yerel temiz ortamda geçtiği kanıtlanmalı; workspace ve role E2E matrisi tamamlansın.
5. Published revision, audit/outbox ve yedeklerin silme/anonimleştirme planı hukuki karara bağlansın.

## Resmî kaynaklar
- KVKK aydınlatma: https://www.kvkk.gov.tr/Icerik/2033/Aydinlatma-Yukumlulugu-
- Aydınlatma yükümlülüğü duyurusu: https://www.kvkk.gov.tr/Icerik/6765/AYDINLATMA-YUKUMLULUGUNUN-YERINE-GETIRILMESI-HAKKINDA-KAMUOYU-DUYURUSU
- Veri sorumlusu / veri işleyen: https://www.kvkk.gov.tr/Icerik/6874/2020-71
- Özel nitelikli veriler: https://www.kvkk.gov.tr/Icerik/8183/Ozel-Nitelikli-Kisisel-Verilerin-Islenmesine-Iliskin-Rehber
- Veri ihlal bildirimi: https://www.kvkk.gov.tr/Icerik/8595/kamuoyu-duyurusu
