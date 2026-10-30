# F4-07 — Observability ve performans

## Telemetri gizliliği

Operasyon logları JSON satırlarıdır: `timestamp`, `level`, `event` ve allowlist'teki teknik alanlar (`requestId`, `correlationId`, `jobId`, durum, sayısal süreler ve sabit `errorCode`). Personel adı, kimlik numarası, e-posta, oturum/token, vardiya ataması, snapshot gövdesi ve workspace/tenant kimliği loglanmaz. Ham Python stderr metni tutulmaz; yalnızca byte sayısı ve SHA-256 özeti yazılır. Audit logları ayrı iş kaydıdır ve bu operasyon logları yerine kullanılmaz.

Metrikler `/v1/health/metrics` altında Prometheus metin formatında sunulur. Üretimde `METRICS_BEARER_TOKEN` zorunludur; token yoksa veya eşleşmezse endpoint reddeder. Scrape erişimi yalnızca iç ağdan yapılmalıdır. Metrik etiketleri tenant, personel, job, e-posta veya correlation ID içermez. HTTP etiketleri method, allowlist route template ve durum sınıfıdır. Generation etiketleri sabit outcome/error-code enum'larıdır.

## Akış ve kontroller

Next.js proxy geçerli `x-request-id` ve `x-correlation-id` değerlerini geçirir; yoksa request-scoped kimlik üretir. NestJS her ikisini doğrular, yanıt başlıklarında geri verir ve tamamlanan isteğin süresini kaydeder. `GenerationJob.requestId` nullable ek sütunu ilk request'i saklar; eski satırlarda `generation:<jobId>` fallback'i kullanılır. Outbox/BullMQ retry'ları aynı requestId/correlationId çiftini taşır. Worker hatasında `jobId`, requestId, correlationId ve güvenli hata kodu tek JSON kaydında bulunur.

- Liveness: API `/v1/health`, Web `/api/health` — süreç ayakta mı?
- Readiness: API `/v1/health/ready`, Web `/api/health/ready` — DB, Redis ve worker role hazır mı?
- Kuyruk: waiting/active/delayed/failed BullMQ sayımları scrape sırasında okunur.
- Retry/dead letter/idempotency replay olayları `generation_events_total` ve JSON event'leriyle görünür.

## Alarm eşikleri

| Alarm | Eşik | Pencere | Seviye |
|---|---:|---:|---|
| API 5xx oranı | > %5 | 5 dk | Critical |
| API p95 | > 2 sn | 10 dk | Warning |
| Solver p95 | > 120 sn | 10 dk | Warning |
| Kuyruk gecikmesi p95 | > 30 sn | 5 dk | Critical |
| Waiting backlog | > 100 iş | 10 dk | Critical |
| Generation failure/dead-letter oranı | > %10 | 10 dk | Critical |
| Tek dead-letter olayı | > 0 | 5 dk | Warning |

Eşikler başlangıç alarmıdır; pilotun ölçülen taban çizgisine göre operasyon ekibi ayarlamalıdır. Prometheus kuralları ve Grafana dashboard sorguları `infra/observability` altındadır. Scrape hedefleri, Prometheus ile uygulamaların aynı özel ağda bulunduğu varsayımıyla `api:3000` ve `solver-worker:3000` olarak tanımlıdır. Token değeri repo içine konmaz; Prometheus secret dosyası `/run/secrets/metrics_bearer_token` ile bağlanmalıdır.

## Hata takibi runbook'u

1. API hata yanıtındaki `correlationId` veya `requestId` değerini alın.
2. Merkezi JSON loglarda bu kimliği ve ilgili `jobId` değerini arayın. Worker hatasında `generation.worker.dead_letter`/`generation.worker.attempt_failed` event'ini bulun.
3. `errorCode` ve olay sırasına bakın; log kaydında request/job/correlation kimlikleri dışındaki hassas içerik bulunmaz.
4. Prometheus'ta aynı zaman aralığında API 5xx, queue delay/depth, solver duration ve generation outcome metriklerini karşılaştırın.
5. Readiness hatasında response yalnızca genel dependency code'u verir. İç log/metricten DB, Redis ve worker durumunu kontrol edin; connection string veya credential paylaşmayın.
6. Retry güvenle idempotent olmalı; dead-letter ardından aynı job'ın snapshot hash'i ve revision ilişkisi değişmemelidir.

## 50 personel performans ölçümü

Ölçüm 2026-10-30 tarihinde sentetik personelle, geçici PostgreSQL 18.6 ve Redis 8.10.1 servislerinde, Node 22.23.4 / macOS arm64 üzerinde çalıştırıldı. PostgreSQL/Redis yalnızca izole test portlarında çalıştı; uygulama geliştirme veritabanına bağlanmadı. Her çizelgede 50 personel, 31 gün ve 3 vardiya/gün (93 shift) vardı; üç 50-personel örneği, iki tenant'ın eşzamanlı yük senaryosunda tamamlandı. p95 üç örnek üzerinde nearest-rank yöntemiyle hesaplandığından örneklerin en yüksek değeridir; bu değerler üretim SLA'sı değildir.

| Ölçüm | Sonuç | Not |
|---|---:|---|
| 50-personel CP-SAT solver p95 | 20,481 ms | Solver yanıtının `runtimeMs` alanı; kuyruk süresi hariç |
| 50-personel BullMQ queue delay p95 | 30,747 ms | BullMQ `processedOn - timestamp`; backlog/worker beklemesi |
| Job oluşturma → worker başlangıç p95 | 30,765 ms | Outbox + BullMQ beklemesi |
| 50-personel end-to-end p95 | 50,609 ms | GenerationJob oluşturulmasından tamamlanmaya |
| Tüm sentetik yük solver süreçleri | 138.043 CPU saniye | 9 solver süreci; 20-personel ve retry senaryoları da dahil |
| En yüksek solver süreç RSS | 198.03 MB | Aynı 9 süreçlik karma test koşusu |

Queue p95 30 saniyelik başlangıç alarm eşiğini bu karma eşzamanlı çalıştırmada geçti; worker concurrency, outbox bekleme ve Redis yükü pilot kapasite planında izlenmeli. Tam örnekler [`F4-07-performance.json`](./F4-07-performance.json) içinde bulunur. Bu ölçümden farklı donanım ve production yükü için performans garantisi çıkarılamaz.
