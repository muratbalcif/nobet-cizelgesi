import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { readFileSync } from 'node:fs';

export interface SolverInputV3 {
  readonly schemaVersion:'3.0';
  readonly jobId:string; readonly tenantId:string; readonly scheduleId:string; readonly revisionId:string;
  readonly snapshotHash:string; readonly ruleProfileVersionId:string; readonly ruleProfileSchemaVersion:3;
  readonly ruleProfileChecksum:string; readonly ruleProfileHash:string;
  readonly timezone:string; readonly seed:number; readonly timeLimitSeconds:number;
  readonly minimumRestMinutes:number; readonly maximumWorkMinutesPerRolling7Days:number; readonly maximumConsecutiveShiftDays:number;
  readonly fairnessWeights:{night:number;weekend:number;holiday:number;preference:number};
  readonly employees:readonly {id:string;jobCategoryCode:string;skillCodes:readonly string[];fte:number;eligible:boolean}[];
  readonly shifts:readonly {id:string;startsAt:string;endsAt:string;requiredCount:number;jobCategoryCode:string;requiredSkillCodes:readonly string[];localDate:string;dayType:'WEEKDAY'|'WEEKEND'|'HOLIDAY';period:'DAY'|'NIGHT'}[];
  readonly approvedAbsences:readonly {employeeId:string;startsAt:string;endsAt:string}[];
  readonly unavailablePeriods:readonly {employeeId:string;startsAt:string;endsAt:string}[];
  readonly preferences:readonly {employeeId:string;code:'DAY'|'NIGHT'|'WEEKEND';startsAt:string;endsAt:string;weight:number}[];
  readonly lockedAssignments:readonly {employeeId:string;shiftId:string}[];
  readonly historicalWorkload:readonly {employeeId:string;workMinutes:number;nightMinutes:number;weekendMinutes:number;holidayMinutes:number}[];
}
type SolverOutputV3 = Record<string,unknown> & {schemaVersion:'3.0';status:string;assignments:Array<{employeeId:string;shiftId:string}>};
const ajv=new Ajv2020({strict:true,allErrors:true});
addFormats(ajv);
const inputSchema=JSON.parse(readFileSync(require.resolve('@nobet/contracts/solver-input-v3.schema.json'),'utf8')) as object;
const outputSchema=JSON.parse(readFileSync(require.resolve('@nobet/contracts/solver-output-v3.schema.json'),'utf8')) as object;
const validateInput=ajv.compile(inputSchema),validateOutput=ajv.compile(outputSchema);
const identity=['jobId','tenantId','scheduleId','revisionId','snapshotHash','ruleProfileVersionId'] as const;

