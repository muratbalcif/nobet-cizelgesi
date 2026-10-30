import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { VerifiedBillingEvent } from './billing-provider.port';
import { transitionSubscription } from '../domain/subscription-lifecycle';
import { PlanCode } from '../domain/subscription-policy';

/** Internal processor only. An external provider adapter MUST verify the raw-body signature
 * before invoking this service; no unauthenticated webhook endpoint is registered.
 */
@Injectable()
export class BillingEventProcessor {
  constructor(private readonly db: PrismaService,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly audit: AuditOutboxWriter) {}

  async applyVerified(event: VerifiedBillingEvent, rawBody: Buffer) {
    if (!event.provider || !event.eventId || !event.subscriptionReference || !Buffer.isBuffer(rawBody)) {
      throw new ConflictException('BILLING_EVENT_INVALID');
    }
    const payloadHash = createHash('sha256').update(rawBody).digest('hex');
    return this.db.$transaction(async (tx) => {
      const receipt = await tx.billingWebhookReceipt.findUnique({
        where: { provider_eventId: { provider: event.provider, eventId: event.eventId } },
      });
      if (receipt) {
        if (receipt.payloadHash !== payloadHash) throw new ConflictException('BILLING_EVENT_REPLAY_MISMATCH');
        return { processed: receipt.status === 'PROCESSED', replayed: true };
      }
      const subscription = await tx.workspaceSubscription.findUnique({
        where: { provider_providerRef: { provider: event.provider, providerRef: event.subscriptionReference } },
      });
      if (!subscription) throw new NotFoundException('BILLING_SUBSCRIPTION_NOT_FOUND');
      const action = event.kind === 'PERIOD_STARTED' ? 'ACTIVATE'
        : event.kind === 'PERIOD_ENDED' ? 'EXPIRE'
        : event.kind === 'CANCELLATION_SCHEDULED' ? 'SCHEDULE_CANCEL' : 'CANCEL';
      const state = transitionSubscription({
        status: subscription.status as 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'EXPIRED',
        periodEndsAt: subscription.periodEndsAt,
        trialEndsAt: subscription.trialEndsAt,
        cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
        version: subscription.version,
      }, action, event.occurredAt, event.periodEndsAt);
      const allowed: readonly string[] = ['TRIAL', 'STANDARD', 'ENTERPRISE'];
      if (event.planCode && !allowed.includes(event.planCode)) throw new ConflictException('BILLING_PLAN_INVALID');
      const changed = await tx.workspaceSubscription.updateMany({
        where: { id: subscription.id, organizationId: subscription.organizationId, version: subscription.version },
        data: { status: state.status, version: state.version, periodEndsAt: state.periodEndsAt,
          trialEndsAt: state.trialEndsAt, cancelAtPeriodEnd: state.cancelAtPeriodEnd,
          ...(event.planCode ? { planCode: event.planCode as PlanCode } : {}) },
      });
      if (changed.count !== 1) throw new ConflictException('BILLING_VERSION_CONFLICT');
      await tx.billingWebhookReceipt.create({
        data: { id: randomUUID(), provider: event.provider, eventId: event.eventId,
          organizationId: subscription.organizationId, payloadHash, status: 'PROCESSED', attempts: 1 },
      });
      await this.audit.append(tx, {
        eventId: randomUUID(),
        actorId: 'system:billing',
        organizationId: subscription.organizationId,
        action: 'billing.subscription.changed',
        eventType: 'billing.subscription.changed',
        aggregateType: 'WorkspaceSubscription',
        aggregateId: subscription.id,
        correlationId: `billing:${payloadHash.slice(0, 24)}`,
        requestId: `billing:${payloadHash.slice(0, 24)}`,
        payload: { workspaceId: subscription.organizationId, status: state.status,
          planCode: event.planCode ?? subscription.planCode, version: state.version },
      });
      return { processed: true, replayed: false };
    });
  }
}
