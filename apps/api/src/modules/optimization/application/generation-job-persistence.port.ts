import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';

export interface GenerationJobPersistence {
  get(tenantId: string, scheduleId: string, revisionId: string, jobId: string): Promise<unknown>;
  getInWorkspace(tenantId: string, jobId: string): Promise<unknown>;
  cancel(actor: ActorContext, tenantId: string, scheduleId: string, revisionId: string, jobId: string, request: RequestContext): Promise<unknown>;
  cancelInWorkspace(actor: ActorContext, tenantId: string, jobId: string, request: RequestContext): Promise<unknown>;
  retry(actor: ActorContext, tenantId: string, scheduleId: string, revisionId: string, jobId: string, request: RequestContext): Promise<unknown>;
}

export const GENERATION_JOB_PERSISTENCE = 'GENERATION_JOB_PERSISTENCE';
