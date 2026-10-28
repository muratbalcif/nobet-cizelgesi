# F1-01 — Next.js Web Foundation Design

## Intent

Add a responsive Next.js App Router application under `apps/web`, served at `http://localhost:3001`, so a unit manager can reach a small, usable panel backed by the existing NestJS API. Preserve the modular monolith and tenant authorization boundaries; the web app is a presentation client and never accesses Prisma.

## Goals

- Add a Node 22 compatible npm workspace for Next.js, TypeScript, and Tailwind CSS.
- Provide a shared responsive layout, reusable loading/error/empty states, and protected page foundation.
- Connect login, registration/email verification, workspace listing, and workspace creation to existing `/v1` API behavior.
- Keep access and refresh credentials out of browser JavaScript and preserve API-problem error codes and correlation IDs.
- Add focused unit, API integration, and browser E2E coverage for API responses, authentication boundaries, and the first workspace path.
- Keep PostgreSQL schema and existing data untouched; this UI foundation requires no migration.

## Non-goals

- Implement staff, leave, shift, scheduling, optimization, or export screens.
- Change role rules or tenant ownership in the API.
- Add a second identity/session store or trust a workspace ID supplied by the browser as proof of access.
- Claim that in-app roster publication is official hospital approval.

## Approaches considered

1. **Next.js same-origin proxy with HttpOnly cookies — selected.** Next route handlers proxy `/api/*` requests to the existing Nest API, store API access/refresh tokens in HttpOnly, SameSite cookies, rotate refresh credentials server-side, and expose only safe response data to the browser. This avoids enabling cross-origin API access and keeps tokens out of JavaScript. The API remains the authority for session validity, tenant membership, and permissions.
2. **Browser calls the Nest API directly.** Add a narrow CORS policy and call `http://localhost:3000/v1` from client components. This is smaller, but the browser must retain bearer tokens and the API gains a cross-origin surface. It does not fit the selected token-handling preference.

## Architecture and behavior

- `apps/web` is an npm workspace. Its route components and UI components depend on web application helpers only; all business authorization and persistence remain in NestJS bounded contexts.
- A typed, server-only API client reads `API_INTERNAL_BASE_URL` (default `http://127.0.0.1:3000/v1`) and decodes success and RFC 7807-style error responses. Browser code calls same-origin Next route handlers only.
- Auth route handlers perform login/register/verification/logout calls. Login sets `nobet_access` and `nobet_refresh` cookies as HttpOnly, SameSite=Lax, path `/`, with `Secure` in production and expirations matching the API response. Token JSON is not returned to browser code. Logout revokes through the API and clears both cookies.
- A catch-all API proxy is allowlisted to the existing `/workspaces` collection and `/workspaces/:id` detail endpoints; it injects the access token server-side, forwards only the methods/headers/body those endpoints need, and returns safe API response headers/body. Authentication endpoints are excluded so raw API token responses cannot leak through the generic proxy. For expired access, it attempts one refresh using the refresh cookie; it stores the rotated pair and retries once. Failed refresh clears the cookies and returns a normalized unauthorized error. Mutating requests enforce same-origin `Origin` validation; no CORS is enabled.
- Next.js `proxy.ts` redirects unauthenticated requests from `/app` to `/login` based on cookie presence only. This is a navigation convenience, not authorization. A same-origin session endpoint verifies the token with the API and loads workspaces; every tenant-protected API request continues to use the API's DB-backed membership guard.
- Public routes provide login, registration and email verification feedback. `/app` provides an authenticated shell, workspace switcher for memberships returned by the API, and an empty state that lets an owner create the first unit workspace. Errors show a safe message and correlation ID when available.
- Environment values are validated at startup. `API_INTERNAL_BASE_URL` is server-only; browser bundles contain no backend host or credentials. `.env.example` documents local web/API origins. No Prisma migration is introduced.

## UI direction

Use a clear Turkish, unit-manager-first shell with semantic HTML, keyboard focus, responsive navigation, readable contrast and restrained colors. Start with login/onboarding and a compact workspace dashboard; leave staff/schedule navigation visibly unavailable until those capabilities exist. Loading, request failure, empty workspace, and session-expired states must each be explicit.

## Test design

- Unit: environment validation, API response/error decoding, cookie policy, and origin checks.
- Integration: Next route handlers against an API stub that asserts token injection, refresh rotation/retry, logout revocation, safe error forwarding, and no token exposure. Tenant authorization remains verified by the existing API suite.
- E2E: Playwright browser coverage for protected-route redirects, successful login/session shell, first-workspace empty state/onboarding, responsive shell, and API failure/correlation display.
- Smoke: run web at port 3001 and confirm health/API flow against the existing API at 3000 and PostgreSQL at 55434; no destructive database setup.

## Constraints and risks

- Cookie-backed proxy endpoints need strict same-origin checks on state-changing requests and must not forward arbitrary client headers.
- Middleware cookie presence alone cannot establish session validity; session verification and refresh must happen through the server-side API client.
- SMTP is not configured by default in local development, so registration UI must give a useful pending-verification message and support the verification link/token flow when supplied.
- Initial workspace creation is available only to an authenticated owner; the API's existing transactional creation remains responsible for membership, audit, and outbox.
- Keep current branch `feat/healthcare-mvp-foundation`; do not edit API schema or existing data for this task.

## Acceptance evidence

- `npm run dev --workspace @nobet/web` serves the panel on port 3001.
- The login/onboarding path uses only same-origin web endpoints, handles API errors safely, and never exposes access/refresh tokens to browser JavaScript.
- API membership checks continue to deny cross-tenant reads/writes; the web layer cannot elevate by posting a tenant or role.
- Web unit, integration, E2E, typecheck, and production build checks pass.
- No Prisma migration is needed, and no existing database rows are modified by setup or verification.
