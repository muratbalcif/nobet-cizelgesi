const { test } = require('node:test');
const assert = require('node:assert/strict');
const { effectivePlan, limitReason, monthlyPeriodKey, PLAN_ENTITLEMENTS } = require('../dist/modules/billing/domain/subscription-policy');
const { transitionSubscription } = require('../dist/modules/billing/domain/subscription-lifecycle');

const now = new Date('2026-10-30T12:00:00.000Z');
const future = new Date('2026-11-30T12:00:00.000Z');
const yesterday = new Date('2026-10-29T12:00:00.000Z');
const trial = { planCode:'TRIAL', status:'TRIALING', trialEndsAt:future, periodEndsAt:future, cancelAtPeriodEnd:false };
test('existing tenants are explicitly grandfathered and cross-workspace limits do not share state', () => {
  assert.equal(effectivePlan(null, now), 'LEGACY');
  assert.equal(effectivePlan(trial, now), 'TRIAL');
  assert.equal(limitReason('employee:create', PLAN_ENTITLEMENTS.TRIAL, 19), null);
  assert.equal(limitReason('employee:create', PLAN_ENTITLEMENTS.TRIAL, 20), 'BILLING_EMPLOYEE_LIMIT_REACHED');
  assert.equal(limitReason('employee:create', PLAN_ENTITLEMENTS.STANDARD, 20), null);
});
test('expiration and cancellation turn a tenant read-only without data deletion', () => {
  assert.equal(effectivePlan({...trial,trialEndsAt:yesterday}, now), 'READ_ONLY');
  assert.equal(effectivePlan({...trial,status:'CANCELED'}, now), 'READ_ONLY');
  assert.equal(effectivePlan({...trial,status:'PAST_DUE'}, now), 'READ_ONLY');
  assert.equal(effectivePlan({...trial,status:'ACTIVE',planCode:'STANDARD',periodEndsAt:yesterday}, now), 'READ_ONLY');
  assert.equal(effectivePlan({...trial,status:'ACTIVE',planCode:'STANDARD'}, now), 'STANDARD');
  assert.equal(effectivePlan({...trial,planCode:'NOT_A_PLAN'}, now), 'READ_ONLY');
});
test('export and advanced rules permissions are independent from hard limits', () => {
  assert.equal(limitReason('schedule:export', PLAN_ENTITLEMENTS.TRIAL, 0), null);
  assert.equal(limitReason('rules:advanced', PLAN_ENTITLEMENTS.TRIAL, 0), 'BILLING_ADVANCED_RULES_NOT_INCLUDED');
  assert.equal(limitReason('rules:advanced', PLAN_ENTITLEMENTS.STANDARD, 0), null);
  assert.equal(limitReason('schedule:generate', PLAN_ENTITLEMENTS.TRIAL, 20), 'BILLING_GENERATION_LIMIT_REACHED');
  assert.equal(limitReason('schedule:generate', PLAN_ENTITLEMENTS.ENTERPRISE, 999), null);
  assert.equal(monthlyPeriodKey(now), '2026-10');
});
test('subscription state machine increments version and rejects illegal renewal', () => {
  const initial = {status:'TRIALING',periodEndsAt:future,trialEndsAt:future,cancelAtPeriodEnd:false,version:1};
  const pending = transitionSubscription(initial,'SCHEDULE_CANCEL',now);
  assert.equal(pending.cancelAtPeriodEnd,true);
  assert.equal(pending.version,2);
  const canceled = transitionSubscription(pending,'CANCEL',now);
  assert.equal(canceled.status,'CANCELED');
  assert.throws(()=>transitionSubscription(canceled,'RENEW',now,future),/BILLING_TRANSITION_INVALID/);
  const active = transitionSubscription(initial,'ACTIVATE',now,future);
  assert.equal(active.status,'ACTIVE');
  assert.equal(active.cancelAtPeriodEnd,false);
});
