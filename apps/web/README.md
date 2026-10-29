# Nöbet Çizelgesi web paneli

Next.js App Router paneli `http://localhost:3001` adresinde çalışır. Web uygulaması bir sunum katmanıdır; tenant üyeliği, rol ve erişim kararları NestJS API tarafından doğrulanır.

## Geliştirme

Node.js 22 ve kök `.env` dosyasındaki API/database ayarları gerekir. API ve PostgreSQL'i çalışır duruma getirdikten sonra:

```sh
npm ci
npm run dev:web
```

Panel, server-side `API_INTERNAL_BASE_URL` üzerinden API'ye bağlanır. Tarayıcı API'ye doğrudan erişmez. Oturum tokenları yalnızca `HttpOnly`, `SameSite=Lax` çerezlerinde tutulur; üretimde `Secure` işaretlenir.

## Kontroller

```sh
npm run typecheck:web
npm run build:web
npm run test:web:unit
npm exec --workspace @nobet/web -- playwright install chromium
npm run test:web:e2e
```

Playwright E2E senaryoları, ayrı 3100/3101 portlarında web workspace ile birlikte başlayan yerel bir API stub'ı kullanır ve PostgreSQL verisine bağlanmaz. Test sunucuları mevcut sunucuları devralmadığı için gerçek yerel API'ye istek göndermez. Üretim API entegrasyonu ve tenant yetkisi API tarafında kalır.

Gerçek yerel API bağlantısını, API ve web sunucuları çalışırken doğrulayın:

```sh
npm run smoke:web:api
```

Bu smoke, 3001'den 3000'deki korumalı workspace endpoint'ine sahte bir erişim tokenı yollar, güvenli 401 problem yanıtını doğrular ve veritabanına yazmaz.
