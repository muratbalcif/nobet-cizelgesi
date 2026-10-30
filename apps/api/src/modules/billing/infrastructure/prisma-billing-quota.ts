import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { effectivePlan, Feature, limitReason, monthlyPeriodKey, PLAN_ENTITLEMENTS } from '../domain/subscription-policy';

/** Must be invoked in the SAME transaction as the protected write.
 * Every employee/import/generation write uses one tenant advisory transaction lock,
 * serializing concurrent writers without sharing quota across tenants.
 */
export async function assertTenantQuota(
  tx: Prisma.TransactionClient,
  organizationId: string,
  feature: Feature,
  additional = 1,
  at = new Date(),
): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0)) IS NULL AS locked`);
  const subscription = await tx.workspaceSubscription.findUnique({ where: { organizationId } });
  const plan = effectivePlan(subscription, at);
  if (plan === 'READ_ONLY') throw new ForbiddenException('BILLING_SUBSCRIPTION_READ_ONLY');
  const entitlements = PLAN_ENTITLEMENTS[plan];
  let used = 0;
  if (feature === 'employee:create') {
    used = await tx.employee.count({ where: { organizationId, active: true } });
  } else if (feature === 'schedule:generate') {
    const key = monthlyPeriodKey(at);
    const from = new Date(`${key}-01T00:00:00.000Z`);
    const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    used = await tx.generationJob.count({ where: { organizationId, createdAt: { gte: from, lt: to } } });
  }
  const ceiling = feature === 'employee:create' ? entitlements.maxActiveEmployees
    : feature === 'schedule:generate' ? entitlements.monthlyGenerations : null;
  if (additional < 0 || !Number.isSafeInteger(additional)) throw new ForbiddenException('BILLING_QUOTA_REQUEST_INVALID');
  if (ceiling !== null && used + additional > ceiling) {
    throw new ForbiddenException(feature === 'employee:create' ? 'BILLING_EMPLOYEE_LIMIT_REACHED' : 'BILLING_GENERATION_LIMIT_REACHED');
  }
  const reason = limitReason(feature, entitlements, used);
  if (reason) throw new ForbiddenException(reason);
}
