# Nöbet API (Bootstrap)

Requires Node.js 22+, Docker and npm.

```bash
# from repository root
cp .env.example .env
docker compose up -d
cd apps/api
npm install
export DATABASE_URL='postgresql://nobet:localdev@localhost:55433/nobet?schema=public'
npm run prisma:generate
npm run prisma:migrate -- --name init_healthcare
npm run dev
curl http://localhost:3000/v1/health
```

This is an initial NestJS health endpoint and Prisma schema, **not** a complete CRUD or solver implementation. Production requires authentication, tenant checks, migrations reviewed into Git, secrets management, and appropriate healthcare workforce rules.
