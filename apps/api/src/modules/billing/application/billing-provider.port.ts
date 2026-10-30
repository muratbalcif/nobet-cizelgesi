/** Payment-provider-neutral contract. No live checkout, capture or webhook route is enabled. */
export interface VerifiedBillingEvent {
  provider: string;
  eventId: string;
  subscriptionReference: string;
  occurredAt: Date;
  periodEndsAt?: Date;
  planCode?: 'TRIAL' | 'STANDARD' | 'ENTERPRISE';
  kind: 'PERIOD_STARTED' | 'PERIOD_ENDED' | 'CANCELLATION_SCHEDULED' | 'CANCELED';
}
export interface BillingProviderPort {
  readonly name: string;
  /** Reject every unsigned/tampered event before any state mutation. */
  verifyWebhook(rawBody: Buffer, signatureHeaders: Readonly<Record<string, string | undefined>>): Promise<VerifiedBillingEvent>;
  /** Must be idempotent at the provider and reconciliation layers. */
  createCheckout(input: { billingAccountId: string; planCode: string; idempotencyKey: string }): Promise<{ redirectUrl: string }>;
}
export const BILLING_PROVIDER = Symbol('BILLING_PROVIDER');
