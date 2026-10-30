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
