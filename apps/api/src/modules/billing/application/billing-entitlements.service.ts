import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import { effectivePlan, Feature, limitReason, monthlyPeriodKey, PLAN_ENTITLEMENTS } from '../domain/subscription-policy';

/** Admission policy. Existing tenants with no subscription are grandfathered.
 * Write-side quota reservation inside the same business transaction remains mandatory
 * before enabling real paid billing; this read-side check does not solve races.
 */
@Injectable()
export class BillingEntitlementsService {
  constructor(private readonly db: PrismaService) {}

  async assertWritable(organizationId: string, at = new Date()): Promise<void> {
    const subscription = await this.db.workspaceSubscription.findUnique({ where: { organizationId } });
    if (effectivePlan(subscription, at) === 'READ_ONLY') {
      throw new ForbiddenException('BILLING_SUBSCRIPTION_READ_ONLY');
    }
  }

  async assertFeature(organizationId: string, feature: Feature, at = new Date()): Promise<void> {
    const subscription = await this.db.workspaceSubscription.findUnique({ where: { organizationId } });
    const plan = effectivePlan(subscription, at);
    if (plan === 'READ_ONLY') throw new ForbiddenException('BILLING_SUBSCRIPTION_READ_ONLY');
    const entitlements = PLAN_ENTITLEMENTS[plan];
    let used = 0;
    if (feature === 'employee:create') {
      used = await this.db.employee.count({ where: { organizationId, active: true } });
    } else if (feature === 'schedule:generate') {
      const monthKey = monthlyPeriodKey(at);
      const monthStart = new Date(`${monthKey}-01T00:00:00.000Z`);
      const monthEnd = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1));
      used = await this.db.generationJob.count({ where: { organizationId, createdAt: { gte: monthStart, lt: monthEnd } } });
    }
    const reason = limitReason(feature, entitlements, used);
    if (reason) throw new ForbiddenException(reason);
  }

  async report(organizationId: string, userId: string, at = new Date()) {
    const subscription = await this.db.workspaceSubscription.findUnique({ where: { organizationId } });
    const plan = effectivePlan(subscription, at);
    const subscribedPlan = subscription?.planCode;
    const entitlements = plan === 'READ_ONLY'
      ? subscribedPlan && Object.prototype.hasOwnProperty.call(PLAN_ENTITLEMENTS, subscribedPlan)
        ? PLAN_ENTITLEMENTS[subscribedPlan as keyof typeof PLAN_ENTITLEMENTS]
        : PLAN_ENTITLEMENTS.TRIAL
      : PLAN_ENTITLEMENTS[plan];
    const monthKey = monthlyPeriodKey(at);
    const monthStart = new Date(`${monthKey}-01T00:00:00.000Z`);
    const monthEnd = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1));
    const [employees, generations, ownedWorkspaces] = await Promise.all([
      this.db.employee.count({ where: { organizationId, active: true } }),
      this.db.generationJob.count({ where: { organizationId, createdAt: { gte: monthStart, lt: monthEnd } } }),
      this.db.workspaceMembership.count({ where: { userId, role: 'OWNER', active: true } }),
    ]);
    return {
      workspaceId: organizationId,
      plan,
      status: subscription?.status ?? 'GRANDFATHERED',
      trialEndsAt: subscription?.trialEndsAt ?? null,
      periodEndsAt: subscription?.periodEndsAt ?? null,
      cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd ?? false,
      usage: { activeEmployees: employees, ownedWorkspaces, generationsThisMonth: generations, periodKey: monthKey },
      limits: entitlements,
      billingEnabled: false,
      message: plan === 'READ_ONLY' ? 'Abonelik süresi doldu. Önceki çizelgeler ve raporlar görüntülenebilir.' : null,
    };
  }
}
