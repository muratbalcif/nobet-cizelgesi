import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { SnapshotAuditContext } from '../application/solver-snapshot.port';
import { verifyGenericRuleProfileV3 } from '../../policies/domain/generic-rule-profile-v3';
import { buildSolverInputSnapshotV3 } from '../domain/solver-input-snapshot-v3';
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
