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
    include:{shifts:{include:{shiftType:true,assignments:true},orderBy:{startsAt:'asc'}}},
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
  const shifts=revision.shifts.map(shift=>{
    if(!shift.jobCategoryId)throw new ConflictException('SCHEDULE_V3_SHIFT_CATEGORY_MISSING');
    const localDate=localCalendarDate(shift.startsAt,organization.timezone);
    return {id:shift.id,startsAt:shift.startsAt,endsAt:shift.endsAt,localDate,
      period:shift.shiftType.period??'DAY',requiredCount:shift.requiredCount,
      profession:shift.jobCategoryId,requiredSkillCode:shift.requiredSkillCode};
  });
  const candidate={
    policy:{minimumRestMinutes:policy.minimumRestMinutes,
      maximumWorkMinutesPerRolling7Days:policy.maximumWorkMinutesPerRolling7Days,
      maximumConsecutiveShiftDays:policy.maximumConsecutiveShiftDays,
      requiredQualifications:[]},
    employees:employees.map(e=>({id:e.id,active:e.active,
      profession:e.jobCategoryId??'__MISSING__',
      fte:Number(e.fte),skills:e.skills.map(x=>x.code)})),
    shifts,assignments:projection.assignments,
    approvedAbsences:leaves,unavailablePeriods:unavailable,
    publishedDuties:previous.map(x=>({employeeId:x.employeeId,
      startsAt:x.shift.startsAt,endsAt:x.shift.endsAt,
      localDate:localCalendarDate(x.shift.startsAt,organization.timezone)})),
  };
  if(validateScheduleForPublication(candidate).length)
    throw new ConflictException('SCHEDULE_V3_HARD_RULES_FAILED');
