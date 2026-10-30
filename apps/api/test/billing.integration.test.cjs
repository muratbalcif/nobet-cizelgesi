const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { Test } = require('@nestjs/testing');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { configureApi } = require('../dist/shared/http/configure-api');

const db = new PrismaClient();
const emails = new Set();
const messages = [];
const emailSender = {
  async sendVerificationEmail(email, token) { messages.push({email,token}); },
  async sendPasswordResetEmail() {},
};
let app, base;

async function api(path, method='GET', token, body) {
  const response = await fetch(base + path, {
    method, headers: {
      ...(token ? {authorization: `Bearer ${token}`} : {}),
      ...(body ? {'content-type':'application/json'} : {}),
    }, body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  return {status:response.status,data};
}
async function user(prefix) {
  const email = `${prefix}-${randomUUID()}@example.test`;
  emails.add(email);
  const password = 'correct-horse-battery-staple!';
  assert.equal((await api('/auth/register','POST',undefined,{email,password})).status,202);
  const verification = messages.findLast(item=>item.email===email);
  assert.ok(verification);
  assert.equal((await api('/auth/verify-email','POST',undefined,{token:verification.token})).status,200);
  const login = await api('/auth/login','POST',undefined,{email,password});
  assert.equal(login.status,200);
  return login.data.accessToken;
}
async function workspace(token) {
  const result = await api('/workspaces','POST',token,{
    hospitalName: 'Synthetic Billing Hospital', unitName:'Synthetic Billing Unit',
  });
  assert.equal(result.status,201);
  return result.data.id;
}
before(async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  assert.ok(['127.0.0.1','localhost','::1'].includes(url.hostname));
  assert.ok(/test|integration|ci/i.test(url.pathname) || (process.env.CI === 'true' && url.pathname === '/nobet'),
    'Use a disposable test database; CI may use its ephemeral nobet database');
  const module = await Test.createTestingModule({imports:[AppModule]})
    .overrideProvider(IDENTITY_EMAIL_SENDER).useValue(emailSender).compile();
  app=module.createNestApplication();
  app.setGlobalPrefix('v1');
  configureApi(app);
  await app.listen(0,'127.0.0.1');
  base=`http://127.0.0.1:${app.getHttpServer().address().port}/v1`;
});
after(async () => {
  if (app) await app.close();
  const users=await db.user.findMany({where:{email:{in:[...emails]}},select:{id:true}});
  const ids=users.map(item=>item.id);
  const memberships=await db.workspaceMembership.findMany({
    where:{userId:{in:ids}},select:{organizationId:true},
  });
  const workspaceIds=memberships.map(item=>item.organizationId);
  if (workspaceIds.length) {
    await db.auditEvent.deleteMany({where:{organizationId:{in:workspaceIds}}});
    await db.outboxEvent.deleteMany({where:{organizationId:{in:workspaceIds}}});
    await db.employee.deleteMany({where:{organizationId:{in:workspaceIds}}});
    await db.department.deleteMany({where:{organizationId:{in:workspaceIds}}});
    await db.workspaceMembership.deleteMany({where:{organizationId:{in:workspaceIds}}});
    await db.organization.deleteMany({where:{id:{in:workspaceIds}}});
  }
  if (ids.length) {
    await db.session.deleteMany({where:{userId:{in:ids}}});
    await db.user.deleteMany({where:{id:{in:ids}}});
  }
  await db.$disconnect();
});
test('trial is isolated, quota enforced, expiration preserves reads and previous records', async () => {
  const a=await user('billing-owner-a');
  const b=await user('billing-owner-b');
  const tenantA=await workspace(a);
  const tenantB=await workspace(b);
  assert.equal((await api(`/workspaces/${tenantA}/billing`,'GET')).status,401);
  assert.equal((await api(`/workspaces/${tenantA}/billing`,'GET',b)).status,403);
  const summaryA=await api(`/workspaces/${tenantA}/billing`,'GET',a);
  const summaryB=await api(`/workspaces/${tenantB}/billing`,'GET',b);
  assert.equal(summaryA.status,200);
  assert.equal(summaryA.data.plan,'TRIAL');
  assert.equal(summaryA.data.limits.maxActiveEmployees,20);
  assert.equal(summaryB.data.usage.activeEmployees,0);
  for(let i=0;i<20;i++) {
    const created=await api(`/workspaces/${tenantA}/employees`,'POST',a,{
      fullName:`Sentetik Hemşire ${String(i+1).padStart(2,'0')}`,
      profession:'NURSE',
    });
    assert.equal(created.status,201, JSON.stringify(created.data));
  }
  const denied=await api(`/workspaces/${tenantA}/employees`,'POST',a,{
    fullName:'Sentetik Hemşire 21',profession:'NURSE',
  });
  assert.equal(denied.status,403);
  assert.equal(await db.employee.count({where:{organizationId:tenantA,active:true}}),20);
  assert.equal(await db.employee.count({where:{organizationId:tenantB}}),0);
  const spare = await db.employee.findFirstOrThrow({where:{organizationId:tenantA},select:{id:true}});
  await db.employee.update({where:{id:spare.id},data:{active:false}});
  const competing = await Promise.all(['A','B'].map(suffix => api(`/workspaces/${tenantA}/employees`,'POST',a,{
    fullName:`Sentetik Yarış ${suffix}`,profession:'NURSE',
  })));
  assert.deepEqual(competing.map(item=>item.status).sort(),[201,403]);
  assert.equal(await db.employee.count({where:{organizationId:tenantA,active:true}}),20);
  const secondOwnedWorkspace = await workspace(a);
  assert.ok(secondOwnedWorkspace !== tenantA);
  const third = await api('/workspaces','POST',a,{
    hospitalName:'Sentetik Fazla Çalışma Alanı',unitName:'Üçüncü Birim',
  });
  assert.equal(third.status,403);

  await db.workspaceSubscription.update({
    where:{organizationId:tenantA},
    data:{status:'EXPIRED'},
  });
  assert.equal((await api(`/workspaces/${tenantA}/billing`,'GET',a)).data.plan,'READ_ONLY');
  assert.equal((await api(`/workspaces/${tenantA}/dashboard`,'GET',a)).status,200);
  assert.equal((await api(`/workspaces/${tenantA}/employees`,'POST',a,{
    fullName:'Yeni Sentetik', profession:'NURSE',
  })).status,403);
  assert.equal((await api(`/workspaces/${tenantB}/billing`,'GET',b)).data.plan,'TRIAL');
});
