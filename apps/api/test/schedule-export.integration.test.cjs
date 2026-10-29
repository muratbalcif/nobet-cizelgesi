const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { randomUUID } = require('node:crypto');
const { PrismaClient, Prisma } = require('@prisma/client');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { configureApi } = require('../dist/shared/http/configure-api');
const { hashRateLimitSubject } = require('../dist/modules/identity/domain/auth-rate-limit');
const ExcelJS = require('exceljs');

const prisma = new PrismaClient();
const messages = [];
const testEmails = new Set();
const emailSender = { async sendVerificationEmail(email, token) { messages.push({ email, token }); }, async sendPasswordResetEmail() {} };
let app;
let base;

async function request(path, method = 'GET', token, body) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const contentType = response.headers.get('content-type') ?? '';
  return { response, body: contentType.includes('application/pdf') || contentType.includes('spreadsheetml.sheet') ? Buffer.from(await response.arrayBuffer()) : await response.json() };
}

async function verifiedLogin(prefix) {
  const email = `${prefix}-${randomUUID()}@example.test`;
  const password = 'correct-horse-battery-staple!';
  testEmails.add(email);
  assert.equal((await request('/auth/register', 'POST', undefined, { email, password })).response.status, 202);
  const verification = messages.findLast((message) => message.email === email);
  assert.ok(verification);
  assert.equal((await request('/auth/verify-email', 'POST', undefined, { token: verification.token })).response.status, 200);
  const login = await request('/auth/login', 'POST', undefined, { email, password });
  assert.equal(login.response.status, 200);
  return { email, token: login.body.accessToken };
}

