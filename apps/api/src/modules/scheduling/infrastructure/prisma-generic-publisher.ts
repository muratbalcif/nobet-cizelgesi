import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { verifyGenericRuleProfileV3 } from '../../policies/domain/generic-rule-profile-v3';
import { ScheduleRevisionAuditContext } from '../application/schedule-revision-persistence.port';
import { verifiedGenericSolverAssignments, localCalendarDate } from '../domain/schedule-calendar';
import { validateScheduleForPublication } from '../domain/schedule-publication-policy';

export async function publishGenericRevision(
  tx:Prisma.TransactionClient,auditOutbox:AuditOutboxWriter,
  tenantId:string,scheduleId:string,revisionId:string,
  expectedVersion:number,idempotencyKey:string,audit:ScheduleRevisionAuditContext,
) {
  const revision=await tx.scheduleRevision.findFirst({
    where:{id:revisionId,scheduleId,organizationId:tenantId},
    include:{shifts:{include:{shiftType:true,assignments:true,jobCategory:true},orderBy:{startsAt:'asc'}}},
  });
  if(!revision||revision.status!=='READY'||revision.version!==expectedVersion)
    throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
  if(!revision.ruleProfileVersionId||revision.rulesetVersionId)
    throw new ConflictException('SCHEDULE_V3_PROFILE_REQUIRED');
  const [profile,organization,job]=await Promise.all([
    tx.ruleProfileVersion.findFirst({where:{id:revision.ruleProfileVersionId,organizationId:tenantId}}),
    tx.organization.findFirst({where:{id:tenantId},
      select:{timezone:true,industryProfile:{select:{code:true}}}}),
    tx.generationJob.findFirst({where:{organizationId:tenantId,scheduleId,revisionId},
      orderBy:[{createdAt:'desc'},{jobId:'desc'}]}),
  ]);
  if(!profile||!organization||!job||job.contractVersion!=='3.0'
    ||job.ruleProfileVersionId!==profile.id||job.status!=='COMPLETED'
    ||(organization.industryProfile?.code??'HEALTHCARE')==='HEALTHCARE')
    throw new ConflictException('SCHEDULE_V3_GENERATION_INVALID');
  if(job.sourceRevisionVersion+2!==revision.version)
    throw new ConflictException('SCHEDULE_V3_GENERATION_STALE');
  const projection=verifiedGenericSolverAssignments(job.result,{
    jobId:job.jobId,tenantId,scheduleId,revisionId,
    snapshotHash:job.snapshotHash,ruleProfileVersionId:profile.id,
  });
  if(!projection)throw new ConflictException('SCHEDULE_V3_ATTESTATION_MISSING');
  const selectedProfile=await tx.workspaceRuleProfile.findFirst({where:{id:profile.profileId,organizationId:tenantId}});
  if(selectedProfile?.currentVersion!==profile.version)throw new ConflictException('SCHEDULE_V3_PROFILE_STALE');
  const policy=verifyGenericRuleProfileV3(profile);
  if(!revision.shifts.length)throw new ConflictException('SCHEDULE_REVISION_EMPTY');

  const ids=[...new Set(projection.assignments.map(a=>a.employeeId))];
  const begin=new Date(Math.min(...revision.shifts.map(s=>s.startsAt.getTime())));
  const finish=new Date(Math.max(...revision.shifts.map(s=>s.endsAt.getTime())));
  const [employees,leaves,unavailable,previous,temporary]=await Promise.all([
    tx.employee.findMany({where:{organizationId:tenantId,id:{in:ids}},
      include:{jobCategory:{select:{code:true,active:true}},skills:{select:{code:true}}}}),
    tx.leaveRequest.findMany({where:{organizationId:tenantId,status:'APPROVED',
      employeeId:{in:ids},startsAt:{lt:finish},endsAt:{gt:begin}},
      select:{employeeId:true,startsAt:true,endsAt:true}}),
    tx.availability.findMany({where:{organizationId:tenantId,kind:'UNAVAILABLE',
      employeeId:{in:ids},startsAt:{lt:finish},endsAt:{gt:begin}},
      select:{employeeId:true,startsAt:true,endsAt:true}}),
    tx.assignment.findMany({where:{organizationId:tenantId,employeeId:{in:ids},
      revision:{organizationId:tenantId,status:'PUBLISHED',scheduleId:{not:scheduleId}},
      shift:{startsAt:{lt:new Date(finish.getTime()+policy.minimumRestMinutes*60000)},
        endsAt:{gt:new Date(begin.getTime()-7*86400000)}}},
      select:{employeeId:true,shift:{select:{startsAt:true,endsAt:true}}}}),
    tx.temporaryStaffingRequest.count({where:{organizationId:tenantId,
      status:{in:['UNVERIFIED_EXTERNAL','MANUALLY_CONFIRMED']},
      startsAt:{lt:finish},endsAt:{gt:begin}}}),
  ]);
  if(temporary>0)throw new ConflictException('SCHEDULE_UNVERIFIED_EXTERNAL_STAFFING');
  const currentNeeds=await tx.shiftNeedRule.findMany({
    where:{organizationId:tenantId,active:true,shiftTypeId:{in:revision.shifts.map(s=>s.shiftTypeId)}},
    select:{shiftTypeId:true,jobCategoryId:true,requiredCount:true,requiredSkillCode:true},
  });
  if(revision.shifts.some(shift=>!currentNeeds.some(rule=>
    rule.shiftTypeId===shift.shiftTypeId && rule.jobCategoryId===shift.jobCategoryId
    && rule.requiredCount===shift.requiredCount && rule.requiredSkillCode===shift.requiredSkillCode)))
    throw new ConflictException('SCHEDULE_V3_SHIFT_NEED_CHANGED');
  const shifts=revision.shifts.map(shift=>{
    if(!shift.jobCategoryId||!shift.jobCategory?.active)throw new ConflictException('SCHEDULE_V3_SHIFT_CATEGORY_MISSING');
    const localDate=localCalendarDate(shift.startsAt,organization.timezone);
    return {id:shift.id,startsAt:shift.startsAt,endsAt:shift.endsAt,localDate,
      period:shift.shiftType.period??'DAY',requiredCount:shift.requiredCount,
      profession:shift.jobCategory?.code??'__MISSING__',requiredSkillCode:shift.requiredSkillCode};
  });
  if(employees.some(e=>!e.jobCategory?.active)) throw new ConflictException('SCHEDULE_V3_EMPLOYEE_CATEGORY_INACTIVE');
  const candidate={
    policy:{minimumRestMinutes:policy.minimumRestMinutes,
      maximumWorkMinutesPerRolling7Days:policy.maximumWorkMinutesPerRolling7Days,
      maximumConsecutiveShiftDays:policy.maximumConsecutiveShiftDays,
      requiredQualifications:policy.requiredQualifications.map(q=>({profession:q.jobCategoryCode,skillCode:q.skillCode}))},
    employees:employees.map(e=>({id:e.id,active:e.active,
      profession:e.jobCategory?.code??'__MISSING__',
      fte:Number(e.fte),skills:e.skills.map(x=>x.code)})),
    shifts,assignments:projection.assignments,
    approvedAbsences:leaves,unavailablePeriods:unavailable,
    publishedDuties:previous.map(x=>({employeeId:x.employeeId,
      startsAt:x.shift.startsAt,endsAt:x.shift.endsAt,
      localDate:localCalendarDate(x.shift.startsAt,organization.timezone)})),
  };
  if(validateScheduleForPublication(candidate).length)
    throw new ConflictException('SCHEDULE_V3_HARD_RULES_FAILED');

  const manual=new Set(revision.shifts.flatMap(shift=>shift.assignments
    .filter(a=>a.source!=='GENERATED').map(a=>a.employeeId+'|'+shift.id)));
  const generated=new Set(projection.assignments.map(a=>a.employeeId+'|'+a.shiftId));
  if([...manual].some(key=>!generated.has(key)))
    throw new ConflictException('SCHEDULE_V3_MANUAL_ASSIGNMENT_MISSING');
  await tx.assignment.deleteMany({where:{organizationId:tenantId,revisionId,source:'GENERATED'}});
  const generatedRows=projection.assignments.filter(a=>!manual.has(a.employeeId+'|'+a.shiftId));
  if(generatedRows.length)await tx.assignment.createMany({data:generatedRows.map(a=>({
    organizationId:tenantId,revisionId,shiftId:a.shiftId,
    employeeId:a.employeeId,source:'GENERATED' as const,
  }))});
  const updated=await tx.scheduleRevision.updateMany({
    where:{id:revisionId,scheduleId,organizationId:tenantId,status:'READY',version:expectedVersion},
    data:{status:'PUBLISHED',version:{increment:1},publishedAt:new Date()},
  });
  if(updated.count!==1)throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
  await tx.schedule.update({where:{id_organizationId:{id:scheduleId,organizationId:tenantId}},
    data:{status:'PUBLISHED',currentPublishedRevisionId:revisionId,
      startDate:revision.startDate,endDate:revision.endDate,version:{increment:1}}});
  await auditOutbox.append(tx,{
    eventId:randomUUID(),actorId:audit.actorId,organizationId:tenantId,
    action:'schedule.revision.published',eventType:'schedule.revision.published',
    aggregateType:'ScheduleRevision',aggregateId:revisionId,
    correlationId:audit.correlationId,requestId:audit.requestId,
    payload:{fromStatus:'READY',toStatus:'PUBLISHED',
      version:String(expectedVersion+1),idempotencyKey,
      ruleProfileVersionId:profile.id,generationJobId:job.jobId,snapshotHash:job.snapshotHash,
      officialAdministrativeApproval:'NOT_ASSERTED'},
  });
  return tx.scheduleRevision.findUniqueOrThrow({where:{id:revisionId},
    include:{shifts:{include:{assignments:true},orderBy:{startsAt:'asc'}}}});
}
