# F2-12 — Faz 2 kabul ve teslim raporu

**Tarih:** 2026-10-29  
**Dal:** `feat/healthcare-mvp-foundation`  
**Doğrulanan kaynak revizyonu:** `914a296` (`test(f2): add solver e2e performance coverage`)  
**Sonuç:** Temiz yerel doğrulama başarılı; GitHub CI ve sürüm çıkış kapıları doğrulanmadığı için Faz 2 teslimi release-ready olarak kapatılamaz.

## Kapsam ve kanıtlar

ADR-003/004/005/006/008/009 durumları mevcut uygulama kanıtına bağlandı. ADR-007 kalite/operasyon hedeflerinin uygulama ve test kanıtını, ölçüm açığını ve pilot öncesi açık işleri gösterir. F2-01…F2-12 görevlerinin kanıt ve kalan işleri [F2 solver durumunda](F2-SOLVER-STATUS.md) izlenir. API yolları [scheduling OpenAPI tanımında](../api/scheduling-openapi.yaml) NestJS controller'larıyla eşleştirildi. Dağıtım, environment referansı ve geri dönüş prosedürü [operasyon runbook'unda](../operations/F2-DEPLOYMENT-ROLLBACK.md) yer alır.

## Temiz kurulum doğrulaması

Komutlar güncel dal revizyonunun geçici, temiz bir klonunda çalıştırıldı; mevcut checkout, `.env`, çalışan uygulama, PostgreSQL ve Redis verisi test için kullanılmadı. PostgreSQL entegrasyonu port `55434` üzerinde yeni test veritabanında yapıldı ve test bitince bu veritabanı kaldırıldı. Gerçek çalışan verisi kullanılmadı.

| Kontrol | Sonuç | Kanıt / kapsam |
|---|---|---|
| Node / npm | PASS | Node `22.23.4`, npm `11.20.0`; `.nvmrc` Node 22 ile uyumlu |
| Temiz bağımlılık kurulumu | PASS | `npm ci --no-audit --no-fund` |
| Prisma Client | PASS | `npm exec --workspace @nobet/api -- prisma generate` |
| Typecheck, boundary, build, unit, web E2E | PASS | `npm run check`; 111 TS dosyası boundary taraması, API/web typecheck/build, 124 API unit, 51 web unit ve 16 Playwright E2E |
| API unit | PASS | 124/124 |
| API PostgreSQL/Redis integration + end-to-end | PASS | 34/34, yeni geçici DB; yaklaşık 130 sn |
| Migration deploy / status / schema drift | PASS | 20 migration yeni DB'ye uygulandı; son durum güncel; `migrate diff --exit-code` temiz |
| Migration’a özel geriye dönük kontroller | PASS | 4/4 (employee import, rule set, temporary staffing migration testleri) |
| Solver unit + contract + generated invariants | PASS | Python `unittest`: 41/41; 12 seeded sentetik feasible instance invariant kontrolünden geçti |
| OpenAPI lint | PASS, warning | Redocly OpenAPI 3.x doğrulaması geçerli; lisans URL alanı için 1 öneri uyarısı kaldı; YAML parse ve 6 path/controller karşılaştırması yapıldı |
| İmza ve bağımlılık güvenlik denetimi | PARTIAL | 582 paket imzası doğrulandı, 66 attestations; audit critical eşiği geçti ama known high advisories var |
| GitHub Actions | NOT VERIFIED | HEAD `914a296` için GitHub Actions API `0` run döndürdü; yerel commit push edilmedi |

`npm run check` sırasında Prisma Client temiz kurulumdan sonra açıkça generate edildi. CI workflow da bu adımı içeriyor. Solver generated-invariant testi üçüncü taraf property framework kullanmayan, sabit seed'li ve sentetik fixture'lı bir property-style testtir; CI Python unittest kapsamına dahildir.

## Güvenlik ve kalite açıkları

- `npm audit --omit=dev --audit-level=high` **başarısız**: üretim bağımlılıklarında 3 high bulgu (body-parser 1, multer 2; genel raporda 4 moderate da var). API upload hattında DoS/resource exhaustion türü riskler içeriyor. `npm audit fix --force` NestJS platform paketlerinde major sürüm yükseltmesi gerektirebileceği için burada otomatik uygulanmadı. CI şu an critical seviyesinde kapı kuruyor; bu nedenle high bulgular merge'i engellemiyor.
- Tam bağımlılık ağacında önceki tam audit `21` advisory (5 low, 9 moderate, 7 high) gösterdi. Release politikası high bulgu olmamasını istiyor; bu koşul karşılanmıyor.
- Mevcut HEAD için CI sonucu yok; GitHub'da en son görülen run `40717319990`, eski `96f0d24` revizyonunda başarısız. Uzak branch koruması/required status checks bu yerel testlerle ispatlanamaz; F0-05 dokümanındaki hesap/plan kısıtı sürüyor.
- ADR-007 performans hedefi **karşılanmadı**: bu hosttaki 50 personel/31 gün/3 vardiya ölçümünde solver runtime p95 `41,280 ms`, uçtan uca p95 `61,668 ms`, queue latency p95 `30,968 ms`, 9 process için toplam CPU `184.487 s`, tepe RSS `219.91 MB`. ADR hedefi 30 saniyedir. Tek yerel koşum CI veya sabit performans donanımı yerine geçmez.
- Staging deploy/smoke, üretim secret yönetimi, backup/PITR ve izole restore tatbikatı, metrik/uyarı/DLQ, gerçek CI artefact'ı ve pilot onayı yapılmadı.
- ADR-009 geçici dış personel akışında cross-unit uygunluk/izin çakışmaları doğrulanmamış olarak kalır. Bu sınırlama ekranda ve solver sonucunda `UNVERIFIED` olarak korunur; bağlı birimler arası doğrulama Faz 3 kapsamındadır.
- Uygulama doğrulaması mevzuata uygunluk garantisi değildir. RuleSet sürümü kurum yapılandırmasını kaydeder.

## Açık teslim kararı

Yerel build/typecheck/unit/integration/E2E/solver/property/migration kontrolleri bu revizyonda geçti. Buna karşın güvenlikte high bağımlılık açıkları, performans hedef sapması, GitHub CI kanıtı yokluğu ve operasyonel/pilot kapıları nedeniyle **F2-12 ve Faz 2 release acceptance açık** bırakılır. Bu rapor yalnızca yerelde kanıtlanan kontrolleri başarılı sayar; CI, staging, mevzuat uygunluğu veya production readiness iddiasında bulunmaz.

## Yeniden üretim özeti

Temiz clone içinde Node 22 ve Python 3.12 kurulumu sonrası:

```sh
npm ci --no-audit --no-fund
npm exec --workspace @nobet/api -- prisma generate
npm run check
npm audit signatures
npm audit --audit-level=critical
cd apps/solver
python -m unittest discover -s tests -v
```

Migration ve API integration adımları için izole PostgreSQL 16 + Redis 7 servisleri gerekir. `docs/operations/F2-DEPLOYMENT-ROLLBACK.md` test veritabanı hazırlama ve migration prosedürlerini açıklar. Paylaşılan veya gerçek veritabanında migration testleri çalıştırılmamalıdır.