before(async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'schedule export integration tests require loopback PostgreSQL');
  const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(IDENTITY_EMAIL_SENDER).useValue(emailSender).compile();
  app = module.createNestApplication();
  app.setGlobalPrefix('v1');
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}/v1`;
});

after(async () => {
  if (app) await app.close();
  const users = testEmails.size ? await prisma.user.findMany({ where: { email: { in: [...testEmails] } }, select: { id: true } }) : [];
  const ids = users.map(({ id }) => id);
  const workspaceIds = ids.length ? (await prisma.workspaceMembership.findMany({ where: { userId: { in: ids } }, select: { organizationId: true } })).map(({ organizationId }) => organizationId) : [];
  if (workspaceIds.length) {
    await prisma.auditEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.outboxEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.schedule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.workspaceMembership.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
  }
  if (ids.length) await prisma.user.deleteMany({ where: { id: { in: ids } } });
  if (testEmails.size) await prisma.authRateLimitBucket.deleteMany({ where: { subjectHash: { in: [...testEmails].map(hashRateLimitSubject).concat(hashRateLimitSubject('ip:127.0.0.1')) } } });
  await prisma.$disconnect();
});

test('schedule PDF export enforces workspace permission, stays pinned to revision and writes PII-free audit/outbox', async () => {
  const owner = await verifiedLogin('schedule-pdf-owner');
  const workspaceResult = await request('/workspaces', 'POST', owner.token, { hospitalName: `Synthetic Hospital ${randomUUID()}`, unitName: 'Synthetic Unit' });
  assert.equal(workspaceResult.response.status, 201);
  const workspaceId = workspaceResult.body.id;
  const department = await prisma.department.create({ data: { organizationId: workspaceId, name: 'Synthetic Department' } });
  const created = await request(`/workspaces/${workspaceId}/schedules`, 'POST', owner.token, {
    departmentId: department.id, name: 'Synthetic November Schedule', startDate: '2026-11-01', endDate: '2026-11-30',
  });
  assert.equal(created.response.status, 201);
  const scheduleId = created.body.id;
  const revisionId = created.body.revisions[0].id;
  const ownerActor = await prisma.user.findUniqueOrThrow({ where: { email: owner.email }, select: { id: true } });
  const cancelledPerson = await prisma.externalPerson.create({ data: { organizationId: workspaceId, displayName: 'Synthetic cancelled cover' } });
  await prisma.temporaryStaffingRequest.create({ data: {
    organizationId: workspaceId, externalPersonId: cancelledPerson.id, sourceUnitLabel: 'Synthetic source unit',
    startsAt: new Date('2026-11-02T08:00:00Z'), endsAt: new Date('2026-11-02T16:00:00Z'),
    reason: 'EMERGENCY_COVER', requestedBy: ownerActor.id, status: 'CANCELLED',
  } });
  await prisma.scheduleRevision.update({ where: { id: revisionId }, data: { status: 'PUBLISHED', publishedAt: new Date('2026-10-29T10:00:00Z') } });
  const beforeRevision = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId }, select: { status: true, version: true, publishedAt: true } });
  await prisma.schedule.update({ where: { id: scheduleId }, data: { currentPublishedRevisionId: revisionId } });
  const publishedPath = `/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${revisionId}/published`;
  const publishedPdfPath = publishedPath + '/pdf?paper=A4&layout=detail';
  const publishedXlsxPath = publishedPath + '/xlsx';
  assert.equal((await request(publishedPath)).response.status, 401);
  assert.equal((await request(publishedPdfPath)).response.status, 401);
  const publishedRead = await request(publishedPath, 'GET', owner.token);
  assert.equal(publishedRead.response.status, 200);
  assert.equal(publishedRead.body.revisionId, revisionId);
  assert.equal(publishedRead.body.notice.includes('not institutional'), true);
  const publishedPdf = await request(publishedPdfPath, 'GET', owner.token);
  assert.equal(publishedPdf.response.status, 200);
  assert.equal(publishedPdf.body.subarray(0,4).toString(), '%PDF');
  assert.match(publishedPdf.response.headers.get('cache-control'), /no-store/);
  assert.equal(publishedPdf.response.headers.get('x-content-type-options'), 'nosniff');
  const publishedXlsx = await request(publishedXlsxPath, 'GET', owner.token);
  assert.equal(publishedXlsx.response.status, 200);
  assert.equal(publishedXlsx.body.subarray(0,2).toString(), 'PK');
  const { createHash } = require('node:crypto');
  const pdfAudit = await prisma.auditEvent.findFirstOrThrow({
    where: { organizationId: workspaceId, aggregateId: revisionId, action: 'scheduling.schedule.pdf_exported' },
    orderBy: { createdAt: 'asc' },
  });
  assert.equal(pdfAudit.payload.fileSha256, createHash('sha256').update(publishedPdf.body).digest('hex'));
  assert.equal(pdfAudit.payload.fileBytes, publishedPdf.body.byteLength);
  assert.equal(pdfAudit.payload.publishedOnly, true);
  const xlsxAuditPublished = await prisma.auditEvent.findFirstOrThrow({
    where: { organizationId: workspaceId, aggregateId: revisionId, action: 'scheduling.schedule.xlsx_exported' },
    orderBy: { createdAt: 'asc' },
  });
  assert.equal(xlsxAuditPublished.payload.fileSha256, createHash('sha256').update(publishedXlsx.body).digest('hex'));


  // Simulate an in-flight publication holding the same exclusive advisory lock
  // as real publishRevision. The published GET must wait for commit, then reject
  // the now-stale revision. No partial response or stale byte stream is allowed.
  let unlockPublication;
  let publicationLocked;
  const lockAcquired = new Promise(resolve => { publicationLocked = resolve; });
  const publicationReleased = new Promise(resolve => { unlockPublication = resolve; });
  const publication = prisma.$transaction(async tx => {
    const lockKey = `${workspaceId}:${scheduleId}`;
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0)) IS NULL AS locked`);
    await tx.schedule.update({where:{id:scheduleId},data:{currentPublishedRevisionId:null}});
    publicationLocked();
    await publicationReleased;
  }, {maxWait:5000,timeout:10000});
  await lockAcquired;
  const readDuringPublish = request(publishedPdfPath,'GET',owner.token);
  const early = await Promise.race([
    readDuringPublish.then(()=> 'RESPONDED'),
    new Promise(resolve=>setTimeout(()=>resolve('BLOCKED'),120)),
  ]);
  assert.equal(early,'BLOCKED','published download must not observe uncommitted publication');
  unlockPublication();
  await publication;
  const staleRead=await readDuringPublish;
  assert.equal(staleRead.response.status,404,'stale published revision must be unavailable after commit');
  assert.equal((await request(publishedPath,'GET',owner.token)).response.status,404);
  await prisma.schedule.update({where:{id:scheduleId},data:{currentPublishedRevisionId:revisionId}});
  assert.equal((await request(publishedPdfPath,'GET',owner.token)).response.status,200);

  await prisma.scheduleRevision.create({ data: {
    organizationId: workspaceId, scheduleId, revisionNumber: 2, parentRevisionId: revisionId,
    status: 'DRAFT', startDate: new Date('2026-11-01T00:00:00Z'), endDate: new Date('2026-11-30T00:00:00Z'),
  } });

  const path = `/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${revisionId}/pdf?paper=A3&layout=matrix`;
  assert.equal((await request(path)).response.status, 401);
  assert.equal((await request(`${path}&paper=LETTER`, 'GET', owner.token)).response.status, 400);
  const exported = await request(path, 'GET', owner.token);
  assert.equal(exported.response.status, 200);
  assert.match(exported.response.headers.get('content-type'), /application\/pdf/u);
  assert.match(exported.response.headers.get('content-disposition'), /nobet-cizelgesi-r1-a3-matrix\.pdf/u);
  assert.equal(exported.body.subarray(0, 4).toString(), '%PDF');
  const afterRevision = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId }, select: { status: true, version: true, publishedAt: true } });
  assert.deepEqual(afterRevision, beforeRevision);
  const actor = await prisma.user.findUniqueOrThrow({ where: { email: owner.email }, select: { id: true } });
  const event = await prisma.auditEvent.findFirstOrThrow({ where: { organizationId: workspaceId, action: 'scheduling.schedule.pdf_exported', aggregateId: revisionId, payload: { path: ['paper'], equals: 'A3' } } });
  const outbox = await prisma.outboxEvent.findFirstOrThrow({ where: { organizationId: workspaceId, eventType: 'scheduling.schedule.pdf_exported', aggregateId: revisionId } });
  assert.equal(event.actorId, actor.id);
  assert.equal(event.payload.paper, 'A3');
  assert.equal(outbox.payload.revisionVersion, String(beforeRevision.version));
  assert.equal(JSON.stringify(event.payload).includes('person'), false);

  const xlsxPath = `/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${revisionId}/xlsx`;
  const workbookResponse = await request(xlsxPath, 'GET', owner.token);
  assert.equal(workbookResponse.response.status, 200);
  assert.match(workbookResponse.response.headers.get('content-type'), /spreadsheetml\.sheet/u);
  assert.match(workbookResponse.response.headers.get('content-disposition'), /nobet-cizelgesi-r1\.xlsx/u);
  assert.equal(workbookResponse.body.subarray(0, 2).toString(), 'PK');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(workbookResponse.body);
  assert.deepEqual(workbook.worksheets.map(({ name }) => name), ['Aylık Çizelge', 'Kişi Toplamları', 'Vardiya Detayları', 'Geçici Personel Notları']);
  assert.match(String(workbook.getWorksheet('Aylık Çizelge').getCell('A2').value), /Revizyon 1/u);
  assert.equal(workbook.getWorksheet('Geçici Personel Notları').getCell('A7').value, 'Kayıt yok');
  const xlsxAudit = await prisma.auditEvent.findFirstOrThrow({ where: { organizationId: workspaceId, action: 'scheduling.schedule.xlsx_exported', aggregateId: revisionId } });
  const xlsxOutbox = await prisma.outboxEvent.findFirstOrThrow({ where: { organizationId: workspaceId, eventType: 'scheduling.schedule.xlsx_exported', aggregateId: revisionId } });
  assert.equal(xlsxAudit.payload.format, 'xlsx');
  assert.equal(JSON.stringify(xlsxAudit.payload).includes('person'), false);
  assert.equal(xlsxOutbox.payload.revisionVersion, String(beforeRevision.version));
  assert.deepEqual(await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId }, select: { status: true, version: true, publishedAt: true } }), beforeRevision);

  const viewer = await verifiedLogin('schedule-pdf-viewer');
  const viewerUser = await prisma.user.findUniqueOrThrow({ where: { email: viewer.email }, select: { id: true } });
  await prisma.workspaceMembership.create({ data: { userId: viewerUser.id, organizationId: workspaceId, role: 'VIEWER' } });
  assert.equal((await request(path, 'GET', viewer.token)).response.status, 403);
  assert.equal((await request(xlsxPath, 'GET', viewer.token)).response.status, 403);
  const scheduler = await verifiedLogin('schedule-export-scheduler');
  const schedulerUser = await prisma.user.findUniqueOrThrow({where:{email:scheduler.email},select:{id:true}});
  await prisma.workspaceMembership.create({data:{userId:schedulerUser.id,organizationId:workspaceId,role:'SCHEDULER'}});
  assert.equal((await request(publishedPath,'GET',scheduler.token)).response.status,200);
  const schedulerPdf = await request(publishedPdfPath,'GET',scheduler.token);
  assert.equal(schedulerPdf.response.status,200);
  assert.match(schedulerPdf.response.headers.get('cache-control'),/no-store/);
  assert.equal((await request(publishedXlsxPath,'GET',scheduler.token)).response.status,200);
  assert.equal((await request(publishedXlsxPath,'GET',viewer.token)).response.status,403);
  await prisma.workspaceMembership.update({
    where:{userId_organizationId:{userId:schedulerUser.id,organizationId:workspaceId}},
    data:{active:false},
  });
  assert.equal((await request(publishedPdfPath,'GET',scheduler.token)).response.status,403,
    'revoked workspace membership must immediately lose export permission');
  await prisma.workspaceMembership.update({
    where:{userId_organizationId:{userId:schedulerUser.id,organizationId:workspaceId}},
    data:{active:true},
  });
  assert.equal((await request(publishedXlsxPath,'GET',scheduler.token)).response.status,200);

  assert.equal((await request(publishedPdfPath, 'GET', viewer.token)).response.status, 403);
  assert.equal((await request(publishedPath, 'GET', viewer.token)).response.status, 200);

  assert.equal((await request(xlsxPath)).response.status, 401);

  const foreignOwner = await verifiedLogin('schedule-pdf-foreign');
  const foreignWorkspace = await request('/workspaces', 'POST', foreignOwner.token, { hospitalName: `Foreign ${randomUUID()}`, unitName: 'Foreign Unit' });
  assert.equal(foreignWorkspace.response.status, 201);
  const crossTenant = await request(`/workspaces/${foreignWorkspace.body.id}/schedules/${scheduleId}/revisions/${revisionId}/pdf`, 'GET', foreignOwner.token);
  assert.equal(crossTenant.response.status, 404);
  const foreignXlsx = await request(`/workspaces/${foreignWorkspace.body.id}/schedules/${scheduleId}/revisions/${revisionId}/xlsx`, 'GET', foreignOwner.token);
  assert.equal(foreignXlsx.response.status, 404);
  assert.equal((await request(`/workspaces/${foreignWorkspace.body.id}/schedules/${scheduleId}/revisions/${revisionId}/published`, 'GET', foreignOwner.token)).response.status, 404);
  assert.equal((await request(`/workspaces/${foreignWorkspace.body.id}/schedules/${scheduleId}/revisions/${revisionId}/published/pdf`, 'GET', foreignOwner.token)).response.status, 404);
  assert.equal((await request(`/workspaces/${foreignWorkspace.body.id}/schedules/${scheduleId}/revisions/${revisionId}/published/xlsx`, 'GET', foreignOwner.token)).response.status, 404);


});
