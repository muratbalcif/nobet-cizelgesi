import { Inject, Injectable } from '@nestjs/common';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { GENERATION_JOB_PERSISTENCE, GenerationJobPersistence } from './generation-job-persistence.port';

@Injectable()
export class GenerationJobService {
  constructor(@Inject(GENERATION_JOB_PERSISTENCE) private readonly persistence: GenerationJobPersistence) {}

  get(tenantId: string, scheduleId: string, revisionId: string, jobId: string) {
    return this.persistence.get(tenantId, scheduleId, revisionId, jobId);
  }

  getInWorkspace(tenantId: string, jobId: string) {
    return this.persistence.getInWorkspace(tenantId, jobId);
  }

  cancel(actor: ActorContext, tenantId: string, scheduleId: string, revisionId: string, jobId: string, request: RequestContext) {
    return this.persistence.cancel(actor, tenantId, scheduleId, revisionId, jobId, request);
  }

  cancelInWorkspace(actor: ActorContext, tenantId: string, jobId: string, request: RequestContext) {
    return this.persistence.cancelInWorkspace(actor, tenantId, jobId, request);
  }

  retry(actor: ActorContext, tenantId: string, scheduleId: string, revisionId: string, jobId: string, request: RequestContext) {
    return this.persistence.retry(actor, tenantId, scheduleId, revisionId, jobId, request);
  }
}
