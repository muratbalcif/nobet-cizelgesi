import { BadRequestException, Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActorContext } from '../../tenancy/application/actor-context';
import { RequestContext } from '../../../shared/http/request-context';
import { checksumRuleSetSnapshot, RuleSetSchemaVersion, RuleSetSnapshot, validateRuleSetSnapshot, verifyRuleSetVersion } from '../domain/rule-set-policy';
import { RULE_SET_PERSISTENCE, RuleSetPersistence } from './rule-set-persistence.port';

@Injectable()
export class RuleSetService {
  constructor(@Inject(RULE_SET_PERSISTENCE) private readonly persistence: RuleSetPersistence) {}

  async current(organizationId: string) {
    const result = await this.persistence.current(organizationId);
    if (!result.current) return result;
    return { current: this.verify(result.current) };
  }

  async history(organizationId: string) {
    const result = await this.persistence.history(organizationId);
    return { items: result.items.map((item) => this.verify(item)) };
  }

  createVersion(actor: ActorContext, organizationId: string, input: unknown, request: RequestContext) {
    const schemaVersion: RuleSetSchemaVersion = 2;
    let snapshot: RuleSetSnapshot;
    try { snapshot = validateRuleSetSnapshot(input, schemaVersion); }
    catch (error) { throw new BadRequestException((error as Error).message); }
    const checksum = checksumRuleSetSnapshot(snapshot, schemaVersion);
    return this.persistence.createVersion(organizationId, schemaVersion, snapshot, checksum, actor.userId, {
      actorId: actor.userId,
      correlationId: request.correlationId,
      requestId: request.requestId,
      eventId: randomUUID(),
    });
  }

  private verify<T extends { schemaVersion: number; checksum: string; snapshot: unknown }>(record: T) {
    try { return verifyRuleSetVersion(record); }
    catch { throw new InternalServerErrorException('RULE_SET_CHECKSUM_INVALID'); }
  }
}
