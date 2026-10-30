# F4-08 — Yedekleme, geri yükleme ve felaket kurtarma

**Durum:** Uygulama aracı ve izole doğrulama prosedürü eklendi; gerçek bir veritabanı yedeği, cron/sistem zamanlayıcısı, uzak depolama, PITR ve çalıştırılmış restore kanıtı **henüz yok**. Bu belgenin varlığı release kabulü değildir.

## Kapsam ve risk sınırı

- `infra/production/compose.yaml`: `production_postgres_data` kalıcı PostgreSQL 16 volume; `production_redis_data` Redis 7 volume; Redis AOF `appendonly yes`, `appendfsync everysec`, `noeviction`. AOF tek başına PostgreSQL tutarlı kurtarma noktası veya yedek değildir.
- Published revision pointer `Schedule.currentPublishedRevisionId`, `ScheduleRevision`, `ShiftInstance`, `Assignment`, `AuditEvent`, `OutboxEvent`, `GenerationJob` ve `SolverInputSnapshot` ilişkileri aynı PostgreSQL mantıksal yedeğine girer.
- Yedek içerisindeki kişi/ad, izin/mazeret, atama ve olası hassas snapshot içerikleri nedeniyle **yedek kişisel veridir**. Yalnızca yetkili operatör erişimi, şifreleme, gizli anahtar ayrılığı ve kontrollü imha uygulanmalıdır.
- `scripts/f4-backup-restore.py` yalnızca production Compose PostgreSQL servisinden **okuma amaçlı** `pg_dump` alır; `age` ile stream halinde şifreler. Asla düz SQL/dump dosyası saklamaz. **Geri yükleme sadece yepyeni, isimsiz, volumesüz, `--network none` PostgreSQL container'ında** çalışır. Hiçbir gerçek DB'ye restore komutu sağlamaz.

## Önerilen RPO / RTO (onay bekleyen planlama hedefleri)

| Mod | Taslak hedef | Gerçekte mevcut kapasite |
|---|---|---|
| Başlangıç pilotu | RPO en çok 24 saat, RTO en çok 4 saat | Saatlik/günlük schedule ve restore tatbikatı henüz kurulmadı; **kanıtlanmadı** |
| Kritik kurum | RPO en çok 15 dakika, RTO en çok 1 saat | `pg_dump` yeterli değildir; WAL archiving/PITR, replikasyon ve ayrı lokasyondan kurtarma tasarlanmalı |
| Redis/BullMQ | DB ve kuyruk ayrışmasını en aza indir; uçtan uca idempotent tekrar oynatım | AOF `everysec` son işlemleri kaybedebilir; tam queue consistency ispatlanmadı |

RPO kaybolabilecek son veri aralığı, RTO servisin işlevsel hale gelmesine kadar geçen süredir. PostgreSQL restore süresi tek başına RTO değildir. Gerçek servis/pilot ölçek ölçümleriyle onaylanmalıdır.

## Anahtar yönetimi ve yedekleme

Operatör makinesinde `docker`, `python3`, `age` kurulu olmalı. `age-keygen` ile ayrı, benzersiz anahtar çifti üret. **Özel anahtarı repository, backup dizini, Docker image, CI logları veya sunucunun aynı diskinde tutma**; onaylı secret manager/HSM ya da kontrol edilen offline kurtarma kasası kullan. Açık anahtar `age1...` ile başlar.

Üretim ortamı örnek değerleri doldurulmuş `infra/production/.env.production` dosyası `0600` olmalıdır. `age` public key operatörün kontrolündedir. Yedek hedefi tercihen şifreli, ayrı lokasyondaki, yazıldıktan sonra değiştirilemez (immutable/WORM) bir depoya kopyalanmalıdır.

**Aşağıdaki komutlar yalnızca operator tarafından bilinçli olarak gerçek production Compose servisi için çalıştırılabilir. Bu oturumda çalıştırılmamıştır.**

```bash
umask 077
mkdir -p /secure/nobet-backups
chmod 700 /secure/nobet-backups
python3 scripts/f4-backup-restore.py backup \
  --env-file infra/production/.env.production \
  --recipient 'age1REPLACE_WITH_PUBLIC_KEY' \
  --output-dir /secure/nobet-backups
```

Çıktı: `*.dump.age` şifreli backup ve `*.manifest.json` (timestamp, boyut, ciphertext SHA-256, süre, `verifiedRestore:false`). Manifestin `verifiedRestore` alanı yedekleme sonrası kendiliğinden true olmaz: restore tatbikat kanıtını ayrıca operatör kayıt sistemine yaz.

Her backup işleminden sonra dosya ve manifesti **atomik olarak** başka lokasyona transfer et; şifreleme anahtarı erişilebilirliği ve ikinci kopyanın byte/SHA-256 eşitliği doğrulanmalı. Dış depolama entegrasyonu bu görevde yazılmadı. Operatör denetim olayında `backupId`, timestamp, işlem kimliği, ciphertext SHA, hedef depo etiketi ve sonuç tutulmalı; DB içerikleri, personel adları ve anahtarlar loglanmamalı. Yerel manifest **uygulama audit tablosuna otomatik yazılmaz**; dış operatör audit hattı gereklidir.

### Periyodik çalışma

Önerilen ilk pilot zamanlaması: günde bir tam `pg_dump`, aynı gün ciphertext checksum doğrulaması, haftalık izole restore; aylık kurtarma tatbikatı. Saatlik RPO taahhüt edilmeden önce WAL/PITR altyapısı kurulmalı. Kullanıcı/operatör cron veya systemd timer'ı secret manager ve offsite upload ile birlikte kurmalıdır; uygulamanın içinde sihirli bir zamanlayıcı varmış gibi kabul etme.

