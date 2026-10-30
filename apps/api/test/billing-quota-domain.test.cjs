const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertTenantQuota } = require('../dist/modules/billing/infrastructure/prisma-billing-quota');

function fakeTransaction({ plan='TRIAL', status='TRIALING', used=0 } = {}) {
  const calls = [];
  const future = new Date('2099-11-01T00:00:00Z');
  return {
    calls,
    $queryRaw: async () => { calls.push('tenant-lock'); return []; },
    workspaceSubscription: { findUnique: async ({where}) => {
      calls.push(`subscription:${where.organizationId}`);
      return {planCode:plan,status,trialEndsAt:future,periodEndsAt:future,cancelAtPeriodEnd:false};
    } },
    employee: { count: async ({where}) => { calls.push(`employees:${where.organizationId}`); return used; } },
    generationJob: { count: async ({where}) => { calls.push(`generations:${where.organizationId}`); return used; } },
  };
}
test('employee quota is checked with tenant scoped count inside transaction', async () => {
  const tx = fakeTransaction({used:19});
  await assertTenantQuota(tx,'tenant-one','employee:create',1,new Date('2026-10-30'));
  assert.deepEqual(tx.calls,['tenant-lock','subscription:tenant-one','employees:tenant-one']);
  await assert.rejects(assertTenantQuota(fakeTransaction({used:19}),'tenant-two','employee:create',2,new Date('2026-10-30')), error =>
    error.getResponse()?.message === 'BILLING_EMPLOYEE_LIMIT_REACHED');
});
test('bulk imports cannot exceed quota by passing a high additional count', async () => {
  await assert.rejects(assertTenantQuota(fakeTransaction({used:18}),'tenant-one','employee:create',3), error =>
    error.getResponse()?.message === 'BILLING_EMPLOYEE_LIMIT_REACHED');
});
test('generation requests use job count in same tenant and calendar month', async () => {
  const tx=fakeTransaction({used:19});
  await assertTenantQuota(tx,'tenant-one','schedule:generate');
  assert.deepEqual(tx.calls,['tenant-lock','subscription:tenant-one','generations:tenant-one']);
  await assert.rejects(assertTenantQuota(fakeTransaction({used:20}),'tenant-one','schedule:generate'), error =>
    error.getResponse()?.message === 'BILLING_GENERATION_LIMIT_REACHED');
});
test('expired tenant is stopped before querying person or job usage', async () => {
  const tx=fakeTransaction({status:'EXPIRED'});
  await assert.rejects(assertTenantQuota(tx,'tenant-one','employee:create'), error =>
    error.getResponse()?.message === 'BILLING_SUBSCRIPTION_READ_ONLY');
  assert.deepEqual(tx.calls,['tenant-lock','subscription:tenant-one']);
});
