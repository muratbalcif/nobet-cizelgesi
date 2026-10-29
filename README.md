# Nöbet Çizelgesi

Çok kiracılı, meslek şablonlarıyla genişletilebilir nöbet ve vardiya yönetimi platformu.

İlk pilot: sağlık çalışanları (hastane, servis, hemşire ve doktor nöbetleri).

Uygulama geliştirmeleri feature dalları ve pull request üzerinden yürütülür.

## Faz 2 teslim ve doğrulama

- Kabul matrisi ve kalan işler: [`docs/delivery/F2-12-ACCEPTANCE.md`](docs/delivery/F2-12-ACCEPTANCE.md)
- Solver durum özeti: [`docs/delivery/F2-SOLVER-STATUS.md`](docs/delivery/F2-SOLVER-STATUS.md)
- Scheduling/optimization API: [`docs/api/scheduling-openapi.yaml`](docs/api/scheduling-openapi.yaml)
- Deployment, environment ve migration rollback: [`docs/operations/F2-DEPLOYMENT-ROLLBACK.md`](docs/operations/F2-DEPLOYMENT-ROLLBACK.md)
- Gerçek worker E2E/performance test koşumu: [`docs/testing/F2-11-solver-e2e.md`](docs/testing/F2-11-solver-e2e.md)

## Çizelge üretim worker'ı

GenerationJob durumu PostgreSQL'de tutulur. Redis/BullMQ kuyruğuna yalnızca job, tenant, revision ve snapshot hash kimlikleri gönderilir; personel verisi kuyruk mesajına konmaz. API, snapshot üretimini ve `generation.job.queued` outbox olayını aynı transaction'da kaydeder.

Worker'ı çalıştırmak için `.env` içinde `REDIS_URL=redis://localhost:56379` ve `GENERATION_WORKER_ENABLED=true` ayarlayın. Bu ayar üretim kuyruğu için ayrılmış outbox relay'ini de açar; genel outbox webhook relay'i ayrıca `OUTBOX_WORKER_ENABLED=true` ile açılır. Solver ortamını `python3 -m venv apps/solver/.venv && apps/solver/.venv/bin/pip install -r apps/solver/requirements.txt` ile kurun. Worker, bu sanal ortamı bulur; farklı bir Python veya script yolu için `SOLVER_PYTHON_BIN` ve `SOLVER_SCRIPT_PATH` ayarlanabilir. Python alt sürecine DB/API sırları aktarılmaz; `SOLVER_MAX_CPU_SECONDS` ve `SOLVER_MAX_MEMORY_MB` CPU ve bellek sınırlarını belirler (varsayılan 300 saniye / 2048 MiB). Linux'ta bunlara ek olarak süreç düzeyinde CPU/adres alanı limitleri uygulanır; macOS ve Windows'ta CP-SAT kendi süre/bellek limitlerini kullanır. NestJS ayrıca job timeout'ında süreci sonlandırır.

`COMPLETED`, solver sözleşmesi ve hard-rule doğrulamasından geçmiş sonucu GenerationJob kaydında tutar. Revision bu aşamada `READY` olmaz; assignment kaydı ve yayınlama için ayrıca doğrulama gerekir.
