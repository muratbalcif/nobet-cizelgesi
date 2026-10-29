export type ScheduleRevisionStatus = 'DRAFT' | 'GENERATING' | 'READY' | 'PUBLISHED' | 'ARCHIVED';

/** Failed generation is a job result; it does not mutate an already published revision. */
const transitions: Record<ScheduleRevisionStatus, readonly ScheduleRevisionStatus[]> = {
  DRAFT: ['GENERATING', 'READY'],
  GENERATING: ['DRAFT', 'READY'],
  READY: ['DRAFT', 'PUBLISHED'],
  PUBLISHED: [],
  ARCHIVED: [],
};

export function assertRevisionTransition(from: ScheduleRevisionStatus, to: ScheduleRevisionStatus): void {
  if (!transitions[from].includes(to)) {
    throw new Error('INVALID_REVISION_TRANSITION');
  }
}
