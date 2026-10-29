export interface FairnessAssignment { employeeId: string; verificationStatus?: string }
export interface FairnessShift {
  shiftId: string; startsAt: string; endsAt: string; localDate: string; shiftPeriod: string | null;
  assignments: FairnessAssignment[]; warningCodes?: string[];
  scheduleId: string; revisionId: string;
}
export interface FairnessPerson {
  id: string; fullName: string; fte: number; historicalMinutes: number; active: boolean;
}
export interface FairnessPreference {
  employeeId: string; code: 'DAY' | 'NIGHT' | 'WEEKEND'; startsAt: string; endsAt: string;
}
export interface FairnessWeights {
  totalShiftWeight: number; nightWeight: number; weekendWeight: number;
  holidayWeight: number; historyWeight: number;
}
export interface FairnessRow {
  employeeId: string; fullName: string; fte: number; active: boolean; targetEligible: boolean;
  shiftCount: number; totalMinutes: number; nightCount: number; weekendCount: number;
  holidayCount: number; historicalMinutes: number; targetMinutes: number | null;
  deviationMinutes: number | null; deviationPercent: number | null;
  preferenceSatisfactionPercent: number | null; preferenceCount: number;
  preferenceSatisfiedCount: number;
  external: false; verificationStatus: 'VERIFIED' | 'UNVERIFIED';
  imbalanceComponents: Record<string, number>; weightedImbalanceScore: number;
}
export interface FairnessInput {
  people: FairnessPerson[]; shifts: FairnessShift[]; holidayDates: string[];
  preferences?: FairnessPreference[]; weights: FairnessWeights;
}
const round = (value: number) => Math.round(value * 100) / 100;
function parsed(value: string): number {
  const instant = Date.parse(value);
  if (!Number.isFinite(instant)) throw new Error('INVALID_SHIFT_WINDOW');
  return instant;
}
function durationMinutes(start: string, end: string): number {
  const a = parsed(start); const b = parsed(end);
  if (b <= a) throw new Error('INVALID_SHIFT_WINDOW');
  return (b - a) / 60000;
}
function weekend(date: string): boolean {
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
  return weekday === 0 || weekday === 6;
}
function matchesPreference(preference: FairnessPreference, shift: FairnessShift): boolean {
  const overlapping = parsed(preference.startsAt) < parsed(shift.endsAt) &&
    parsed(shift.startsAt) < parsed(preference.endsAt);
  return overlapping && (preference.code === 'WEEKEND' ? weekend(shift.localDate) : shift.shiftPeriod === preference.code);
}

