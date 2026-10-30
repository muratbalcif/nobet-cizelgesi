import { SubscriptionStatus } from './subscription-policy';

export type BillingAction = 'START_TRIAL' | 'ACTIVATE' | 'RENEW' | 'SCHEDULE_CANCEL' | 'CANCEL' | 'EXPIRE';
export interface LifecycleState {
  readonly status: SubscriptionStatus;
  readonly periodEndsAt: Date;
  readonly trialEndsAt: Date | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly version: number;
}
/** Pure state transition; production mutations must be performed with optimistic locking,
 * trusted provider signature and a durable idempotent receipt in one DB transaction.
 */
export function transitionSubscription(state: LifecycleState, action: BillingAction, at: Date, nextPeriodEnd?: Date): LifecycleState {
  if (!Number.isFinite(at.getTime())) throw new Error('BILLING_DATE_INVALID');
  if (nextPeriodEnd && nextPeriodEnd <= at) throw new Error('BILLING_PERIOD_INVALID');
  if (action === 'SCHEDULE_CANCEL' && !['TRIALING', 'ACTIVE'].includes(state.status)) throw new Error('BILLING_TRANSITION_INVALID');
  if (action === 'RENEW' && state.status !== 'ACTIVE') throw new Error('BILLING_TRANSITION_INVALID');
  if (action === 'START_TRIAL' && state.status !== 'EXPIRED') throw new Error('BILLING_TRANSITION_INVALID');
  if (action === 'ACTIVATE' && !['TRIALING', 'PAST_DUE', 'EXPIRED', 'ACTIVE'].includes(state.status)) throw new Error('BILLING_TRANSITION_INVALID');
  if ((action === 'RENEW' || action === 'ACTIVATE' || action === 'START_TRIAL') && !nextPeriodEnd) throw new Error('BILLING_PERIOD_REQUIRED');
  const status: SubscriptionStatus = action === 'START_TRIAL' ? 'TRIALING'
    : action === 'ACTIVATE' || action === 'RENEW' ? 'ACTIVE'
    : action === 'CANCEL' ? 'CANCELED'
    : action === 'EXPIRE' ? 'EXPIRED' : state.status;
  return {
    status,
    periodEndsAt: nextPeriodEnd ?? state.periodEndsAt,
    trialEndsAt: action === 'START_TRIAL' ? nextPeriodEnd! : state.trialEndsAt,
    cancelAtPeriodEnd: action === 'SCHEDULE_CANCEL' ? true
      : ['ACTIVATE', 'RENEW', 'START_TRIAL'].includes(action) ? false : state.cancelAtPeriodEnd,
    version: state.version + 1,
  };
}
