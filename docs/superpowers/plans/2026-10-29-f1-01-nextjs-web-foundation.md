# F1-01 Next.js Web Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a responsive Next.js App Router unit-manager panel on port 3001, connected securely to the existing NestJS API.

**Architecture:** `apps/web` is a presentation-only npm workspace. Same-origin Next.js route handlers proxy calls to NestJS and hold opaque access/refresh tokens in HttpOnly cookies; the Nest API remains the source of truth for authentication, tenant membership, role permissions and persistence.

**Tech Stack:** Node 22, npm workspaces, Next.js 16.4.3 App Router, React/TypeScript, Tailwind CSS 4.3.3, `tsx` unit/integration tests and Playwright 1.64.1 browser E2E.

**Spec:** `docs/superpowers/specs/2026-10-29-f1-01-nextjs-web-foundation-design.md`

## Global Constraints

- Serve the local web panel at `http://localhost:3001`; connect to `API_INTERNAL_BASE_URL` defaulting to `http://127.0.0.1:3000/v1`.
- Use Next.js App Router and `proxy.ts` for optimistic protected-page redirects.
- Keep access and refresh tokens in server-set HttpOnly, SameSite=Lax cookies; add Secure in production.
- Never use the browser-supplied organization ID or role as authorization; NestJS must verify database membership on every tenant request.
- Keep Prisma and database writes out of `apps/web`; no migration is part of this task.
- Keep workspace naming and first-use flow unit-manager-first per ADR-008; same hospital/unit names remain isolated.
- Do not imply official hospital approval or cross-unit data visibility; preserve ADR-009 warnings/boundaries.
- Mutating same-origin proxy endpoints validate `Origin`; do not enable broad API CORS.
- Keep the existing branch `feat/healthcare-mvp-foundation` and do not reset or discard workspace state.

## Review Focus

1. Expired or revoked access token with a valid refresh token rotates once and retries; stale/replayed refresh clears the session. Test in Task 3.
2. Login responses never expose tokens to browser code; cookies are HttpOnly and use expected expiry/SameSite/Secure settings. Test in Task 2.
3. Missing, malformed or untrusted `Origin` on a mutation is rejected without forwarding the request. Test in Task 2.
4. API problem bodies, network failures and unexpected response shapes become safe UI errors with correlation IDs preserved. Test in Task 1 and Task 4.
5. A guessed or foreign workspace ID cannot bypass the API membership guard or become trusted UI state. Test in Task 4 using the existing tenant API guarantees and browser route behavior.

---

### Task 1: Workspace setup, API error contract, and responsive app shell

**Files:**
- Create: `apps/web/package.json`, `apps/web/tsconfig.json`, `apps/web/next.config.ts`, `apps/web/postcss.config.mjs`, `apps/web/next-env.d.ts`
- Create: `apps/web/src/shared/api/api-error.ts`, `apps/web/src/shared/api/api-error.test.ts`
- Create: `apps/web/app/layout.tsx`, `apps/web/app/globals.css`, `apps/web/app/page.tsx`, `apps/web/src/components/ui/{loading-state,error-state,empty-state}.tsx`
- Modify: root `package.json`, `package-lock.json`, `.env.example`, `.github/workflows/quality.yml`

**Interfaces:**
- Produces `ApiProblemError` with `status: number`, `code: string`, and optional `correlationId: string`.
- Produces `parseApiResponse<T>(response: Response): Promise<T>`; on non-2xx, throw `ApiProblemError`, preserving safe code/correlation ID; on malformed success JSON, throw code `INVALID_API_RESPONSE`.
- Produces `LoadingState`, `ErrorState` and `EmptyState` shared semantic UI components.

- [x] **Step 1: Write tests for API problem decoding and malformed response behavior.** Assert a problem response preserves status/code/correlationId, a successful JSON response returns the payload, and malformed payloads fail with `INVALID_API_RESPONSE`.
- [x] **Step 2: Run the focused test and verify the missing module/API causes the expected failure.** Run `npm run test:unit --workspace @nobet/web`.
- [x] **Step 3: Add the web workspace and implement the typed response decoder and shared shell/states.** Use Next.js 16.4.3, Tailwind CSS 4.3.3, Node engine `>=22 <23`; configure local port 3001 and keep backend URL server-only.
- [x] **Step 4: Run the focused test, web typecheck and production build.** Run `npm run test:unit --workspace @nobet/web`, `npm run typecheck --workspace @nobet/web`, and `npm run build --workspace @nobet/web`; all must exit 0.
- [x] **Step 5: Add web typecheck/build/unit commands to the existing Node 22 GitHub Actions quality workflow and refresh the root lockfile.** Validate workflow YAML and `npm ci`.

### Task 2: Same-origin API client, secure auth routes, and request validation

**Files:**
- Create: `apps/web/src/server/api-client.ts`, `apps/web/src/server/api-client.test.ts`
- Create: `apps/web/src/server/session-cookies.ts`, `apps/web/src/server/session-cookies.test.ts`
- Create: `apps/web/app/api/auth/{login,register,verify-email,logout,session}/route.ts`
- Create: `apps/web/app/api/backend/[...path]/route.ts`
- Modify: `apps/web/next.config.ts`, `.env.example`

