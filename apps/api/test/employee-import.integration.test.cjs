const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const ExcelJS = require('exceljs');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { AUDIT_OUTBOX_WRITER } = require('../dist/modules/audit/application/audit-outbox.port');
const { PrismaAuditOutboxWriter } = require('../dist/modules/audit/infrastructure/prisma-audit-outbox-writer');
const { configureApi } = require('../dist/shared/http/configure-api');
const { hashRateLimitSubject } = require('../dist/modules/identity/domain/auth-rate-limit');

const prisma = new PrismaClient();
const generatedEmails = [];
const testEmails = new Set();
const baseAuditWriter = new PrismaAuditOutboxWriter();
let failImportAudit = false;
let app;
let base;

const emailSender = {
  async sendVerificationEmail(email, token) { generatedEmails.push({ email, token }); },
  async sendPasswordResetEmail() {},
};
const auditWriter = {
  async append(transaction, record) {
    if (failImportAudit && record.action === 'workforce.employee.imported') throw new Error('TEST_AUDIT_FAILURE');
    return baseAuditWriter.append(transaction, record);
  },
  async appendMany(transaction, records) {
    if (failImportAudit && records.some((record) => record.action === 'workforce.employee.imported')) throw new Error('TEST_AUDIT_FAILURE');
    return baseAuditWriter.appendMany(transaction, records);
  },
};

function form(csv) {
  const body = new FormData();
  body.append('file', new Blob([csv], { type: 'text/csv' }), 'staff.csv');
  const fieldCount = csv.split(/\r?\n/u, 1)[0].split(',').length;
  const fields = ['fullName', 'profession', 'skills', 'fte', 'department'];
  body.append('mapping', JSON.stringify(Object.fromEntries(fields.slice(0, fieldCount).map((field, index) => [field, index]))));
  return body;
}

async function xlsxForm() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Staff');
  sheet.addRow(['Name', 'Profession', 'Skills', 'FTE', 'Department', 'Notes']);
  sheet.addRow(['Valid XLSX Person', 'NURSE', 'ACLS', 1, '', 'ready']);
  sheet.addRow(['Formula XLSX Person', 'NURSE', '', 1, '', { formula: '1+1', result: 'do not import' }]);
  const file = Buffer.from(await workbook.xlsx.writeBuffer());
  const body = new FormData();
  body.append('file', new Blob([file], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'staff.xlsx');
  body.append('mapping', JSON.stringify({ fullName: 0, profession: 1, skills: 2, fte: 3, department: 4 }));
  return body;
}

async function request(path, token, body, idempotencyKey) {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body,
    signal: AbortSignal.timeout(10000),
  });
  return { status: response.status, json: await response.json() };
}

async function createVerifiedUser(email) {
  testEmails.add(email);
  const credentials = { email, password: 'correct-horse-battery-staple!' };
  assert.equal((await fetch(base + '/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials) }).then((r) => r.status)), 202);
  const verification = generatedEmails.findLast((message) => message.email === email);
  assert.ok(verification);
  assert.equal((await fetch(base + '/auth/verify-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: verification.token }) })).status, 200);
  const login = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials) });
  assert.equal(login.status, 200);
  return login.json().then((value) => value.accessToken);
}

async function createWorkspace(token) {
  const response = await fetch(base + '/workspaces', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ hospitalName: 'Import Shared Label', unitName: 'Emergency' }),
  });
  assert.equal(response.status, 201);
  return response.json().then((value) => value.id);
}

