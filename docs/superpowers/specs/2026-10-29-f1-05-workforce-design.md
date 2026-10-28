# F1-05 — Workforce staff CRUD and listing design

## Intent

Give a workspace owner or scheduler a safe way to maintain the people who can be assigned to that unit's schedules. Employees remain separate from login users. Each workspace must see only its own employee records, skills, and counts.

## Goals

- Add, view, edit, and deactivate workspace employees.
- Store profession, skill codes, FTE, and active state.
- Search by name; filter by profession, skill, and active state; paginate with a bounded page size and stable ordering.
- Provide a responsive Turkish web page at `/app/personel` using the same-origin API proxy.
- Record employee mutations and their audit/outbox events in one PostgreSQL transaction.
- Preserve existing assignment and leave history; deactivation uses `active=false` and does not delete records.

## Non-goals

- Employee login, invitations, HR/payroll, credential evidence, skill catalogs, department CRUD, employee imports, or cross-workspace staff links.
- Reading staff from another workspace, even when hospital/unit labels match.
- Hard deletion of employees that may be referenced by schedules or leave requests.

## Approaches

1. Add staff endpoints to the existing tenancy module. This is a smaller patch, but it makes tenancy own workforce data and conflicts with the module map in ADR-001 and F0 module boundaries.
2. Add an independent `workforce` bounded context with application ports, a Prisma adapter, and a controller. It uses the existing centralized DB-membership guard for every workspace request and the shared audit/outbox port for writes. **Recommended and selected for this design** because it follows ADR-001 and the F0 workforce contract while keeping authorization centralized.
3. Introduce a generalized HR model with department assignment history and a skill catalog. This expands scope and requires new concepts that F1-05 does not need; skills already have a tenant-scoped `EmployeeSkill` table.

## API and domain choices

- Routes are rooted at `/v1/workspaces/:workspaceId/employees`.
- List, create, update, and deactivate require the existing `staff:manage` workspace permission. The permission guard resolves membership and role from the database; `organizationId` and actor identity are never accepted from the request body.
- The list accepts `search`, `profession`, `skillCode`, `active`, `page`, and `pageSize`. Page size is bounded (maximum 100) and rows sort by normalized name then ID. Results include total and paging metadata.
- Create accepts full name, profession, skill-code array, and optional FTE. Update changes only supplied fields; supplied skills replace the set transactionally. Department remains optional and no new department-management API is introduced here.
- `active=false` is the deactivation path. It preserves employee IDs and existing relationships.
- FTE is stored as `DECIMAL(4,2) NOT NULL DEFAULT 1.00`; the application accepts 0.01 through 1.00. The migration only adds this defaulted column so existing employee data remains intact. No Prisma migration is needed for skill or profession, which already exist.
- Names and skill values are not copied to logs. Audit/outbox payloads contain workspace and employee IDs plus the action and changed field names.
- Repository queries and mutations always include the guarded workspace ID. A cross-workspace employee ID returns not found and cannot be updated or deactivated.

## Web experience

- `/app/personel` shows a responsive table/card list with search, profession, skill, active filters, pagination, and current workspace context.
- Owners and schedulers can add and edit a person's name, profession, skill codes, and FTE, and can deactivate an active employee after an explicit confirmation.
- Active/inactive state is visible in the list. Empty, loading, validation, and API error states use the existing shared patterns.
- The F1-04 dashboard's personel quick action points to this page. The screen uses only API responses; E2E stubs remain test-only.

## Validation plan

- Domain unit tests cover FTE bounds, safe skill-code normalization, and paging limits/filters.
- PostgreSQL/Nest integration tests cover CRUD, transactional audit/outbox, search and filters, stable pagination, inactive records, viewer denial, and IDOR attempts across workspaces with identical display labels.
- Playwright E2E covers add/edit/deactivate, filtering, pagination, validation feedback, and workspace-scoped requests against the test-only API stub.
- Run Node 22 checks, Prisma validation and migration status against the local PostgreSQL service. Do not reset, truncate, or delete existing user data.

## Remaining builder choices

- Exact UI layout and form interaction details.
- Which profession labels and skill-code entry hint best fit the existing enum/code model.
- Whether an optional department filter is shown; department selection and creation remain outside this task.