export function validateSolverInputV3(input:unknown):SolverInputV3 {
  if(!validateInput(input))throw Error('SOLVER_INPUT_V3_SCHEMA_INVALID');
  const data=input as SolverInputV3;
  const people=new Set(data.employees.map(e=>e.id)),shifts=new Set(data.shifts.map(s=>s.id));
  if(people.size!==data.employees.length || shifts.size!==data.shifts.length)throw Error('SOLVER_INPUT_V3_DUPLICATE_ID');
  for(const s of data.shifts)if(Date.parse(s.startsAt)>=Date.parse(s.endsAt))throw Error('SOLVER_INPUT_V3_INTERVAL_INVALID');
  for(const item of [...data.approvedAbsences,...data.unavailablePeriods,...data.preferences]){
    if(!people.has(item.employeeId)||Date.parse(item.startsAt)>=Date.parse(item.endsAt))throw Error('SOLVER_INPUT_V3_PERIOD_INVALID');
  }
  for(const item of data.historicalWorkload)if(!people.has(item.employeeId))throw Error('SOLVER_INPUT_V3_HISTORY_INVALID');
  const locked=new Set<string>();
  for(const item of data.lockedAssignments){
    if(!people.has(item.employeeId)||!shifts.has(item.shiftId))throw Error('SOLVER_INPUT_V3_LOCK_INVALID');
    const key=`${item.employeeId}:\0${item.shiftId}`;
    if(locked.has(key))throw Error('SOLVER_INPUT_V3_DUPLICATE_LOCK');
    locked.add(key);
  }
  if(data.ruleProfileHash!==data.ruleProfileChecksum)throw Error('SOLVER_INPUT_V3_RULE_PROFILE_HASH_MISMATCH');
  return data;
}
export function validateSolverOutputV3(output:unknown,input:SolverInputV3):SolverOutputV3 {
  if(!validateOutput(output))throw Error('SOLVER_OUTPUT_V3_SCHEMA_INVALID');
  const result=output as SolverOutputV3;
  for(const field of identity)if(result[field]!==input[field])throw Error('SOLVER_OUTPUT_V3_IDENTITY_MISMATCH');
  if(result.seed!==input.seed)throw Error('SOLVER_OUTPUT_V3_SEED_MISMATCH');
  const people=new Map(input.employees.map(e=>[e.id,e])),shifts=new Map(input.shifts.map(s=>[s.id,s]));
  const unique=new Set<string>(),counts=new Map<string,number>();
  for(const a of result.assignments) {
    if(!people.has(a.employeeId)||!shifts.has(a.shiftId))throw Error('SOLVER_OUTPUT_V3_FOREIGN_ASSIGNMENT');
    const key=`${a.employeeId}:\0${a.shiftId}`;
    if(unique.has(key))throw Error('SOLVER_OUTPUT_V3_DUPLICATE_ASSIGNMENT');
    unique.add(key);counts.set(a.shiftId,(counts.get(a.shiftId)??0)+1);
    const employee=people.get(a.employeeId)!,shift=shifts.get(a.shiftId)!;
    if(!employee.eligible||employee.jobCategoryCode!==shift.jobCategoryCode ||
      shift.requiredSkillCodes.some(code=>!employee.skillCodes.includes(code)))throw Error('SOLVER_OUTPUT_V3_INELIGIBLE_ASSIGNMENT');
    for(const period of [...input.approvedAbsences,...input.unavailablePeriods])
      if(period.employeeId===a.employeeId && Date.parse(period.startsAt)<Date.parse(shift.endsAt) && Date.parse(shift.startsAt)<Date.parse(period.endsAt))
        throw Error('SOLVER_OUTPUT_V3_ABSENCE_CONFLICT');
  }
  if(result.status==='OPTIMAL'||result.status==='FEASIBLE'){
    for(const s of input.shifts)if(counts.get(s.id)!==s.requiredCount)throw Error('SOLVER_OUTPUT_V3_COVERAGE_INVALID');
    for(const a of input.lockedAssignments)if(!unique.has(`${a.employeeId}:\0${a.shiftId}`))throw Error('SOLVER_OUTPUT_V3_LOCK_MISSING');
    const report=result.fairnessReport;
    if(!Array.isArray(report)||report.length!==input.employees.length*6)
      throw Error('SOLVER_OUTPUT_V3_FAIRNESS_INCOMPLETE');
    const expectedWeights:Record<string,number>={
      TOTAL_WORK_MINUTES:100,HISTORICAL_WORKLOAD_MINUTES:100,
      NIGHT_MINUTES:input.fairnessWeights.night,WEEKEND_MINUTES:input.fairnessWeights.weekend,
      HOLIDAY_MINUTES:input.fairnessWeights.holiday,PREFERENCE:input.fairnessWeights.preference,
    };
    const seenComponents=new Set<string>();
    for(const row of report){
      if(!row||typeof row!=='object')throw Error('SOLVER_OUTPUT_V3_FAIRNESS_INVALID');
      const entry=row as Record<string,unknown>;
      const key=`${entry.employeeId}:\0${entry.component}`;
      if(!people.has(String(entry.employeeId))||!(String(entry.component) in expectedWeights)
        ||seenComponents.has(key)||entry.weight!==expectedWeights[String(entry.component)])
        throw Error('SOLVER_OUTPUT_V3_FAIRNESS_INVALID');
      if(typeof entry.target!=='number'||typeof entry.actual!=='number'||typeof entry.deviation!=='number'
        ||typeof entry.objectiveComponent!=='number'
        ||Math.abs(entry.deviation-Math.abs(entry.actual-entry.target))>0.002
        ||Math.abs(entry.objectiveComponent-entry.deviation*Number(entry.weight))>0.11)
        throw Error('SOLVER_OUTPUT_V3_FAIRNESS_INVALID');
      seenComponents.add(key);
    }
    for(const employee of input.employees){
      const assigned=input.shifts.filter(s=>unique.has(`${employee.id}:\0${s.id}`)).sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt));
      for(let i=1;i<assigned.length;i++){
        const prev=assigned[i-1]!,curr=assigned[i]!;
        if(Date.parse(curr.startsAt)-Date.parse(prev.endsAt)<input.minimumRestMinutes*60000)throw Error('SOLVER_OUTPUT_V3_REST_CONFLICT');
      }
      const seven=7*86400000;
      const starts=[...new Set(assigned.flatMap(s=>[Date.parse(s.startsAt),Date.parse(s.endsAt)-seven]))];
      for(const start of starts){
        const end=start+seven;
        const minutes=assigned.reduce((sum,s)=>sum+Math.max(0,Math.min(Date.parse(s.endsAt),end)-Math.max(Date.parse(s.startsAt),start))/60000,0);
        if(minutes>input.maximumWorkMinutesPerRolling7Days+0.001)throw Error('SOLVER_OUTPUT_V3_WORK_LIMIT');
      }
      const days=[...new Set(assigned.map(s=>s.localDate))].sort();
      let consecutive=0,previous=-Infinity;
      for(const day of days){
        const index=Math.floor(Date.parse(`${day}T00:00:00.000Z`)/86400000);
        consecutive=index===previous+1?consecutive+1:1;
        if(consecutive>input.maximumConsecutiveShiftDays)throw Error('SOLVER_OUTPUT_V3_CONSECUTIVE_LIMIT');
        previous=index;
      }
    }
  } else if(result.assignments.length)throw Error('SOLVER_OUTPUT_V3_NON_SUCCESS_ASSIGNMENTS');
  return result;
}
