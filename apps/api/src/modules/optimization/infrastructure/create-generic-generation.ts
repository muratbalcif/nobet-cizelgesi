import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { SnapshotAuditContext } from '../application/solver-snapshot.port';
import { verifyGenericRuleProfileV3 } from '../../policies/domain/generic-rule-profile-v3';
import { buildSolverInputSnapshotV3 } from '../domain/solver-input-snapshot-v3';
import type { SolverInputV3 } from '../domain/solver-contract-v3';
import { encryptSnapshot } from './solver-snapshot-cryptography';

function local(date:Date, timezone:string) {
  const p=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',hourCycle:'h23'}).formatToParts(date);
  const get=(k:string)=>p.find(x=>x.type===k)?.value??'';
  return {date:`${get('year')}-${get('month')}-${get('day')}`,weekday:get('weekday'),hour:Number(get('hour'))};
}
export async function createGenericGeneration(
  tx:Prisma.TransactionClient,auditOutbox:AuditOutboxWriter,tenantId:string,
  scheduleId:string,revisionId:string,expectedVersion:number,idempotencyKey:string,
  audit:SnapshotAuditContext,key:Buffer,keyId:string,expiresAt:Date,
) {
  const revision=await tx.scheduleRevision.findFirst({
    where:{id:revisionId,scheduleId,organizationId:tenantId},
    include:{shifts:{include:{shiftType:true,assignments:true},orderBy:{startsAt:'asc'}}},
  });
  const schedule=await tx.schedule.findFirst({
    where:{id:scheduleId,organizationId:tenantId},select:{departmentId:true},
  });
  if(!schedule||!revision||revision.status!=='DRAFT'||revision.version!==expectedVersion)
    throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
  if(!revision.ruleProfileVersionId||revision.rulesetVersionId)
    throw new BadRequestException('SOLVER_V3_RULE_PROFILE_REQUIRED');
  const profile=await tx.ruleProfileVersion.findFirst({
    where:{id:revision.ruleProfileVersionId,organizationId:tenantId},
  });
  if(!profile)throw new BadRequestException('SOLVER_V3_RULE_PROFILE_MISSING');
  const selected=await tx.workspaceRuleProfile.findUnique({where:{organizationId:tenantId}});
  if(selected?.currentVersion!==profile.version)throw new ConflictException('SOLVER_V3_RULE_PROFILE_STALE');
  const policy=verifyGenericRuleProfileV3(profile);

  const organization=await tx.organization.findFirst({where:{id:tenantId},
    select:{timezone:true,industryProfile:{select:{code:true}}}});
  if(!organization||(organization.industryProfile?.code??'HEALTHCARE')==='HEALTHCARE')
    throw new BadRequestException('SOLVER_V3_SECTOR_REQUIRED');
  const employees=await tx.employee.findMany({
    where:{organizationId:tenantId,departmentId:schedule.departmentId,active:true},
    include:{jobCategory:{select:{code:true,active:true}},skills:{select:{code:true}}},
  });
  if(!revision.shifts.length||!employees.length||employees.some(e=>!e.jobCategory?.active))
    throw new BadRequestException('SOLVER_V3_WORKFORCE_INVALID');
  const needs=await tx.shiftNeedRule.findMany({where:{organizationId:tenantId,active:true},
    include:{jobCategory:{select:{code:true,active:true}}}});
  const holidays=await tx.workspaceHoliday.findMany({
    where:{organizationId:tenantId,active:true,date:{gte:revision.startDate,lte:revision.endDate}},
    select:{date:true},
  });
  const holidaySet=new Set(holidays.map(h=>h.date.toISOString().slice(0,10)));
  const shifts=revision.shifts.map(shift=>{
    const day=local(shift.startsAt,organization.timezone);
    const weekday=(new Date(day.date+'T00:00:00Z').getUTCDay()||7);
    const dayType: 'WEEKDAY'|'WEEKEND'|'HOLIDAY'=holidaySet.has(day.date)?'HOLIDAY':
      day.weekday==='Sat'||day.weekday==='Sun'?'WEEKEND':'WEEKDAY';
    const matching=(kind:string)=>needs.filter(rule=>
      rule.jobCategoryId===shift.jobCategoryId && rule.shiftTypeId===shift.shiftTypeId
      && rule.dayType===kind && (rule.weekday===null||rule.weekday===weekday)
      && rule.requiredCount===shift.requiredCount
      && rule.requiredSkillCode===shift.requiredSkillCode);
    let rules=matching(dayType);
    if(!rules.length&&dayType==='HOLIDAY')
      rules=matching(day.weekday==='Sat'||day.weekday==='Sun'?'WEEKEND':'WEEKDAY');
    if(!shift.jobCategoryId||rules.length!==1||!rules[0]!.jobCategory?.active)
      throw new ConflictException('SOLVER_V3_SHIFT_NEED_INVALID');
    const category=rules[0]!.jobCategory!.code;
    const required=[shift.requiredSkillCode,...policy.requiredQualifications
      .filter(q=>q.jobCategoryCode===category).map(q=>q.skillCode)]
      .filter((x):x is string=>typeof x==='string');
    return {id:shift.id,startsAt:shift.startsAt.toISOString(),
      endsAt:shift.endsAt.toISOString(),requiredCount:shift.requiredCount,
      jobCategoryCode:category,requiredSkillCodes:[...new Set(required)].sort(),
      localDate:day.date,dayType,period:shift.shiftType.period??'DAY'};
  });

  const start=new Date(Math.min(...revision.shifts.map(s=>s.startsAt.getTime())));
  const end=new Date(Math.max(...revision.shifts.map(s=>s.endsAt.getTime())));
  const activeIds=employees.map(e=>e.id);
  const [leaves,availability,history,historyHolidays]=await Promise.all([
    tx.leaveRequest.findMany({where:{organizationId:tenantId,status:'APPROVED',
      employeeId:{in:activeIds},startsAt:{lt:end},endsAt:{gt:start}},
      select:{employeeId:true,startsAt:true,endsAt:true}}),
    tx.availability.findMany({where:{organizationId:tenantId,
      employeeId:{in:activeIds},startsAt:{lt:end},endsAt:{gt:start}},
      select:{employeeId:true,startsAt:true,endsAt:true,kind:true,preferenceCode:true,weight:true}}),
    tx.assignment.findMany({where:{organizationId:tenantId,
      employee:{departmentId:schedule.departmentId},
      revision:{organizationId:tenantId,status:'PUBLISHED'},
      shift:{startsAt:{gte:new Date(start.getTime()-90*86400000)},endsAt:{lte:start}}},
      select:{employeeId:true,shift:{select:{startsAt:true,endsAt:true,
        shiftType:{select:{period:true}}}}},
    }),
    tx.workspaceHoliday.findMany({where:{organizationId:tenantId,active:true,
      date:{gte:new Date(start.getTime()-90*86400000),lt:start}},
      select:{date:true}}),
  ]);
  const historyHolidaySet=new Set(historyHolidays.map(h=>h.date.toISOString().slice(0,10)));
  const historicalWorkload=employees.map(employee=>{
    const report={employeeId:employee.id,workMinutes:0,nightMinutes:0,
      weekendMinutes:0,holidayMinutes:0};
    for(const item of history.filter(h=>h.employeeId===employee.id)){
      const minutes=Math.round((item.shift.endsAt.getTime()-item.shift.startsAt.getTime())/60000);
      const day=local(item.shift.startsAt,organization.timezone);
      report.workMinutes+=minutes;
      if(item.shift.shiftType.period==='NIGHT')report.nightMinutes+=minutes;
      if(day.weekday==='Sat'||day.weekday==='Sun')report.weekendMinutes+=minutes;
      if(historyHolidaySet.has(day.date))report.holidayMinutes+=minutes;
    }
    return report;
  });
  const values: Omit<SolverInputV3,'snapshotHash'>={
    schemaVersion:'3.0' as const,jobId:randomUUID(),tenantId,scheduleId,revisionId,
    ruleProfileVersionId:profile.id,ruleProfileSchemaVersion:3 as const,
    ruleProfileChecksum:profile.checksum,ruleProfileHash:profile.checksum,
    timezone:organization.timezone,seed:0,timeLimitSeconds:30,
    minimumRestMinutes:policy.minimumRestMinutes,
    maximumWorkMinutesPerRolling7Days:policy.maximumWorkMinutesPerRolling7Days,
    maximumConsecutiveShiftDays:policy.maximumConsecutiveShiftDays,
    fairnessWeights:policy.fairnessWeights,
    employees:employees.map(e=>({id:e.id,jobCategoryCode:e.jobCategory!.code,
      skillCodes:e.skills.map(skill=>skill.code),fte:Number(e.fte),eligible:true})),
    shifts,
    approvedAbsences:leaves.map(x=>({employeeId:x.employeeId,startsAt:x.startsAt.toISOString(),
      endsAt:x.endsAt.toISOString()})),
    unavailablePeriods:availability.filter(x=>x.kind==='UNAVAILABLE')
      .map(x=>({employeeId:x.employeeId,startsAt:x.startsAt.toISOString(),
        endsAt:x.endsAt.toISOString()})),
    preferences:availability.filter((x): x is typeof x & {preferenceCode:'DAY'|'NIGHT'|'WEEKEND'} =>
      x.kind==='PREFERENCE'&&(x.preferenceCode==='DAY'||x.preferenceCode==='NIGHT'||x.preferenceCode==='WEEKEND')&&x.weight!==null)
      .map(x=>({employeeId:x.employeeId,code:x.preferenceCode,
        startsAt:x.startsAt.toISOString(),endsAt:x.endsAt.toISOString(),weight:x.weight!})),
    lockedAssignments:revision.shifts.flatMap(shift=>shift.assignments
      .filter(a=>a.source==='MANUAL').map(a=>({employeeId:a.employeeId,shiftId:shift.id}))),
    historicalWorkload,
  };

  const built=buildSolverInputSnapshotV3(values);
  const encrypted=encryptSnapshot(built.canonicalJson,key,keyId,{
    tenantId,jobId:values.jobId,scheduleId,revisionId,snapshotHash:built.snapshotHash,
  });
  await tx.solverInputSnapshot.create({data:{
    jobId:values.jobId,organizationId:tenantId,scheduleId,revisionId,
    sourceRevisionVersion:expectedVersion,contractVersion:'3.0',
    rulesetVersionId:null,ruleProfileVersionId:profile.id,
    ruleProfileChecksum:profile.checksum,snapshotHash:built.snapshotHash,
    encryptionKeyId:encrypted.encryptionKeyId,nonce:encrypted.nonce,
    authenticationTag:encrypted.authenticationTag,ciphertext:encrypted.ciphertext,expiresAt,
  }});
  const changed=await tx.scheduleRevision.updateMany({
    where:{id:revisionId,scheduleId,organizationId:tenantId,status:'DRAFT',version:expectedVersion},
    data:{status:'GENERATING',version:{increment:1}},
  });
  if(changed.count!==1)throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
  await tx.schedule.update({where:{id_organizationId:{id:scheduleId,organizationId:tenantId}},
    data:{status:'GENERATING',version:{increment:1}}});
  const maxAttempts=3,timeoutSeconds=300;
  await tx.generationJob.create({data:{
    jobId:values.jobId,organizationId:tenantId,scheduleId,revisionId,
    sourceRevisionVersion:expectedVersion,contractVersion:'3.0',
    ruleProfileVersionId:profile.id,createdBy:audit.actorId,
    correlationId:audit.correlationId,requestId:audit.requestId,
    snapshotHash:built.snapshotHash,idempotencyKey,maxAttempts,timeoutSeconds,
  }});
  await auditOutbox.append(tx,{
    eventId:audit.eventId,actorId:audit.actorId,organizationId:tenantId,
    action:'schedule.solver.snapshot.created',eventType:'generation.job.queued',
    aggregateType:'ScheduleRevision',aggregateId:revisionId,
    correlationId:audit.correlationId,requestId:audit.requestId,
    payload:{jobId:values.jobId,deliveryId:values.jobId,tenantId,scheduleId,revisionId,
      snapshotHash:built.snapshotHash,ruleProfileVersionId:profile.id,
      correlationId:audit.correlationId,requestId:audit.requestId},
  });
  return {jobId:values.jobId,snapshotHash:built.snapshotHash,expiresAt,status:'QUEUED' as const};
}
