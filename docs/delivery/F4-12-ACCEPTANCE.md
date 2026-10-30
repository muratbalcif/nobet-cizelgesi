# F4-12 — Production readiness ve release kabulü

**Tarih:** 2026-10-30 (Europe/Istanbul)  
**Repository / dal:** `muratbalcif/nobet-cizelgesi` / `feat/healthcare-mvp-foundation`  
**İncelenen HEAD:** `1660adaf1b84f262475d4d0805bc7e324ffe8350`  
**Karar: NO-GO — production/pilot release kabul edilmedi.**

Bu rapor, yalnız mevcut dosya, komut ve test çıktılarının doğruladığı durumu kaydeder. Başarısız, atlanan veya eski commit üzerinde çalışmış kontroller “tamamlandı” sayılmamıştır. Bu denetimde geliştirme DB’si `127.0.0.1:55434` ve çalışan kullanıcı verileri değiştirilmedi; reset, drop, `db push`, `migrate reset`, restore veya published revision güncellemesi yapılmadı.

## Yönetici özeti

Geçerli HEAD üzerinde şu yerel kontroller başarılı oldu: API/web typecheck ve build, API unit (185/185), web unit (79/79), solver Python unit/contract/property (41/41), migration checker unit (4/4), Clean Architecture boundary taraması, Docker Compose konfigürasyon ve production Compose politika kontrolü. `npm audit` kritik/high bildirim vermedi fakat **11 moderate ve 2 low** bildirim var.

Geçerli HEAD Playwright koşusu **39 testten 26 geçti, 13 başarısız oldu**. Gerçek API/PostgreSQL/Redis integration suite, güncel 25 migration’a karşı migrate deploy/drift, bu commit’te temiz staging deploy, 100-personel performans koşusu, yedek geri yükleme/kesinti kurtarma, Trivy image scan ve secret scan doğrulanmadı. GitHub Actions commit/run sorgusunda HEAD için workflow koşusu ve status check görünmedi. Dolayısıyla kabul kriterlerindeki zorunlu test, migration, staging ve restore kapıları geçilmiş değildir.

## Çalışma ortamı ve yöntem

| Alan | Bu denetimde gözlenen değer |
|---|---|
| HEAD | `1660adaf1b84f262475d4d0805bc7e324ffe8350` |
| Node | `v22.23.4` (komutlarda PATH’e eklendi) |
| npm | `11.20.0` |
| Python | `3.12.3`; solver testleri `apps/solver/.venv/bin/python` ile |
| Docker Engine / Compose | `29.7.2` / `v5.4.0` |
| PostgreSQL / Redis | Docker’da mevcut geliştirme servisleri `55434` / `56379`; testlerde kullanılmadı |
| Staging giriş bilgileri | Provision edilmiş uzak host, staging secrets, TLS/Basic Auth dosyaları bu çalışmada mevcut değildi |
| Disk | Yerel workspace filesystem’de `1.1 GiB` boş alan; depolama %100 dolu raporlandı |

Bağımlılıklar mevcut checkout’ta yüklüydü. Bu görevde `npm ci` ile temiz kurulum yapılmadı. Önceki Docker staging imajları 2026-10-29 tarihinde yaratılmıştı; F4-11 kodunu ve mevcut 25 migration’ı içerdiği kanıtlanmadığı için yeniden kullanılmadı. Docker build veya container start yapılmadı.

## F4-01–F4-11 kabul kanıtı

