/** Pure billing policy; plans are product configuration, not legal guarantees. */
export type PlanCode = 'TRIAL' | 'STANDARD' | 'ENTERPRISE' | 'LEGACY';
export type SubscriptionStatus = 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'EXPIRED';
export type Feature = 'employee:create' | 'schedule:generate' | 'schedule:export' | 'rules:advanced';
export interface Entitlements {
  maxActiveEmployees: number | null;
  maxWorkspaces: number | null;
  monthlyGenerations: number | null;
  allowExport: boolean;
  allowAdvancedRules: boolean;
}
export interface SubscriptionState {
  planCode: string;
  status: string;
  trialEndsAt: Date | null;
  periodEndsAt: Date;
  cancelAtPeriodEnd: boolean;
}
export const PLAN_ENTITLEMENTS: Readonly<Record<PlanCode, Readonly<Entitlements>>> = Object.freeze({
  TRIAL: Object.freeze({ maxActiveEmployees: 20, maxWorkspaces: 2, monthlyGenerations: 20, allowExport: true, allowAdvancedRules: false }),
  STANDARD: Object.freeze({ maxActiveEmployees: 100, maxWorkspaces: 5, monthlyGenerations: 200, allowExport: true, allowAdvancedRules: true }),
  ENTERPRISE: Object.freeze({ maxActiveEmployees: null, maxWorkspaces: null, monthlyGenerations: null, allowExport: true, allowAdvancedRules: true }),
  LEGACY: Object.freeze({ maxActiveEmployees: null, maxWorkspaces: null, monthlyGenerations: null, allowExport: true, allowAdvancedRules: true }),
});
export function effectivePlan(subscription: SubscriptionState | null, at = new Date()): PlanCode | 'READ_ONLY' {
  // Existing tenant without subscription remains untouched until explicit migration.
  if (!subscription) return 'LEGACY';
  if (subscription.status === 'CANCELED' || subscription.status === 'EXPIRED') return 'READ_ONLY';
  if (subscription.status === 'TRIALING' && (!subscription.trialEndsAt || subscription.trialEndsAt <= at)) return 'READ_ONLY';
  if (subscription.status === 'ACTIVE' && subscription.periodEndsAt <= at) return 'READ_ONLY';
  if (subscription.status === 'PAST_DUE') return 'READ_ONLY';
  if (!['TRIALING', 'ACTIVE'].includes(subscription.status)) return 'READ_ONLY';
  if (subscription.cancelAtPeriodEnd && subscription.periodEndsAt <= at) return 'READ_ONLY';
  if (!Object.prototype.hasOwnProperty.call(PLAN_ENTITLEMENTS, subscription.planCode)) return 'READ_ONLY';
  return subscription.planCode as PlanCode;
}
export function limitReason(feature: Feature, entitlement: Entitlements, used: number): string | null {
  if (feature === 'schedule:export') return entitlement.allowExport ? null : 'BILLING_EXPORT_NOT_INCLUDED';
  if (feature === 'rules:advanced') return entitlement.allowAdvancedRules ? null : 'BILLING_ADVANCED_RULES_NOT_INCLUDED';
  const cap = feature === 'employee:create' ? entitlement.maxActiveEmployees : entitlement.monthlyGenerations;
  if (cap === null) return null;
  return used >= cap ? feature === 'employee:create' ? 'BILLING_EMPLOYEE_LIMIT_REACHED' : 'BILLING_GENERATION_LIMIT_REACHED' : null;
}
export function monthlyPeriodKey(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}