Örnek cron yaklaşımı (ortam ve secret dosyaları uygun olduğunda) yalnız *tasarım* olarak: UTC 01:30'da backup, başarı sonrası bağımsız transfer, en son transfer sonunda monitoring. Başarısız transfer/yedekleme için çağrı/uyarı gerekir. Tek başına cron çıktısı yedek doğrulaması değildir.

## İzole restore tatbikatı

`restore-drill` mevcut/prod veritabanına **bağlanmaz**. Yeni, `--network none`, volume mount içermeyen ephemeral `postgres:16-alpine` konteyneri oluşturur, `age` stream çözmesini `pg_restore` ile yalnız `nobet_restore` içine aktarır ve şu kontrolleri yürütür:

1. Ciphertext checksum manifest ile aynı mı?
2. `pg_restore --exit-on-error` başarılı mı?
3. `Schedule.currentPublishedRevisionId` aynı tenant/schedule üzerindeki `PUBLISHED` revizyona işaret ediyor mu?
4. `Assignment` satırlarının revision, shift ve employee ilişkileri aynı tenant içinde mi?
5. `AuditEvent.eventId` ve `OutboxEvent.eventId` tekrar ediyor mu?

```bash
python3 scripts/f4-backup-restore.py restore-drill \
  --manifest /secure/nobet-backups/REPLACE.manifest.json \
  --identity /secure/secrets/backup-age-identity.txt
```

**Güvenlik:** Testteki PostgreSQL container işlem sonunda `docker rm --force` ile yok edilir. Bu test **gerçek kişisel veri içeren bir production yedeğiyle ortak/CI ortamında yapılmamalı**; yalnız yetkili, şifreli, erişimi izole operasyon hostunda uygulanmalıdır. CI geliştirme testi yalnızca sahte veri taşıyan bağımsız test DB'siyle yapılmalıdır. Herhangi bir sistemde kurtarılan satırları veya PDF/XLSX'i stdout'a basma.

**Kanıt kaydı:** Restore test günü, ciphertext hash, uygulama/migration sürümü, PostgreSQL image digest, elapsedSeconds, kontrol kodu, testi yapan operatör ve onay saklanır. Aynı gün restore testinden sonra işlevsel API/worker smoke ölçülmediyse RTO başarılı ilan edilmez.

## Redis / BullMQ kesintisi ve kurtarma

- Redis AOF her saniye fsync eder; işlem kaybı mümkündür. Queue mesajı ile PostgreSQL `GenerationJob` ve `OutboxEvent` tek bir ACID transaction değildir.
- Restart öncesi yeni generation isteklerini kapat, mevcut workerları drain et; `GenerationJob` durumunu ve outbox pending/processing/dead-letter durumunu kayda geçir. Redis/worker yeniden başladıktan sonra stalled jobs ve lease/lock expired kayıtlar için **mevcut** idempotency ve snapshot-hash doğrulamasıyla kontrollü retry/reconciliation yap.
- PostgreSQL restore edildiğinde daha yeni Redis AOF'u otomatik bağlama. Redis'i ayrı, disposable ortamda incele; kuyrukta DB'de bulunmayan job/revision olabilir. Aynı işlemi iki kez yayımlama veya audit/outbox kaydını sessizce çoğaltma. İki kaynağın birlikte belirli bir anda geri dönebileceğini varsayma.
- Test planı: sentetik job queued/running/completed aşamalarında worker kill/restart; Redis restart; outbox lease expiry; duplicate delivery; stale revision; farklı workspace; audit eventId ve published pointer sabitliği. Bu kesinti senaryoları **henüz çalıştırılmadı**.

## Retention, erişim ve silme

Pilot için **taslak**, kurumsal/veri sorumlusu onayına tabi: günlük 14 kopya, haftalık 8 kopya, aylık 12 kopya. Bu teknik hedef mevzuatın otomatik saklama süresi değildir. Hukuki saklama/aydınlatma, silme veya erişim taleplerine göre ayrı politika gereklidir. Backup rotasyonu yalnız doğrulanmış yeni backup ve çalışan restore kanıtı bulunduktan sonra insan onaylı yapılmalı. **Otomatik eski yedek silme bu kodda yoktur.**

Erişim: backup yazma rolü, restore tatbikat rolü ve age private-key erişimi ayrı; 4 göz onayı; MFA; nesne depoda sürümleme/object lock; farklı lokasyon ve key rotation. Eski yedekler decrypt edilebilir kalacak şekilde key ID/escrow envanteri tutulmalıdır.

## Kabul matrisi

| Kontrol | Durum |
|---|---|
| Üretim Compose volume/AOF/migration yapısı incelendi | Koddan doğrulandı |
| pg_dump → age stream ve SHA manifest kodu | Eklendi; çalıştırılmadı |
| İzole pg_restore ve yayın/revision/assignment/audit testleri | Eklendi; çalıştırılmadı |
| Restore hiçbir gerçek DB/volume ile bağlantı kurmaz | Kodda network none / no volumes; runtime doğrulanmadı |
| Düzenli schedule, offsite upload ve uyarılar | Açık |
| Redis/BullMQ gerçek restart/kesinti testi | Açık |
| Yedekten API + worker işlevsel doğrulama | Açık |
| RPO/RTO gerçek ölçüm | Açık |
| PITR ve çok lokasyonlu DR | Açık |

**Release kararı: NO-GO.** İzole sentetik restore test raporu, offsite yedek, otomatik yedekleme/uyarı ve tutarlı restore tatbikatı gelmeden F4-08 tamamlanmış sayılamaz.