before(async () => {
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname), 'workforce import tests require loopback PostgreSQL');
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDENTITY_EMAIL_SENDER).useValue(emailSender)
    .overrideProvider(AUDIT_OUTBOX_WRITER).useValue(auditWriter)
    .compile();
  app = testingModule.createNestApplication();
  app.setGlobalPrefix('v1');
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}/v1`;
});

after(async () => {
  failImportAudit = false;
  if (app) await app.close();
  const users = testEmails.size ? await prisma.user.findMany({ where: { email: { in: [...testEmails] } }, select: { id: true } }) : [];
  const userIds = users.map(({ id }) => id);
  const workspaceIds = userIds.length
    ? (await prisma.workspaceMembership.findMany({ where: { userId: { in: userIds } }, select: { organizationId: true } })).map(({ organizationId }) => organizationId)
    : [];
  if (workspaceIds.length) {
    await prisma.employeeImportReceipt.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.assignment.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftInstance.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.leaveRequest.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employeeSkill.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.schedule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftType.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.ruleConfiguration.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employee.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.auditEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.outboxEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.workspaceMembership.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (testEmails.size) await prisma.authRateLimitBucket.deleteMany({ where: { subjectHash: { in: [...testEmails].map(hashRateLimitSubject).concat(hashRateLimitSubject('ip:127.0.0.1')) } } });
  await prisma.$disconnect();
});

test('preview is read-only and both import routes enforce authenticated tenant membership', async () => {
  const suffix = randomUUID();
  const ownerToken = await createVerifiedUser(`import-owner-${suffix}@example.test`);
  const viewerToken = await createVerifiedUser(`import-viewer-${suffix}@example.test`);
  const workspaceId = await createWorkspace(ownerToken);
  const foreignWorkspaceId = await createWorkspace(await createVerifiedUser(`import-foreign-${suffix}@example.test`));
  await prisma.workspaceMembership.create({ data: { userId: viewerToken && (await prisma.user.findUniqueOrThrow({ where: { email: `import-viewer-${suffix}@example.test` }, select: { id: true } })).id, organizationId: workspaceId, role: 'VIEWER' } });
  await prisma.department.findFirstOrThrow({ where: { organizationId: workspaceId, name: 'Emergency' } });
  const path = `/workspaces/${workspaceId}/employees/imports/preview`;
  const beforeEmployees = await prisma.employee.count({ where: { organizationId: workspaceId } });
  const beforeReceipts = await prisma.employeeImportReceipt.count({ where: { organizationId: workspaceId } });

  const preview = await request(path, ownerToken, form('Name,Profession,Skills,FTE,Department\nAda,NURSE,,1,Emergency\n'));
  assert.equal(preview.status, 201, JSON.stringify(preview.json));
  assert.deepEqual(preview.json.headers, ['Name', 'Profession', 'Skills', 'FTE', 'Department']);
  assert.equal(preview.json.totalRows, 1);
  assert.equal(await prisma.employee.count({ where: { organizationId: workspaceId } }), beforeEmployees);
  assert.equal(await prisma.employeeImportReceipt.count({ where: { organizationId: workspaceId } }), beforeReceipts);
  const invalidMapping = new FormData();
  invalidMapping.append('file', new Blob(['Name,Profession\nAda,NURSE\n'], { type: 'text/csv' }), 'staff.csv');
  invalidMapping.append('mapping', JSON.stringify({ fullName: 0, profession: 0 }));
  const mappingError = await request(path, ownerToken, invalidMapping);
  assert.equal(mappingError.status, 400);
  assert.equal(mappingError.json.code, 'IMPORT_MAPPING_INVALID');
  const tooLarge = await request(path, ownerToken, form('A'.repeat(5 * 1024 * 1024 + 1)));
  assert.equal(tooLarge.status, 413);
  assert.equal((await request(path, undefined, form('Name,Profession,Skills,FTE,Department\nAda,NURSE,,1,Emergency\n'))).status, 401);
  assert.equal((await request(path, viewerToken, form('Name,Profession,Skills,FTE,Department\nAda,NURSE,,1,Emergency\n'))).status, 403);
  assert.equal((await request(`/workspaces/${foreignWorkspaceId}/employees/imports/preview`, ownerToken, form('Name,Profession,Skills,FTE,Department\nAda,NURSE,,1,Emergency\n'))).status, 403);
});

test('imports valid rows, reports row errors, and replays a batch idempotently', async () => {
  const suffix = randomUUID();
  const email = `import-batch-${suffix}@example.test`;
  const token = await createVerifiedUser(email);
  const workspaceId = await createWorkspace(token);
  await prisma.department.findFirstOrThrow({ where: { organizationId: workspaceId, name: 'Emergency' } });
  await prisma.employee.create({ data: { organizationId: workspaceId, fullName: 'Existing Person', profession: 'NURSE' } });
  const file = 'Name,Profession,Skills,FTE,Department\nValid Person,NURSE,"acls;icu",0.8,Emergency\nRepeat Person,NURSE,,1,Emergency\n repeat   person ,DOCTOR,,0.5,Emergency\nExisting Person,NURSE,,1,Emergency\nBad Person,CEO,,0,Missing\n=1+1,NURSE,,1,Emergency\n';
  const key = randomUUID();
  const path = `/workspaces/${workspaceId}/employees/imports`;
  const run = () => request(path, token, form(file), key);

  const first = await run();
  assert.equal(first.status, 201, JSON.stringify(first.json));
  assert.deepEqual(first.json.summary, { total: 6, imported: 1, invalid: 2, duplicate: 3 });
  assert.deepEqual(first.json.rows.map(({ sourceRow, status }) => [sourceRow, status]), [[2, 'IMPORTED'], [3, 'DUPLICATE'], [4, 'DUPLICATE'], [5, 'DUPLICATE'], [6, 'INVALID'], [7, 'INVALID']]);
  assert.deepEqual(first.json.rows.at(-2).errorCodes.sort(), ['DEPARTMENT_NOT_FOUND', 'FTE_INVALID', 'PROFESSION_INVALID']);
  assert.deepEqual(first.json.rows.at(-1).errorCodes, ['FORMULA_LIKE_VALUE']);
  assert.equal(await prisma.employee.count({ where: { organizationId: workspaceId } }), 2);
  assert.equal(await prisma.employeeImportReceipt.count({ where: { organizationId: workspaceId } }), 1);
  const receipt = await prisma.employeeImportReceipt.findFirstOrThrow({ where: { organizationId: workspaceId } });
  assert.equal(JSON.stringify(receipt.result).includes('Valid Person'), false, 'idempotency result must not retain employee names');
  assert.equal(await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: 'workforce.employee.imported' } }), 1);
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspaceId, eventType: 'workforce.employee.imported' } }), 1);
  const replay = await run();
  assert.equal(replay.status, 201);
  assert.equal(first.json.replayed, false);
  assert.equal(replay.json.replayed, true);
  const { replayed: firstReplayed, ...firstResult } = first.json;
  const { replayed: retryReplayed, ...retryResult } = replay.json;
  assert.equal(firstReplayed, false);
  assert.equal(retryReplayed, true);
  assert.deepEqual(retryResult, firstResult);
  assert.equal(await prisma.employee.count({ where: { organizationId: workspaceId } }), 2);
  assert.equal(await prisma.employeeImportReceipt.count({ where: { organizationId: workspaceId } }), 1);
  assert.equal(await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: 'workforce.employee.imported' } }), 1);
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspaceId, eventType: 'workforce.employee.imported' } }), 1);
  const mismatch = await request(path, token, form(file.replace('Valid Person', 'Other Person')), key);
  assert.equal(mismatch.status, 409);
  const secondWorkspace = await createWorkspace(token);
  const isolatedDuplicate = await request(`/workspaces/${secondWorkspace}/employees/imports`, token, form('Name,Profession\nValid Person,NURSE\n'), key);
  assert.equal(isolatedDuplicate.status, 201);
  assert.equal(isolatedDuplicate.json.summary.imported, 1, 'same display name in another workspace is an independent employee');
  assert.equal(await prisma.employee.count({ where: { organizationId: secondWorkspace } }), 1);
});

test('XLSX multipart import accepts safe rows and rejects formula cells in unmapped columns', async () => {
  const suffix = randomUUID();
  const token = await createVerifiedUser(`import-xlsx-${suffix}@example.test`);
  const workspaceId = await createWorkspace(token);
  const body = await xlsxForm();
  const preview = await request(`/workspaces/${workspaceId}/employees/imports/preview`, token, body);
  assert.equal(preview.status, 201, JSON.stringify(preview.json));
  assert.deepEqual(preview.json.formulaCells, ['F3']);
  assert.deepEqual(preview.json.rows.map(({ sourceRow, status, errorCodes }) => [sourceRow, status, errorCodes]), [
    [2, 'READY', []],
    [3, 'INVALID', ['FORMULA_CELL_NOT_ALLOWED']],
  ]);
  const imported = await request(`/workspaces/${workspaceId}/employees/imports`, token, await xlsxForm(), randomUUID());
  assert.equal(imported.status, 201, JSON.stringify(imported.json));
  assert.deepEqual(imported.json.summary, { total: 2, imported: 1, invalid: 1, duplicate: 0 });
  assert.equal(await prisma.employee.count({ where: { organizationId: workspaceId } }), 1);
});

test('transaction failure in audit rolls back every imported employee and receipt', async () => {
  const suffix = randomUUID();
  const token = await createVerifiedUser(`import-rollback-${suffix}@example.test`);
  const workspaceId = await createWorkspace(token);
  const key = randomUUID();
  failImportAudit = true;
  const response = await request(`/workspaces/${workspaceId}/employees/imports`, token, form('Name,Profession,Skills,FTE,Department\nRollback Person,NURSE,,1,\n'), key);
  failImportAudit = false;
  assert.equal(response.status, 500, JSON.stringify(response.json));
  assert.equal(await prisma.employee.count({ where: { organizationId: workspaceId } }), 0);
  assert.equal(await prisma.employeeImportReceipt.count({ where: { organizationId: workspaceId } }), 0);
  assert.equal(await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: 'workforce.employee.imported' } }), 0);
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspaceId, eventType: 'workforce.employee.imported' } }), 0);
});

test('parallel requests with the same idempotency key create only one batch', async () => {
  const suffix = randomUUID();
  const token = await createVerifiedUser(`import-parallel-${suffix}@example.test`);
  const workspaceId = await createWorkspace(token);
  const key = randomUUID();
  const path = `/workspaces/${workspaceId}/employees/imports`;
  const csv = 'Name,Profession\nOne Person,NURSE\n';
  const [left, right] = await Promise.all([
    request(path, token, form(csv), key),
    request(path, token, form(csv), key),
  ]);
  assert.equal(left.status, 201);
  assert.equal(right.status, 201);
  assert.notEqual(left.json.replayed, right.json.replayed);
  const { replayed: leftReplayed, ...leftResult } = left.json;
  const { replayed: rightReplayed, ...rightResult } = right.json;
  assert.deepEqual([leftReplayed, rightReplayed].sort(), [false, true]);
  assert.deepEqual(leftResult, rightResult);
  assert.equal(await prisma.employee.count({ where: { organizationId: workspaceId } }), 1);
  assert.equal(await prisma.employeeImportReceipt.count({ where: { organizationId: workspaceId } }), 1);
});

test('parallel distinct idempotency keys cannot import the same workspace name twice', async () => {
  const suffix = randomUUID();
  const token = await createVerifiedUser(`import-parallel-name-${suffix}@example.test`);
  const workspaceId = await createWorkspace(token);
  const path = `/workspaces/${workspaceId}/employees/imports`;
  const csv = 'Name,Profession\nSame Person,NURSE\n';
  const [left, right] = await Promise.all([
    request(path, token, form(csv), randomUUID()),
    request(path, token, form(csv), randomUUID()),
  ]);
  assert.equal(left.status, 201);
  assert.equal(right.status, 201);
  assert.equal(left.json.summary.imported + right.json.summary.imported, 1);
  assert.equal(left.json.summary.duplicate + right.json.summary.duplicate, 1);
  assert.equal(await prisma.employee.count({ where: { organizationId: workspaceId } }), 1);
  assert.equal(await prisma.employeeImportReceipt.count({ where: { organizationId: workspaceId } }), 2);
  assert.equal(await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: 'workforce.employee.imported' } }), 1);
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspaceId, eventType: 'workforce.employee.imported' } }), 1);
});

test('department names with normalization collisions are reported as row errors', async () => {
  const suffix = randomUUID();
  const token = await createVerifiedUser(`import-department-collision-${suffix}@example.test`);
  const workspaceId = await createWorkspace(token);
  await prisma.department.createMany({ data: [
    { organizationId: workspaceId, name: 'ICU' },
    { organizationId: workspaceId, name: 'ıcu' },
  ] });
  const response = await request(
    `/workspaces/${workspaceId}/employees/imports`,
    token,
    form('Name,Profession,Skills,FTE,Department\nAmbiguous Person,NURSE,,1,ICU\n'),
    randomUUID(),
  );
  assert.equal(response.status, 201);
  assert.deepEqual(response.json.rows, [{ sourceRow: 2, status: 'INVALID', errorCodes: ['DEPARTMENT_AMBIGUOUS'] }]);
  assert.equal(await prisma.employee.count({ where: { organizationId: workspaceId } }), 0);
});