| Faz | Kanıt / mevcut sonuç | F4-12 durumu |
|---|---|---|
| F4-01 Migration uyumluluğu | [F4-01 raporu](../operations/F4-01-MIGRATION-COMPATIBILITY.md), 2026-10-30 tarihinde geliştirme DB’sinde salt-okunur checksum/index/duplicate incelemesi ve öncesi pg_dump hash’i kaydetmiş. Bilinen tarihsel checksum çifti ve unique index incelemesi o tarihte geçmiş; mevcut denetimde bu DB’ye yazılmadı. Şimdiki repository’de **25 migration** var. F4-03’ün eski staging kaydı yalnız 23 migration deploy etti. | PARTIAL — güncel HEAD için temiz ve upgrade deploy, drift, FK/index ve preflight DB doğrulaması yok. Eski DB incelemesi son iki migration’ı kanıtlamaz. |
| F4-02 Güvenlik / bağımlılıklar | [F4-02 raporu](../operations/F4-02-SECURITY.md) daha önceki test kayıtlarını içerir. Bu görevde `npm audit --audit-level=high` geçti: **0 critical, 0 high, 11 moderate, 2 low**. `npm audit signatures`: **586 paket imza doğrulandı; 69 attestation**. | PARTIAL — bilinen moderate/low bulgular, güncel container scan ve uygulama security E2E blokları kapanmadı. |
| F4-03 Staging | [F4-03 planı ve tarihli kayıt](../superpowers/plans/2026-10-30-f4-03-staging-environment.md): daha önce yerel disposable staging’de 23 migration, API/worker/web/ingress health ve sentetik smoke kaydedilmiş. | NOT ACCEPTED FOR THIS HEAD — tarihli staging imajı/DB mevcut HEAD’e ait değil; deploy tekrar edilmedi. Dış pilot hostu ve secret’lar yok. |
| F4-04 Production Docker | Bu görevde staging ve production Compose `config --quiet` geçti; `npm run docker:production:check` 7 servis için private data ports, health/resource/read-only/persistence policy kontrolünü geçti. | PARTIAL — mevcut commit’e ait image build, scan, startup ve restart/persistence smoke yok. Önceki build denemesi disk/BuildKit hatası bildirmişti. |
| F4-05 | `docs` ve son commit geçmişinde F4-05 kabul/kanıt dosyası bulunamadı. | UNKNOWN — kapsam ve tamamlanma kanıtı bulunamadı; görev tamamlandı kabul edilmedi. |
| F4-06 Sağlık kurumu pilotu | [F4-06 test raporu](../pilot/F4-06-TEST-RESULTS.md): sentetik senaryolarla eski koşumda solver E2E 2/2 ve ilgili web akışı 17/17 geçmiş; tam API integration 31/45, 14 hata ile kırmızı kalmış. | PARTIAL — API integration hâlâ yeşil kabul edilemez; bu görevde yeniden çalıştırılmadı. |
| F4-07 Observability/performance | [F4-07 raporu](../operations/F4-07-OBSERVABILITY.md) ve [ölçüm JSON’u](../operations/F4-07-performance.json): sentetik 20/50-personel geçmiş ölçümleri var. 50 personelde solver p95 20,481 ms, BullMQ queue-delay p95 30,747 ms, E2E p95 50,609 ms; queue p95 30 sn alarmını aşmış. | PARTIAL / RISK — ölçümler eski, küçük örneklem/yerel makine; 100-personel ölçümü yok. Kuyruk alarm eşiği aşımı operasyonel risk. |
| F4-08 Backup/DR | [F4-08 runbook](../operations/F4-08-BACKUP-RESTORE-DR.md), kod ve tatbikat prosedürü var. Belge gerçek yedek, offsite kopya, schedule/PITR, çalıştırılmış restore veya Redis kesinti tatbikatı olmadığını açıkça kaydediyor. | BLOCKED — backup restore, rollback ve recovery kabul kriterleri karşılanmadı. |
| F4-09 KVKK/mahremiyet | [F4-09 kabul raporu](./F4-09-PRIVACY-ACCEPTANCE.md) ve compliance/incident taslakları: veri envanteri ve bazı tenant/RBAC testleri mevcut; belge PARTIAL kararında. Hukuki metinler taslak; VIEWER veri minimizasyonu, tüm log kanalları ve saklama/DSR kararları açık. | BLOCKED — hukuk/kurum onayı ve uçtan uca mahremiyet doğrulaması yok. Uygunluk iddiası yapılmıyor. |
| F4-10 | `docs` ve son commit geçmişinde F4-10 kabul/kanıt dosyası bulunamadı. | UNKNOWN — kapsam ve tamamlanma kanıtı bulunamadı; görev tamamlandı kabul edilmedi. |
| F4-11 Subscription/tenant quota | Son commit’lerde F4-11 kod ve `billing-domain`, `billing-quota-domain`, `billing.integration` test dosyaları var. Bu görevde unit suite billing domain/quota testleri dahil geçti. | PARTIAL — gerçek PostgreSQL subscription/quota integration bu commit’te çalıştırılmadı; kabul raporu yok. |

F4-05 ve F4-10 için bu repo snapshot’ında rapor/test kanıtı bulunmaması, mutlaka hiç geliştirilmedikleri anlamına gelmez; release kabulü için kanıt yetersizdir.

