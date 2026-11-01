const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { AppModule } = require('../dist/app.module');
const { configureApi } = require('../dist/shared/http/configure-api');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { hashRateLimitSubject } = require('../dist/modules/identity/domain/auth-rate-limit');

let base;
let app;
const generatedEmails = [];
const testEmails = new Set();
const emailSender = {
  async sendVerificationEmail(email, token) { generatedEmails.push({ email, token }); },
  async sendPasswordResetEmail(email, token) { generatedEmails.push({ email, token }); },
};

async function request(path, method = 'GET', token, data) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  const json = await response.json();
  return { status: response.status, json };
}

async function registerAndVerify(email, password) {
  testEmails.add(email);
  const registered = await request('/auth/register', 'POST', null, { email, password });
  assert.equal(registered.status, 202);
  assert.equal('accessToken' in registered.json, false);
  const message = generatedEmails.findLast((item) => item.email === email);
  assert.ok(message, 'registration should send a verification email');
  assert.equal((await request('/auth/verify-email', 'POST', null, { token: message.token })).status, 200);
  const login = await request('/auth/login', 'POST', null, { email, password });
  assert.equal(login.status, 200);
  return login.json;
}

before(async () => {
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDENTITY_EMAIL_SENDER)
    .useValue(emailSender)
    .compile();
  app = testingModule.createNestApplication();
  app.setGlobalPrefix('v1');
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}/v1`;
});

after(async () => {
  if (app) await app.close();
  if (testEmails.size > 0) {
    const prisma = new PrismaClient();
    try {
      await prisma.user.deleteMany({ where: { email: { in: [...testEmails] } } });
      await prisma.authRateLimitBucket.deleteMany({
        where: {
          subjectHash: {
            in: [...testEmails].map(hashRateLimitSubject).concat(hashRateLimitSubject('ip:127.0.0.1')),
          },
        },
      });
    } finally {
      await prisma.$disconnect();
    }
  }
});

test('two self-service unit managers remain isolated and sessions can be revoked', async () => {
  const suffix = randomUUID();
  const credsA = { email: 'a-' + suffix + '@example.test', password: 'correct-horse-battery-staple!' };
  const credsB = { email: 'b-' + suffix + '@example.test', password: 'correct-horse-battery-staple!' };
  const prisma = new PrismaClient();
  const workspaceIds = [];
  try {
    const a = await request('/auth/register', 'POST', null, credsA);
    const b = await request('/auth/register', 'POST', null, credsB);
    assert.equal(a.status, 202);
    assert.equal(b.status, 202);
    const verificationA = generatedEmails.findLast((message) => message.email === credsA.email);
    const verificationB = generatedEmails.findLast((message) => message.email === credsB.email);
    assert.ok(verificationA);
    assert.ok(verificationB);
    assert.equal((await request('/auth/verify-email', 'POST', null, { token: verificationA.token })).status, 200);
    assert.equal((await request('/auth/verify-email', 'POST', null, { token: verificationB.token })).status, 200);
    const loginA = await request('/auth/login', 'POST', null, credsA);
    const loginB = await request('/auth/login', 'POST', null, credsB);
    assert.equal(loginA.status, 200);
    assert.equal(loginB.status, 200);
    const tokenA = loginA.json.accessToken;
    const tokenB = loginB.json.accessToken;
    assert.match(tokenA, /^[a-f0-9]{64}$/);
    const invalidTimezone = await request('/workspaces', 'POST', tokenA, {
      hospitalName: 'Shared display name', unitName: 'Emergency', timezone: 'Mars/Phobos',
    });
    if (invalidTimezone.status === 201 && invalidTimezone.json.id) workspaceIds.push(invalidTimezone.json.id);
    assert.equal(invalidTimezone.status, 400);
    const workspaceA = await request('/workspaces', 'POST', tokenA, {
      hospitalName: 'Shared display name', unitName: 'Emergency', timezone: 'Europe/London', role: 'VIEWER',
    });
    if (workspaceA.status === 201 && workspaceA.json.id) workspaceIds.push(workspaceA.json.id);
    const workspaceB = await request('/workspaces', 'POST', tokenB, {
      hospitalName: 'Shared display name', unitName: 'Emergency', timezone: 'Asia/Dubai', role: 'VIEWER',
    });
    if (workspaceB.status === 201 && workspaceB.json.id) workspaceIds.push(workspaceB.json.id);
    assert.equal(workspaceA.status, 201);
    assert.equal(workspaceB.status, 201);
    assert.equal(workspaceA.json.industryCode, 'HEALTHCARE');
    assert.equal(workspaceB.json.industryCode, 'HEALTHCARE');
    const security = await request('/workspaces', 'POST', tokenB, {
      organizationName: 'Security Fixture', unitName: 'Guard Operations',
      industryCode: 'SECURITY',
    });
    if (security.status === 201 && security.json.id) workspaceIds.push(security.json.id);
    assert.equal(security.status, 201);
    assert.equal(security.json.industryCode, 'SECURITY');
    const securityPersisted = await prisma.organization.findUnique({
      where: { id: security.json.id }, include: { industryProfile: true },
    });
    assert.equal(securityPersisted.industryProfile.code, 'SECURITY');
    assert.equal(await prisma.jobCategory.count({where:{organizationId:security.json.id}}),0,
      'non-healthcare workspace must not receive nurse/midwife defaults');
    const initialDepartments=await request('/workspaces/'+security.json.id+'/departments','GET',tokenB);
    assert.equal(initialDepartments.status,200);
    assert.deepEqual(initialDepartments.json.map(row=>row.name),['Guard Operations']);
    const secondDepartment=await request('/workspaces/'+security.json.id+'/departments','POST',tokenB,{
      name:'Second Unit',
    });
    assert.equal(secondDepartment.status,201);
    assert.equal(secondDepartment.json.name,'Second Unit');
    assert.equal((await request('/workspaces/'+security.json.id+'/departments','POST',tokenB,{name:'Second Unit'})).status,409);
    assert.equal((await request('/workspaces/'+security.json.id+'/departments','GET',tokenA)).status,403);
    assert.equal((await request('/workspaces/'+workspaceA.json.id+'/departments','POST',tokenB,{name:'Cross Tenant'})).status,403);

    const guardCategory = await request('/workspaces/' + security.json.id + '/job-categories', 'POST', tokenB, {
      code: 'GUARD', displayName: 'Güvenlik görevlisi',
    });
    assert.equal(guardCategory.status, 201);
    assert.equal(guardCategory.json.code, 'GUARD');
    const listedCategories = await request('/workspaces/' + security.json.id + '/job-categories', 'GET', tokenB);
    assert.equal(listedCategories.status, 200);
    assert.deepEqual(listedCategories.json, [guardCategory.json]);
    assert.equal((await request('/workspaces/' + security.json.id + '/job-categories','GET',tokenA)).status,403);
    const guard = await request('/workspaces/' + security.json.id + '/employees','POST',tokenB, {
      fullName:'Sentetik Güvenlik Personeli',jobCategoryId:guardCategory.json.id,fte:1,
    });
    assert.equal(guard.status,201);
    assert.equal(guard.json.profession,null);
    assert.equal(guard.json.jobCategory.code,'GUARD');
    const foreignCategory = await request('/workspaces/' + workspaceA.json.id + '/employees','POST',tokenA,{
      fullName:'Sentetik Çapraz Kategori',jobCategoryId:guardCategory.json.id,fte:1,
    });
    assert.equal(foreignCategory.status,400);
    const importedCategory = await prisma.jobCategory.findFirst({
      where:{id:guardCategory.json.id,organizationId:security.json.id},
    });
    assert.ok(importedCategory);
    const securityTemplates = await request('/workspaces/' + security.json.id + '/rule-profiles/templates', 'GET', tokenB);
    const healthcareTemplates = await request('/workspaces/' + workspaceA.json.id + '/rule-profiles/templates', 'GET', tokenA);
    assert.equal(securityTemplates.status,200);
    assert.equal(healthcareTemplates.status,200);
    assert.deepEqual(securityTemplates.json.map(item => item.industryCode),['SECURITY']);
    assert.deepEqual(healthcareTemplates.json.map(item => item.industryCode),['HEALTHCARE']);
    assert.equal((await request('/workspaces/' + security.json.id + '/rule-profiles/templates','GET',tokenA)).status,403);
    const wrongIndustry = await request('/workspaces/' + security.json.id + '/rule-profiles/versions','POST',tokenB,{
      templateCode:'HEALTHCARE',templateVersion:1,expectedVersion:0,
    });
    assert.equal(wrongIndustry.status,400);
    const firstProfile = await request('/workspaces/' + security.json.id + '/rule-profiles/versions','POST',tokenB,{
      templateCode:'BALANCED',templateVersion:1,expectedVersion:0,
    });
    assert.equal(firstProfile.status,201);
    assert.equal(firstProfile.json.version,1);
    assert.match(firstProfile.json.checksum,/^[a-f0-9]{64}$/);
    const stale = await request('/workspaces/' + security.json.id + '/rule-profiles/versions','POST',tokenB,{
      templateCode:'BALANCED',templateVersion:1,expectedVersion:0,
    });
    assert.equal(stale.status,409);
    const secondProfile = await request('/workspaces/' + security.json.id + '/rule-profiles/versions','POST',tokenB,{
      templateCode:'BALANCED',templateVersion:1,expectedVersion:1,
      overrides:{fairnessWeights:{night:45,weekend:25,holiday:20,preference:10}},
    });
    assert.equal(secondProfile.status,201);
    assert.equal(secondProfile.json.version,2);
    assert.notEqual(secondProfile.json.checksum,firstProfile.json.checksum);
    const profileHistory=await request('/workspaces/' + security.json.id + '/rule-profiles/versions','GET',tokenB);
    assert.equal(profileHistory.status,200);
    assert.deepEqual(profileHistory.json.items.map(item=>item.version),[2,1]);
    assert.equal((await request('/workspaces/' + security.json.id + '/rule-profiles','GET',tokenA)).status,403);
    assert.equal((await prisma.ruleSetVersion.count({where:{organizationId:security.json.id}})),0);


    const invalidIndustry = await request('/workspaces', 'POST', tokenA, {
      organizationName: 'Invalid Fixture', unitName: 'Guard Operations',
      industryCode: 'NOT_REGISTERED',
    });
    assert.equal(invalidIndustry.status, 403);
    const conflict = await request('/workspaces', 'POST', tokenA, {
      organizationName: 'Name A', hospitalName: 'Name B', unitName: 'Emergency',
    });
    assert.equal(conflict.status, 400);
    assert.equal((await request('/workspaces/' + security.json.id, 'GET', tokenA)).status, 403);

    assert.notEqual(workspaceA.json.id, workspaceB.json.id);
    assert.equal(workspaceA.json.timezone, 'Europe/London');
    assert.equal(workspaceB.json.timezone, 'Asia/Dubai');
    const listA = await request('/workspaces', 'GET', tokenA);
    assert.deepEqual(listA.json.map((x) => x.id), [workspaceA.json.id]);
    assert.equal(listA.json[0].role, 'OWNER');
    assert.equal((await request('/workspaces', 'GET', tokenB)).json[0].role, 'OWNER');
    assert.equal((await request('/workspaces/' + workspaceB.json.id, 'GET', tokenA)).status, 403);
    assert.equal((await request('/workspaces/' + workspaceA.json.id, 'GET', tokenB)).status, 403);
    assert.equal((await request('/workspaces/' + workspaceA.json.id)).status, 401);
    assert.equal((await request('/auth/logout', 'POST', tokenA)).status, 200);
    assert.equal((await request('/workspaces', 'GET', tokenA)).status, 401);
    assert.equal((await request('/workspaces/' + workspaceB.json.id, 'GET', tokenB)).status, 200);
  } finally {
    await prisma.auditEvent.deleteMany({ where: { aggregateId: { in: workspaceIds } } });
    await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: workspaceIds } } });
    await prisma.$transaction([
      prisma.employee.deleteMany({ where: { organizationId: { in: workspaceIds } } }),
      prisma.workspaceMembership.deleteMany({ where: { organizationId: { in: workspaceIds } } }),
      prisma.session.deleteMany({ where: { user: { email: { in: [credsA.email, credsB.email] } } } }),
      prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } }),
      prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } }),
      prisma.user.deleteMany({ where: { email: { in: [credsA.email, credsB.email] } } }),
      prisma.authRateLimitBucket.deleteMany({
        where: {
          subjectHash: {
            in: [hashRateLimitSubject(credsA.email), hashRateLimitSubject(credsB.email), hashRateLimitSubject('ip:127.0.0.1')],
          },
        },
      }),
    ]);
    await prisma.$disconnect();
  }
});

test('refresh rotates access tokens and rejects reuse of a previous refresh token', async () => {
  const creds = { email: 'refresh-' + randomUUID() + '@example.test', password: 'long-random-test-password!' };
  const session = await registerAndVerify(creds.email, creds.password);
  const oldAccess = session.accessToken;
  const oldRefresh = session.refreshToken;
  assert.match(oldRefresh, /^[a-f0-9]{64}$/);

  const updated = await request('/auth/refresh', 'POST', null, { refreshToken: oldRefresh });
  assert.equal(updated.status, 200);
  assert.notEqual(updated.json.accessToken, oldAccess);
  assert.notEqual(updated.json.refreshToken, oldRefresh);
  assert.equal((await request('/workspaces', 'GET', oldAccess)).status, 401);
  assert.equal((await request('/workspaces', 'GET', updated.json.accessToken)).status, 200);

  const replay = await request('/auth/refresh', 'POST', null, { refreshToken: oldRefresh });
  assert.equal(replay.status, 401);
  assert.equal((await request('/workspaces', 'GET', updated.json.accessToken)).status, 401);
});

test('workspace creation commits membership, audit and outbox atomically', async () => {
  const prisma = new PrismaClient();
  const creds = { email: 'audit-' + randomUUID() + '@example.test', password: 'long-random-test-password!' };
  let workspaceId;
  try {
    const session = await registerAndVerify(creds.email, creds.password);
    const response = await request('/workspaces', 'POST', session.accessToken, {
      hospitalName: 'Synthetic test facility',
      unitName: 'Surgery',
    });
    assert.equal(response.status, 201);
    workspaceId = response.json.id;
    assert.equal(await prisma.workspaceMembership.count({ where: { organizationId: workspaceId, active: true, role: 'OWNER' } }), 1);
    assert.equal(await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: 'workspace.created' } }), 1);
    assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspaceId, eventType: 'tenancy.workspace.created' } }), 1);
  } finally {
    if (workspaceId) {
      await prisma.auditEvent.deleteMany({ where: { aggregateId: workspaceId } });
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: workspaceId } });
      await prisma.department.deleteMany({ where: { organizationId: workspaceId } });
      await prisma.organization.deleteMany({ where: { id: workspaceId } });
    }
    await prisma.user.deleteMany({ where: { email: creds.email } });
    await prisma.authRateLimitBucket.deleteMany({
      where: { subjectHash: { in: [hashRateLimitSubject(creds.email), hashRateLimitSubject('ip:127.0.0.1')] } },
    });
    await prisma.$disconnect();
  }
});
