FROM python:3.12-slim-bookworm@sha256:e697c81897302a4c4333bade000d98038fbb21eb064f8ee1fd42d02ebcd9d337 AS python-runtime

FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da AS build

ENV NODE_ENV=production \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=python-runtime /usr/local/ /usr/local/

WORKDIR /workspace

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN npm ci --include=dev --no-audit --no-fund

COPY . .
RUN rm -rf apps/api/dist apps/api/tsconfig.tsbuildinfo \
    && npm run build --workspace @nobet/api \
    && python3.12 -m pip install --no-cache-dir --target /opt/solver-python --require-hashes -r apps/solver/requirements.lock

FROM build AS migrator
USER node

FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da AS runtime
ENV NODE_ENV=production PYTHONPATH=/opt/solver-python PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN npm ci --workspace @nobet/api --include-workspace-root=false --omit=dev --ignore-scripts --no-audit --no-fund

COPY --from=python-runtime /usr/local/ /usr/local/
COPY --from=build /opt/solver-python /opt/solver-python
COPY --from=build /workspace/node_modules/.prisma /workspace/node_modules/.prisma
COPY --from=build /workspace/apps/api/dist /workspace/apps/api/dist
COPY --from=build /workspace/apps/api/prisma /workspace/apps/api/prisma
COPY --from=build /workspace/apps/api/scripts/seed-staging.mjs /workspace/apps/api/scripts/seed-staging.mjs
COPY --from=build /workspace/apps/api/src/modules/scheduling/assets /workspace/apps/api/src/modules/scheduling/assets
COPY --from=build /workspace/apps/solver/solver.py /workspace/apps/solver/solver_contract.py /workspace/apps/solver/solver_resource_limits.py /workspace/apps/solver/
COPY --from=build /workspace/packages/contracts /workspace/packages/contracts

USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
