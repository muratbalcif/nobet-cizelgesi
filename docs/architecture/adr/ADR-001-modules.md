# ADR-001: Modular monolith, DDD boundaries and ports
Status: Accepted for architecture baseline — 2026-10-28

## Decision
Single NestJS deployable organized into bounded-context modules (see ../README.md) with strict domain/application/infrastructure/presentation layering. The Python optimizer is a separate compute worker because of its runtime and scaling profile, not a separate business owner. Postgres is the source of truth. Each module owns its tables and transaction logic; cross-module access uses explicitly exposed ports/use cases or versioned domain events.

## Rationale
Starting with microservices creates avoidable network, consistency, deployment, and observability costs. A modular monolith supports transactional domain consistency now and extraction later.

## Rules
1. Domain entities and invariants have no Prisma/Nest imports.
2. Use case handlers accept explicit ActorContext (userId, organizationId, permissions), do not infer auth from a client-selected tenant id.
3. Only infrastructure implementations know database schemas.
4. Cross-boundary references use immutable IDs and published interface contracts.
5. Every command is owned by exactly one context.
6. Cross-context read models may denormalize via events; no direct writes to another module's tables.
7. Enforce dependency rules with static checks and explicit package public exports; no barrel exports that leak infrastructure.

## Consequences
Introduce code scaffolds and module boundaries before CRUD. No requirement for CQRS framework or event sourcing in MVP.
