import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { RequestContext } from '../../../shared/http/request-context';
import { availableRuleTemplates, resolveRuleTemplate } from '../domain/industry-rule-templates';
import { checksumGenericRuleProfileV3, validateGenericRuleProfileV3, verifyGenericRuleProfileV3 } from '../domain/generic-rule-profile-v3';

@Injectable()
export class RuleProfileService {
  constructor(private readonly db: PrismaService,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly audit: AuditOutboxWriter) {}

  private async sector(organizationId:string):Promise<string> {
    const organization=await this.db.organization.findUnique({
      where:{id:organizationId},select:{industryProfile:{select:{code:true}}}
    });
    if(!organization) throw new NotFoundException('WORKSPACE_NOT_FOUND');
    return organization.industryProfile?.code ?? 'HEALTHCARE';
  }

  async templates(organizationId:string) {
    return availableRuleTemplates(await this.sector(organizationId)).map(t=>({
      code:t.code,version:t.version,industryCode:t.industryCode,label:t.label,
      description:t.description,checksum:t.checksum,snapshot:t.snapshot,
    }));
  }

  async current(organizationId:string) {
    const profile=await this.db.workspaceRuleProfile.findUnique({
      where:{organizationId},include:{versions:{orderBy:{version:'desc'},take:1}},
    });
    if(!profile || profile.currentVersion===0) return {current:null};
    const current=profile.versions.find(v=>v.version===profile.currentVersion);
    if(!current) throw new ConflictException('RULE_PROFILE_VERSION_MISSING');
    this.assertVerified(current);
    return {current};
  }

  async history(organizationId:string) {
    const rows=await this.db.ruleProfileVersion.findMany({where:{organizationId},orderBy:{version:'desc'}});
    for(const row of rows) this.assertVerified(row);
    return {items:rows};
  }

  async create(organizationId:string, actorId:string,
    body:{templateCode:string;templateVersion:number;overrides?:Record<string,unknown>;expectedVersion?:number},
    request:RequestContext) {
    if(!/^[A-Z][A-Z0-9_]{1,63}$/.test(body.templateCode) || !Number.isSafeInteger(body.templateVersion) || body.templateVersion < 1)
      throw new BadRequestException('RULE_TEMPLATE_REFERENCE_INVALID');
    if(body.overrides!==undefined && (!body.overrides || typeof body.overrides!=='object' || Array.isArray(body.overrides)))
      throw new BadRequestException('RULE_PROFILE_OVERRIDES_INVALID');
    const overrideKeys=['minimumRestMinutes','maximumWorkMinutesPerRolling7Days','maximumConsecutiveShiftDays','fairnessWeights','requiredQualifications'];
    if(body.overrides && Object.keys(body.overrides).some(key=>!overrideKeys.includes(key)))
      throw new BadRequestException('RULE_PROFILE_OVERRIDES_INVALID');
    return this.db.$transaction(async tx=>{
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId},0)) IS NULL AS locked`);
      const org=await tx.organization.findUnique({
        where:{id:organizationId},select:{industryProfile:{select:{code:true}}}
      });
      if(!org) throw new NotFoundException('WORKSPACE_NOT_FOUND');
      const industryCode=org.industryProfile?.code ?? 'HEALTHCARE';
      const template=resolveRuleTemplate(industryCode,body.templateCode,body.templateVersion);
      if(!template) throw new BadRequestException('RULE_TEMPLATE_NOT_AVAILABLE_FOR_SECTOR');
      let profile=await tx.workspaceRuleProfile.findUnique({where:{organizationId}});
      if(body.expectedVersion!==undefined && (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion<0 ||
        (profile?.currentVersion ?? 0)!==body.expectedVersion))
        throw new ConflictException('RULE_PROFILE_VERSION_CONFLICT');
      const defaults=template.snapshot;
      const overrides=body.overrides ?? {};
      let snapshot;
      try {
        snapshot=validateGenericRuleProfileV3({
          ...defaults,...overrides,
          fairnessWeights:{...defaults.fairnessWeights,...((overrides.fairnessWeights && typeof overrides.fairnessWeights==='object' && !Array.isArray(overrides.fairnessWeights)) ? overrides.fairnessWeights : {})},
          schemaVersion:3,
        });
      } catch(error) {throw new BadRequestException((error as Error).message);}
      const codes=[...new Set(snapshot.requiredQualifications.map(x=>x.jobCategoryCode))];
      if(codes.length) {
        const rows=await tx.jobCategory.findMany({
          where:{organizationId,active:true,code:{in:codes}},select:{code:true},
        });
        if(rows.length!==codes.length) throw new BadRequestException('RULE_PROFILE_CATEGORY_NOT_IN_WORKSPACE');
      }
      if(!profile) profile=await tx.workspaceRuleProfile.create({data:{organizationId,currentVersion:0}});
      const version=profile.currentVersion+1;
      const saved=await tx.ruleProfileVersion.create({
        data:{organizationId,profileId:profile.id,version,schemaVersion:3,
          industryCode,templateCode:template.code,templateVersion:template.version,templateHash:template.checksum,
          checksum:checksumGenericRuleProfileV3(snapshot),
          snapshot:snapshot as unknown as Prisma.InputJsonValue,createdBy:actorId},
      });
      await tx.workspaceRuleProfile.update({
        where:{organizationId},data:{currentVersion:version},
      });
      await this.audit.append(tx,{
        eventId:randomUUID(),actorId,organizationId,action:'policies.generic-rule-profile.created',
        eventType:'policies.generic-rule-profile.created',aggregateType:'RuleProfileVersion',aggregateId:saved.id,
        correlationId:request.correlationId,requestId:request.requestId,
        payload:{version,schemaVersion:3,templateCode:template.code,templateVersion:template.version,
          checksum:saved.checksum},
      });
      return saved;
    },{maxWait:5000,timeout:15000,isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted});
  }

  private assertVerified(row:{schemaVersion:number;checksum:string;snapshot:unknown;industryCode:string;templateCode:string;templateVersion:number;templateHash:string}) {
    try {
      verifyGenericRuleProfileV3(row);
      const template=resolveRuleTemplate(row.industryCode,row.templateCode,row.templateVersion);
      if(!template || template.checksum!==row.templateHash) throw Error('RULE_TEMPLATE_CHECKSUM_INVALID');
    }catch {throw new ConflictException('RULE_PROFILE_INTEGRITY_FAILED');}
  }
}
