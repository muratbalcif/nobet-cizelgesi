# F4-09 — KVKK, mahremiyet ve erişim güvenliği kabul raporu

**Tarih:** 2026-10-30  
**Karar:** PARTIAL / pilot ve production hukuk-güvenlik kapısı açık  
**Kaynak dal:** `feat/healthcare-mvp-foundation`

**Güncel mevzuat kontrolü (30.10.2026):** Resmî KVKK kaynaklarında 18.02.2026 tarihli 2026/347 İlke Kararı, 2025 tarihli özel nitelikli veri rehberi, ilgili kişi başvurularındaki 30 günlük cevap süresi ve silme/imha Yönetmeliği kontrol edildi. Bunların taslaklara eklenmesi hukuki onay veya uygunluk belgesi değildir.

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

## Test prosedürü ve 30.10.2026 doğrulama sonucu

Testler gerçek veri içermeyen, loopback'te oluşturulmuş izole PostgreSQL/Redis örneklerinde çalıştırıldı; development DB/55434 kullanılmadı. `nobet_f409_privacy` veritabanına 24 migration uygulandı.

Hedefli test komutu:
```bash
node --test apps/api/test/privacy-access-domain.test.cjs apps/api/test/tenant-rbac.integration.test.cjs apps/api/test/schedule-export.integration.test.cjs
```
Sonuç: **6/6 geçti**. OWNER/SCHEDULER/VIEWER rolleri, başka tenant, kapatılmış üyelik, forged body rolü ve export izni sınırları test edildi. `tenant-rbac.integration.test.cjs` test temizliği, workspace silinmeden önce varsayılan Department kayıtlarını kaldıracak şekilde düzeltildi.

Node 22 ile API build başarılı.

Tam API integration suite izole test DB'sinde çalıştırıldı:
```bash
npm run test:integration --workspace @nobet/api
```
Sonuç (tenant testinin temizlik düzeltmesinden önceki geçerli tam koşum): **31/45 geçti, 14 başarısız**. Çıktıda audit/outbox testi workspace olayının yeni `defaultDepartmentId` alanını beklemiyor ve Organization'ı bağlı Department'tan önce silmeye çalışıyordu. Tenant/RBAC testi temizliği sonradan düzeltildi ve hedefli alt küme 6/6 geçti. Düzeltme sonrası başlatılan ikinci tam koşum solver E2E ile aynı Redis kuyruğunu paylaştığından sonuçları güvenilir değil; **tam suite düzeltmeden sonra ayrı Redis ile yeniden çalıştırılmalı**. Tüm API integration sonucu hâlâ doğrulanmış değil.

**DİKKAT:** Integration suite cleanup yapar; geliştirme veya üretim veritabanında çalıştırmayın. Gerçek kişi verisi içeren DB'de test gerçekleştirmeyin.

## Kabul kriterleri / durum
| Gereklilik | Durum | Eksik |
|---|---|---|
| Veri envanteri ve erişim matrisi | DOCUMENTED | Hukuki sebep, alıcı, süre, altyapı teyidi |
| Veri sorumlusu/işleyen | DRAFT | Müşteri bazlı sözleşme/hukuk onayı |
| Aydınlatma ve DPA | DRAFT | Boş alanların doldurulması ve yayımlama onayı |
| DSR / ihlal prosedürü | DOCUMENTED | Tatbikat, vaka sahibi, resmi başvuru/bildirim kanalı |
| Domain RBAC negatif test | PASSED | Synthetic unit test 3/3; hedefli API/RBAC testleri dahil 6/6 |
| Gerçek API ve export tenant/role izolasyonu | PASSED (targeted) | Hedefli test 6/6; tam integration suite kırmızı |
| Worker tenant izolasyonu | PASSED (synthetic) | PostgreSQL + Redis + Python worker solver E2E 2/2; tenant snapshot bağlamı ve şifreli snapshot içeriğinde ad bulunmaması kontrol edildi |
| Audit/outbox integrity ve erişim minimizasyonu | PARTIAL | Tam suite içinde eski event payload assertion ve Department cleanup hatası; audit read-access testi yok |
| Rol bazlı veri minimizasyonu | GAP | VIEWER isim ve geçici personel görünürlüğü için karar |
| Silme/anonimleştirme/retention | DOCUMENTED POLICY ONLY | Kurum saklama politikası, DSR workflow, yedekler ve published/audit çözümü |
| Log redaction | PARTIAL | F4-07 JSON allowlist mevcut; proxy/APM/error tracking/support kanallarının tamamında uçtan uca tarama yok |
| ADR-009 sınırı | EXISTING CODE | Dış birim etiketi ve displayName minimizasyon kararı |

## Pilot öncesi blokajlar
1. Hukuk danışmanı aydınlatma, DPA, özel nitelikli veri ve saklama/aktarım mekanizmasını onaylamalı.
2. VIEWER kullanıcılarının personel adı / geçici personel kimliği ve izin türü görünürlüğüne kurum kararı verilerek gerekirse DTO alan bazlı sınırlanmalı.
3. Access log, APM, error monitoring ve worker process üzerinden gerçek PII/token redaction testi tamamlanmalı.
4. Testlerin CI/yerel temiz ortamda geçtiği kanıtlanmalı; workspace ve role E2E matrisi tamamlansın.
5. Published revision, audit/outbox ve yedeklerin silme/anonimleştirme planı hukuki karara bağlansın.
6. Tam API integration suite'teki başarısızlıklar düzeltilip CI'da yeşil kanıt alınsın; workspace event payload ve default-department temizliği dahil.

## Resmî kaynaklar
- KVKK aydınlatma: https://www.kvkk.gov.tr/Icerik/2033/Aydinlatma-Yukumlulugu-
- Aydınlatma yükümlülüğü duyurusu: https://www.kvkk.gov.tr/Icerik/6765/AYDINLATMA-YUKUMLULUGUNUN-YERINE-GETIRILMESI-HAKKINDA-KAMUOYU-DUYURUSU
- Veri sorumlusu / veri işleyen: https://www.kvkk.gov.tr/Icerik/6874/2020-71
- Özel nitelikli veriler: https://www.kvkk.gov.tr/Icerik/8183/Ozel-Nitelikli-Kisisel-Verilerin-Islenmesine-Iliskin-Rehber
- Veri ihlal bildirimi: https://www.kvkk.gov.tr/Icerik/8595/kamuoyu-duyurusu
- 2026/347 İlke Kararı (aydınlatma ve açık rıza ayrı metin): https://www.kvkk.gov.tr/Icerik/8710/veri-sorumlulari-tarafindan-acik-riza-ve-aydinlatma-metinlerinin-ayri-ayri-duzenlenmesi-gerektigi-hakkinda-kisisel-verileri-koruma-kurulunun-18-02-2026-tarihli-ve-2026-347-sayili-ilke-kararina-iliskin-kamuoyu-duyurusu
- İlgili kişi başvurusu (en geç 30 gün): https://www.kvkk.gov.tr/Icerik/2046/Ilgili-Kisiler-Tarafindan-Yapilan-Basvurularin-Cevaplanmasi-Yukumlulugu
- Silme/yok etme/anonimleştirme Yönetmeliği: https://www.kvkk.gov.tr/Icerik/5441/KISISEL-VERILERIN-SILINMESI-YOK-EDILMESI-VEYA-ANONIM-HALE-GETIRILMESI-HAKKINDA-YONETMELIK