**Interfaces:**
- `apiRequest<T>(path: string, init?: RequestInit, accessToken?: string): Promise<T>` calls only the configured server API base and decodes responses with Task 1's parser.
- `sessionCookieOptions(name: 'nobet_access' | 'nobet_refresh', expiresAt: Date): CookieOptions` returns HttpOnly, SameSite=Lax, path `/`, expiry and environment-sensitive Secure settings.
- Auth handlers expose same-origin `POST /api/auth/login`, `POST /api/auth/register`, `POST /api/auth/verify-email`, `POST /api/auth/logout`, plus `GET /api/auth/session`.
- The catch-all backend proxy allows only GET/POST `/workspaces` and GET `/workspaces/:id`, rejecting all other paths/methods; it injects bearer credentials server-side and filters hop-by-hop/sensitive headers. Auth endpoints are excluded from generic proxying.

- [x] **Step 1: Write tests for cookie policy, credential redaction, origin validation, header filtering, and refresh retry.** Include production Secure behavior and verify login response JSON has no access/refresh token fields.
- [x] **Step 2: Run focused tests and verify they fail for missing implementation.** Run `npm run test:unit --workspace @nobet/web`.
- [x] **Step 3: Implement the server-only API client and cookie helper.** Never serialize auth token values into client JSON, errors, or logs.
- [x] **Step 4: Implement auth and backend proxy route handlers.** Reject non-same-origin mutations before forwarding; refresh once after 401, persist the rotated token pair and retry the request once; clear cookies after invalid/replayed refresh; logout revokes server session before clearing cookies.
- [x] **Step 5: Run focused tests and web typecheck.** Run `npm run test:unit --workspace @nobet/web` and `npm run typecheck --workspace @nobet/web`; all must exit 0.

### Task 3: Protected route foundation and unit-first workspace onboarding

**Files:**
- Create: `apps/web/proxy.ts`
- Create: `apps/web/app/(auth)/login/page.tsx`, `apps/web/app/(auth)/register/page.tsx`, `apps/web/app/(auth)/verify-email/page.tsx`
- Create: `apps/web/app/(protected)/app/layout.tsx`, `apps/web/app/(protected)/app/page.tsx`
- Create: `apps/web/src/components/auth/{login-form,register-form,logout-button,session-provider}.tsx`
- Create: `apps/web/src/components/workspaces/{workspace-switcher,create-workspace-form}.tsx`
- Create: `apps/web/src/client/api.ts`
- Create: `apps/web/playwright.config.ts`
- Test: `apps/web/test/e2e/auth-workspace.spec.ts`

**Interfaces:**
- Browser API helper `webApi<T>(path: string, init?: RequestInit): Promise<T>` uses relative `/api/backend/...` URLs only.
- Session provider exposes `{ status: 'loading' | 'authenticated' | 'unauthenticated', workspaces, refreshSession(), logout() }`; it never exposes tokens.
- Workspace response uses API fields `id`, `name`, `unitName`, `timezone`, and DB-derived `role`.

- [x] **Step 1: Add Playwright as a web dev dependency, the `test:e2e` script, Playwright config and scenarios for protected redirect, login shell, empty workspace state, workspace creation and API failure rendering.** Use a local deterministic API stub; assert browser storage contains no bearer or refresh tokens and cookies are HttpOnly.
- [x] **Step 2: Run the E2E file and verify it fails because the routes/shell are not present.** Run `npm run test:e2e --workspace @nobet/web`.
- [x] **Step 3: Implement `proxy.ts` cookie-presence redirects and client session verification.** The API remains the only session/tenant authority; redirect checks are optimistic only.
- [x] **Step 4: Implement Turkish, accessible, responsive login/register/verification and `/app` shell.** Show a deliberate empty state when no workspace exists; owner workspace creation calls existing `POST /workspaces` and uses only the returned server-side membership/role.
- [x] **Step 5: Run Playwright E2E, web typecheck and production build.** All must exit 0; test 320px mobile and desktop viewport shell behavior.

### Task 4: Real-service smoke, complete quality verification, and report

**Files:**
- Modify: root `package.json`, `.github/workflows/quality.yml`, `apps/web/README.md`
- Test: `apps/web/test/e2e/auth-workspace.spec.ts`

- [x] **Step 1: Add a non-destructive smoke for Next.js on 3001 talking to the existing Nest health/session endpoints on 3000.** Confirm errors remain safe and tenant-protected data still depends on the existing API DB guard.
- [x] **Step 2: Run all web unit and E2E suites and API integration tests.** The E2E stub must not connect to or mutate PostgreSQL; real API checks use the existing loopback database and clean only records they create.
- [x] **Step 3: Run workspace `npm ci`, typechecks, production builds, `npm run check`, API integration tests and Prisma validate/status/drift checks.** Use Node 22 and PostgreSQL port 55434; no migration is expected.
- [x] **Step 4: Run `git diff --check`, inspect changed files and verify the server at `http://localhost:3001`.** Report any unavailable browser/runtime or GitHub Actions result as unverified.
