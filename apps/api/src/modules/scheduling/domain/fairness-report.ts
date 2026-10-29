export interface FairnessAssignment { employeeId: string; verificationStatus?: string }
export interface FairnessShift {
  startsAt: string; endsAt: string; localDate: string; shiftPeriod: string | null;
  assignments: FairnessAssignment[]; warningCodes?: string[];
  scheduleId: string; revisionId: string;
}
export interface FairnessPerson {
  id: string; fullName: string; fte: number; historicalMinutes: number;
}
export interface FairnessWeights {
  totalShiftWeight: number; nightWeight: number; weekendWeight: number;
  holidayWeight: number; historyWeight: number;
}
export interface FairnessRow {
  employeeId: string; fullName: string; fte: number; shiftCount: number;
  totalMinutes: number; nightCount: number; weekendCount: number;
  holidayCount: number; historicalMinutes: number; targetMinutes: number;
  deviationMinutes: number; deviationPercent: number | null;
  preferenceSatisfactionPercent: null; external: false; verificationStatus: 'VERIFIED' | 'UNVERIFIED';
  imbalanceComponents: Record<string, number>; weightedImbalanceScore: number;
}
export interface FairnessInput {
  people: FairnessPerson[]; shifts: FairnessShift[]; holidayDates: string[];
  weights: FairnessWeights;
}
const round = (value: number) => Math.round(value * 100) / 100;
function durationMinutes(start: string, end: string): number {
  const a = Date.parse(start); const b = Date.parse(end);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) throw new Error('INVALID_SHIFT_WINDOW');
  return (b - a) / 60000;
}
export function calculateFairnessReport(input: FairnessInput) {
  const holidayDates = new Set(input.holidayDates);
  const rows = new Map<string, FairnessRow>();
  const totalFte = input.people.reduce((acc, p) => acc + Math.max(0, p.fte), 0);
  let totalMinutes = 0;
  const counted = new Set<string>();
  for (const shift of input.shifts) {
    const minutes = durationMinutes(shift.startsAt, shift.endsAt);
    const holiday = holidayDates.has(shift.localDate);
    const weekday = new Date(shift.localDate + 'T12:00:00Z').getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    for (const assignment of shift.assignments) {
      if (!input.people.some(p => p.id === assignment.employeeId)) continue;
      const key = JSON.stringify([shift.revisionId, shift.scheduleId, shift.startsAt, shift.endsAt, assignment.employeeId]);
      if (counted.has(key)) throw new Error('DUPLICATE_FAIRNESS_ASSIGNMENT');
      counted.add(key);
      totalMinutes += minutes;
    }
    if (holiday && weekend) { /* Categories intentionally counted separately; no double-count in total minutes. */ }
  }
  for (const p of input.people) {
    const fte = Math.max(0, p.fte);
    const target = totalFte > 0 ? (totalMinutes * fte) / totalFte : 0;
    rows.set(p.id, { employeeId:p.id, fullName:p.fullName, fte, shiftCount:0,
      totalMinutes:0, nightCount:0, weekendCount:0, holidayCount:0,
      historicalMinutes:p.historicalMinutes, targetMinutes:round(target),
      deviationMinutes:0, deviationPercent:null, preferenceSatisfactionPercent:null,
      external:false, verificationStatus:'VERIFIED', imbalanceComponents:{}, weightedImbalanceScore:0 });
  }
  for (const shift of input.shifts) {
    const minutes = durationMinutes(shift.startsAt, shift.endsAt);
    const weekday = new Date(shift.localDate + 'T12:00:00Z').getUTCDay();
    for (const assignment of shift.assignments) {
      const row = rows.get(assignment.employeeId);
      if (!row) continue;
      row.shiftCount++;
      row.totalMinutes += minutes;
      if (shift.shiftPeriod === 'NIGHT') row.nightCount++;
      if (weekday === 0 || weekday === 6) row.weekendCount++;
      if (holidayDates.has(shift.localDate)) row.holidayCount++;
      if (assignment.verificationStatus !== 'VERIFIED' || shift.warningCodes?.includes('UNVERIFIED_EXTERNAL')) {
        row.verificationStatus = 'UNVERIFIED';
      }
    }
  }
  const result = [...rows.values()];
  const count = result.length || 1;
  const mean = (key: 'shiftCount' | 'nightCount' | 'weekendCount' | 'holidayCount' | 'historicalMinutes') =>
    result.reduce((sum,r)=>sum + r[key],0)/count;
  for (const row of result) {
    row.deviationMinutes = round(row.totalMinutes - row.targetMinutes);
    row.deviationPercent = row.targetMinutes > 0 ? round(100 * row.deviationMinutes / row.targetMinutes) : null;
    const components = {
      totalShift: Math.abs(row.shiftCount - mean('shiftCount')),
      night: Math.abs(row.nightCount - mean('nightCount')),
      weekend: Math.abs(row.weekendCount - mean('weekendCount')),
      holiday: Math.abs(row.holidayCount - mean('holidayCount')),
      history: Math.abs(row.historicalMinutes - mean('historicalMinutes')) / 720,
    };
    row.imbalanceComponents = Object.fromEntries(Object.entries(components).map(([k,v])=>[k,round(v)]));
    row.weightedImbalanceScore = round(
      components.totalShift*input.weights.totalShiftWeight +
      components.night*input.weights.nightWeight +
      components.weekend*input.weights.weekendWeight +
      components.holiday*input.weights.holidayWeight +
      components.history*input.weights.historyWeight
    );
  }
  return { rows: result.sort((a,b)=>a.fullName.localeCompare(b.fullName, 'tr')),
    totals: { assignments:result.reduce((sum,r)=>sum+r.shiftCount,0),
      minutes:result.reduce((sum,r)=>sum+r.totalMinutes,0),
      night:result.reduce((sum,r)=>sum+r.nightCount,0),
      weekend:result.reduce((sum,r)=>sum+r.weekendCount,0),
      holiday:result.reduce((sum,r)=>sum+r.holidayCount,0) },
    scoring: { kind:'DESCRIPTIVE_HEURISTIC', lowerIsBetter:true,
      notes:'Weighted deviation describes distribution; it is NOT the solver objective and does not certify fairness or legal compliance.' },
  };
}
