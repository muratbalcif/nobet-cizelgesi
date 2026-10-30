export interface GenerationQueueMessage {
  readonly jobId: string;
  readonly deliveryId: string;
  readonly tenantId: string;
  readonly revisionId: string;
  readonly snapshotHash: string;
  readonly correlationId: string;
  readonly requestId: string;
}

export interface GenerationQueue {
  enqueue(message: GenerationQueueMessage): Promise<void>;
  cancel(deliveryId: string): Promise<void>;
}

export const GENERATION_QUEUE = 'GENERATION_QUEUE';
export const GENERATION_QUEUE_NAME = 'schedule-generation';