## Bu görevde çalıştırılan komutlar ve gerçek sonuçlar

| Komut | Sonuç ve kapsam |
|---|---|
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run check:boundaries` | PASS — 143 TypeScript dosyası tarandı. |
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run typecheck && PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run build` | PASS — API TypeScript ve Nest build; Prisma Client v6.12.0 üretildi. |
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run typecheck:web && PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run build:web` | PASS — Next.js 16.4.3 production build ve TypeScript; 18 statik sayfa üretildi. |
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run test:unit` | PASS — API saf domain/unit suite **185 passed, 0 failed**. |
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run test:web:unit` | PASS — Web unit suite **79 passed, 0 failed**. |
| `cd apps/solver && .venv/bin/python -m unittest discover -s tests -v` | PASS — solver/contract/property suite **41 tests**, Python 3.12.3. Sentetik 10/20/50-personel hard-rule senaryoları kapsamda. |
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run db:test-integrity` | PASS — migration checker’ın 4 unit senaryosu geçti; bu gerçek DB migration uygulaması değildir. |
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run db:preflight` | **NOT RUN / BLOCKED** — `DATABASE_URL is required`; kontrol DB değişikliği yapmadan çıktı. |
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run db:check-integrity` | NOT RUN — aynı güvenli zincir preflight’ta durduğu için DB checker’a geçilmedi; DB URL sağlanmadı. |
| `docker compose --env-file infra/staging/.env.staging.example -f infra/staging/compose.yaml config --quiet` ve `docker compose --env-file infra/production/.env.production.example -f infra/production/compose.yaml config --quiet` | PASS — Compose YAML/env yapısı render edildi; servis başlatılmadı, örnek secret’lar gerçek credential değildir. |
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run docker:production:check` | PASS — statik production Compose politika denetimi, 7 servis. Image build/start doğrulamaz. |
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm audit --audit-level=high` | PASS eşiği: 0 high / 0 critical; audit raporunda 11 moderate / 2 low bulundu. |
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm audit signatures` | PASS — 586 imza, 69 provenance attestation doğrulandı. |
| `PATH=/Users/muratbalci/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin:$PATH npm run test:e2e --workspace @nobet/web` | **FAIL — 39 total, 26 passed, 13 failed**, Playwright Chromium. Rule settings E2E’de “Hafta sonu dengesi” locator eşleşmedi; takvim fixture’larında personel/atama beklenen kartlarda bulunmadı; bunun ardından preview/drag/stale-edit senaryoları da başarısız oldu. Bu E2E, mock API ile UI kapsamıdır; gerçek staging/API testi değildir. |
| `cd apps/solver && .venv/bin/python -m pip_audit -r requirements.lock` | NOT AVAILABLE — `.venv` içinde `pip_audit` modülü yok. `pip-audit` komutu da kurulu değil; Python advisory taraması bu görevde doğrulanmadı. |

Bir ilk Python test çağrısı repo kökünden yapıldığında import yolu yanlış olduğu için 6 loader hatası verdi; doğru çalışma dizininden tekrar koşturulan yukarıdaki 41 test başarılıdır. Sonuç tablosunda yalnız doğru invocation test kanıtı olarak sayılmıştır.

## Staging, rol/tenant, lifecycle ve export kabulü

- Güncel HEAD için API `/v1/health/ready`, Web `/api/health/ready`, worker, Python solver ve ingress birlikte çalışan clean staging deploy **yapılmadı**. Host-side `docker compose config` geçmesi canlı sağlık kontrolü değildir. Daha önceki F4-03 yerel smoke sonucu tarihli tarihsel kanıttır, bu HEAD’i kabul ettirmez.
- E2E lifecycle (Workspace → Personel → Vardiya → Kural → Generate → Validate → Publish → PDF/XLSX) için F4-06 ve F3-12’den eski sentetik koşum kayıtları vardır; bu denetimde güncel API/DB stack üzerinde tekrar çalıştırılmadı. Web Playwright’ın güncel mock run’ı 13 hata verdi.
- OWNER/SCHEDULER/VIEWER ve foreign workspace için F4-09 targeted test raporu daha önce 6/6; F4-06 raporu foreign workspace/export ve SCHEDULER/VIEWER senaryoları içeriyor. Güncel HEAD’de gerçek PostgreSQL/API role matrix koşulmadı.
- ADR-009 `UNVERIFIED_EXTERNAL` uyarısı kod, test ve eski export E2E kanıtlarında görünür; diğer birimin kaynağı, onayı, yetkinlikleri ve çizelge çakışmaları otomatik doğrulanmaz. Cross-unit mahremiyet sınırının güncel tam stack üzerinden tekrar testi yok.
- Uygulama içinde “Publish” durumu, hastanenin resmî idari onayı olarak yorumlanmamalıdır.

## Migration, rollback, restore ve kesinti kurtarma

- Bu checkout’ta **25** Prisma migration klasörü var. F4-01 geçmiş DB checksum/index incelemesi ve F4-03’te 23 migration’a kadar eski staging deploy kanıtı, son F4-11 migration değişikliklerini doğrulamaz.
- Bu görevde güncel şemaya `migrate deploy`, `migrate status`, schema drift diff, FK/unique-index readback veya önceden uygulanmış bir DB’den upgrade **çalıştırılmadı**; güvenli test DATABASE_URL verilmedi. Geliştirme DB’sine bağlanmamak bilinçli tercihti.
- Migration checker saf unit testleri geçmiş olsa da DB’ye karşı migration acceptance geçmedi. Uygulanmış migration SQL’ini geriye dönük düzenleme veya DB geçmişini elle değiştirme yapılmadı.
- Gerçek/izole pg_dump restore, published revision/assignment/audit/outbox bütünlüğü karşılaştırması, uygulama+worker işlev smoke’u, rollback/forward-compatibility ve PostgreSQL/Redis kesinti/tekrar kuyruğa alma tatbikatı çalıştırılmadı. [F4-08 runbook](../operations/F4-08-BACKUP-RESTORE-DR.md) de bunları açık kalem sayıyor. DDL rollback otomatik değildir; üretim DB’sinde rollback komutu denenmemiştir.

## Güvenlik, CI ve mahremiyet kapıları

- `.github/workflows/quality.yml` Node/Prisma build/unit, Playwright, PostgreSQL integration, solver contract, `npm audit --audit-level=high`, `pip-audit`, Trivy image taramaları ve migration/drift adımlarını tanımlıyor. Bu workflow dosyasının bulunması, branch protection veya son koşumun yeşil olduğunu kanıtlamaz.
- GitHub entegrasyon sorgusu HEAD `1660adaf…` için **workflow run döndürmedi**; combined status `statuses: []`. Bu denetim tarihinde current HEAD CI yeşil kanıtı yoktur. Protected branch’de hangi check’lerin required olduğu da doğrulanamadı.
- `.github/workflows/quality.yml` production Trivy adımlarında sabit `sha-REPLACE_WITH_FULL_COMMIT` GHCR image-ref değerleri görünüyor; pipeline bunların gerçek, erişilebilir immutable image tag’i olduğunu kanıtlamıyor. Bu scan step’lerinin local build image’larına bağlandığını veya publish edilmiş image’ı çözümlediğini güncel run ile doğrulamak gerekir. CI başarılı sayılmadan önce bu akış kontrol edilmeli.
- Bu repo workflow’unda gitleaks/TruffleHog/dedicated secret scanning adımı bulunmadı. Yerel ortamda `gitleaks`, `trivy`, `pip-audit` kurulu değildi; güncel container ve secret scan gerçek sonucu yoktur. `npm audit signatures` secret taraması yerine geçmez.
- `npm audit` high eşiğinde geçse de moderate/low bulgular görünür ve F4-02 bunların bir kısmını major Nest geçişine bağlı istisna olarak kaydetmiş. Sonuç “hiç açık yok” veya “güvenli onay” değildir.
- KVKK envanter, erişim matrisi, olay/DSR prosedürü ve metin taslakları mevcut; hukuki danışman/kurum onayı, saklama süreleri, rol bazlı isim/izin görünürlüğü, log/APM kanallarının uçtan uca PII taraması ve DSR/incident tatbikatı eksik. Hukuki uygunluk garantisi verilmez.

## Performans ve kapasite

[F4-07 ölçüm dosyası](../operations/F4-07-performance.json) sentetik, önceki yerel koşum verisi olarak referans alınabilir:

| Ölçek | Önceki kanıt | F4-12 yeniden ölçümü |
|---|---|---|
| 20 kişi / 30 gün / 90 vardiya | Tek örnek 30.5 sn solver; karma ölçümlerde de var. | Çalıştırılmadı |
| 50 kişi / 31 gün / 93 vardiya | 3 örnek; solver p95 20.481 sn, queue-delay p95 30.747 sn, end-to-end p95 50.609 sn; peak RSS 198.03 MB (karma 9-process set). | Çalıştırılmadı |
| 100 kişi | Solver E2E fixture’ında 100-personel ölçeği yok; 100 sayısı yalnız worker `runBatch` parametresi gibi başka yerde geçiyor. | Kanıt yok |

50 kişilik geçmiş queue-delay p95, tanımlı 30 sn alarm eşiğini aşmıştır. Bu performans pilot/production SLA’sı değildir; 100 kişi ölçeği doğrulanmadan release kapasitesi kabul edilemez.

## Açık engeller ve release öncesi tamamlanacaklar

1. **Kırmızı Playwright E2E:** 13 başarısız senaryonun uygulama/fixture nedenlerini düzelt; Playwright tam suite’i ve kritik auth/tenant/rule/calendar/export senaryolarını yeniden geçir.
2. **Temiz güncel staging:** Bu commit için güncel 25 migration ile sıfırdan izole PostgreSQL/Redis, build edilmiş güncel API/worker/web/solver imajı, ingress, readiness ve sentetik seed/smoke çıktısını sakla. Uzak staging’in TLS, Basic Auth/IP allowlist, noindex ve secrets ayrımını ayrıca kanıtla.
3. **Temiz ve yükseltme DB tatbikatı:** Boş DB’de güncel migration deploy; F4-01 checksum/duplicate/FK/index guard; yedek kopyasından mevcut şemaya upgrade; schema drift diff; row count ve published revision/audit/outbox referans kıyasını raporla. Gerçek geliştirme/production DB’sini test hedefi yapma.
4. **Gerçek DR kanıtı:** Encrypted backup, ayrı lokasyon kopyası, key erişimi, izole restore, uygulama/worker smoke, ölçülen RPO/RTO; Redis/BullMQ restart, duplicate delivery, stale revision ve idempotent retry. Restore/rollback onayı operasyon sorumlusu ile kaydedilsin.
5. **Güvenlik taraması:** Git history/working tree secret scan ekle ve çalıştır; Node/Python/container scan sonuçlarını artifacts olarak sakla. Moderate istisnalara advisory, exploitability, owner, mitigation, expiry ekle. OWNER/SCHEDULER/VIEWER + foreign workspace gerçek API/E2E matrisini tekrar çalıştır.
6. **Mahremiyet onayı:** Hukuk ve veri sorumlusu aydınlatma/DPA, amaç/hukuki sebep, retention, DSR/backup ve VIEWER veri alanlarını onaylasın; incident ve log redaction tatbikatı sonuçlansın.
7. **Kapasite:** Aynı staging kaynak limiti ve concurrency’de 20/50/100 personel, queue p95, solver p95, end-to-end, CPU/RSS, retry ve iki tenant fairness ölçümleri kaydedilsin. 50-personel queue alarm aşımına aksiyon belirle.
8. **Release governance:** Güncel GitHub Actions tüm zorunlu job’ları başarılı; branch protection required checks doğrulanmış; F4-05/F4-10 kapsam/kabul kanıtı bulunmuş veya açıkça kapsam dışı kararı verilmiş; release notes, rollback ve incident owner onaylanmış olmalı.

## Go / No-Go kararı

**NO-GO.** Üretime veya hastane pilotuna geçiş önerilmez. En az üç doğrudan kabul engeli var: güncel web E2E suite kırmızı; güncel staging/API/DB/solver zinciri ve 25 migration uygulanmamış; backup restore/rollback/recovery tatbikatı kanıtı yok. Buna ek olarak 100-personel kapasitesi, secret scanning, güncel CI sonucu/branch protection ve KVKK/hukuk onayı eksik. Bu rapor production deploy yapmamıştır ve hiçbir published revision’ı değiştirmemiştir.

## Değişiklikler

- Eklendi: `docs/delivery/F4-12-ACCEPTANCE.md`.
- Test/derleme komutları dışında kaynak kodu, migration, staging verisi veya production yapılandırması değiştirilmedi.
- Commit oluşturulmadı.