export function calculateFairnessReport(input: FairnessInput) {
  const holidayDates = new Set(input.holidayDates);
  const byPerson = new Map(input.people.map(p=>[p.id,p]));
  if (byPerson.size !== input.people.length) throw new Error('DUPLICATE_FAIRNESS_PERSON');
  const eligible = input.people.filter(p=>p.active && Number.isFinite(p.fte) && p.fte > 0);
  const eligibleFte = eligible.reduce((sum,p)=>sum+p.fte,0);
  const countedShifts = new Set<string>();
  const assignments = new Map<string,FairnessShift[]>();
  const totals = { assignments:0,minutes:0,night:0,weekend:0,holiday:0 };
  for (const shift of input.shifts) {
    const shiftKey = JSON.stringify([shift.scheduleId,shift.revisionId,shift.shiftId]);
    if (countedShifts.has(shiftKey)) throw new Error('DUPLICATE_FAIRNESS_SHIFT');
    countedShifts.add(shiftKey);
    const minutes=durationMinutes(shift.startsAt,shift.endsAt);
    const seenEmployees=new Set<string>();
    for(const assignment of shift.assignments) {
      if(seenEmployees.has(assignment.employeeId)) throw new Error('DUPLICATE_FAIRNESS_ASSIGNMENT');
      seenEmployees.add(assignment.employeeId);
      if(!byPerson.has(assignment.employeeId)) throw new Error('FAIRNESS_EMPLOYEE_MISSING');
      const list=assignments.get(assignment.employeeId)??[];
      list.push(shift); assignments.set(assignment.employeeId,list);
      totals.assignments++; totals.minutes+=minutes;
      if(shift.shiftPeriod==='NIGHT') totals.night++;
      if(weekend(shift.localDate)) totals.weekend++;
      if(holidayDates.has(shift.localDate)) totals.holiday++;
    }
  }
  const preferences = input.preferences??[];
  const preferencesByPerson=new Map<string,FairnessPreference[]>();
  for(const pref of preferences) {
    if(!byPerson.has(pref.employeeId)) throw new Error('FAIRNESS_PREFERENCE_EMPLOYEE_MISSING');
    if(!['DAY','NIGHT','WEEKEND'].includes(pref.code)) throw new Error('INVALID_FAIRNESS_PREFERENCE');
    if(parsed(pref.startsAt)>=parsed(pref.endsAt)) throw new Error('INVALID_FAIRNESS_PREFERENCE_WINDOW');
    const group=preferencesByPerson.get(pref.employeeId)??[];
    group.push(pref); preferencesByPerson.set(pref.employeeId,group);
  }
  const rows:FairnessRow[]=input.people.map(p=>{
    const assigned=assignments.get(p.id)??[];
    const totalMinutes=assigned.reduce((sum,shift)=>sum+durationMinutes(shift.startsAt,shift.endsAt),0);
    const isEligible=p.active && Number.isFinite(p.fte) && p.fte>0;
    const targetMinutes=isEligible && eligibleFte>0 ? round(totals.minutes*p.fte/eligibleFte) : null;
    const deviationMinutes=targetMinutes===null?null:round(totalMinutes-targetMinutes);
    const requested=preferencesByPerson.get(p.id)??[];
    const satisfied=requested.filter(pref=>assigned.some(shift=>matchesPreference(pref,shift))).length;
    return {
      employeeId:p.id,fullName:p.fullName,fte:p.fte,active:p.active,targetEligible:isEligible,
      shiftCount:assigned.length,totalMinutes,
      nightCount:assigned.filter(s=>s.shiftPeriod==='NIGHT').length,
      weekendCount:assigned.filter(s=>weekend(s.localDate)).length,
      holidayCount:assigned.filter(s=>holidayDates.has(s.localDate)).length,
      historicalMinutes:p.historicalMinutes,targetMinutes,deviationMinutes,
      deviationPercent:targetMinutes!==null && targetMinutes>0?round(100*deviationMinutes!/targetMinutes):null,
      preferenceSatisfactionPercent:requested.length?round(100*satisfied/requested.length):null,
      preferenceCount:requested.length,preferenceSatisfiedCount:satisfied,
      external:false as const,
      verificationStatus:assigned.some(s=>s.warningCodes?.includes('UNVERIFIED_EXTERNAL') ||
        s.assignments.some(a=>a.employeeId===p.id && a.verificationStatus!=='VERIFIED'))?'UNVERIFIED' as const:'VERIFIED' as const,
      imbalanceComponents:{},weightedImbalanceScore:0,
    };
  });
  const scoringPopulation=rows.filter(r=>r.targetEligible);
  const mean=(key:'shiftCount'|'nightCount'|'weekendCount'|'holidayCount'|'historicalMinutes')=>
    scoringPopulation.length?scoringPopulation.reduce((sum,r)=>sum+r[key],0)/scoringPopulation.length:0;
  for(const row of rows) {
    if(!row.targetEligible) continue;
    const components={
      totalShift:Math.abs(row.shiftCount-mean('shiftCount')),
      night:Math.abs(row.nightCount-mean('nightCount')),
      weekend:Math.abs(row.weekendCount-mean('weekendCount')),
      holiday:Math.abs(row.holidayCount-mean('holidayCount')),
      history:Math.abs(row.historicalMinutes-mean('historicalMinutes'))/720,
    };
    row.imbalanceComponents=Object.fromEntries(Object.entries(components).map(([k,v])=>[k,round(v)]));
    row.weightedImbalanceScore=round(
      components.totalShift*input.weights.totalShiftWeight+
      components.night*input.weights.nightWeight+
      components.weekend*input.weights.weekendWeight+
      components.holiday*input.weights.holidayWeight+
      components.history*input.weights.historyWeight
    );
  }
  return { rows:rows.sort((a,b)=>a.fullName.localeCompare(b.fullName,'tr')),
    totals,
    scoring:{kind:'DESCRIPTIVE_HEURISTIC',lowerIsBetter:true,
      notes:'Only active eligible staff take part in FTE targets and fairness scores. Inactive assigned staff remain in shift totals. Preference satisfaction counts recorded time-window/code preferences, not legal compliance or solver objective.'}
  };
}
