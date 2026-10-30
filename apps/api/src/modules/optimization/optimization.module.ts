import { Module } from '@nestjs/common';
import { CreateSolverSnapshotService } from './application/create-solver-snapshot.service';
import { SOLVER_SNAPSHOT_STORE } from './application/solver-snapshot.port';
import { PrismaSolverSnapshotStore } from './infrastructure/prisma-solver-snapshot-store';
import { SolverSnapshotRetentionWorker } from './infrastructure/solver-snapshot-retention.worker';
import { SolverSnapshotsController } from './presentation/solver-snapshots.controller';
import { GenerationJobsController } from './presentation/generation-jobs.controller';
import { GenerationJobService } from './application/generation-job.service';
import { GENERATION_QUEUE } from './application/generation-queue.port';
import { BullMqGenerationQueue } from './infrastructure/bullmq-generation-queue';
import { GenerationOutboxPublisher } from './infrastructure/generation-outbox-publisher';
import { HttpOutboxPublisher } from '../audit/infrastructure/http-outbox-publisher';
import { GenerationWorker } from './infrastructure/generation.worker';
import { GENERATION_JOB_PERSISTENCE } from './application/generation-job-persistence.port';
import { PrismaGenerationJobPersistence } from './infrastructure/prisma-generation-job-persistence';
import { ScheduleGenerationController } from './presentation/schedule-generation.controller';
import { WorkspaceGenerationJobsController } from './presentation/workspace-generation-jobs.controller';

@Module({
  controllers: [SolverSnapshotsController, GenerationJobsController, ScheduleGenerationController, WorkspaceGenerationJobsController],
  providers: [
    CreateSolverSnapshotService,
    GenerationJobService,
    { provide: GENERATION_JOB_PERSISTENCE, useClass: PrismaGenerationJobPersistence },
    { provide: SOLVER_SNAPSHOT_STORE, useClass: PrismaSolverSnapshotStore },
    BullMqGenerationQueue,
    { provide: GENERATION_QUEUE, useExisting: BullMqGenerationQueue },
    GenerationOutboxPublisher,
    HttpOutboxPublisher,
    GenerationWorker,
    SolverSnapshotRetentionWorker,
  ],
  exports: [GenerationOutboxPublisher, BullMqGenerationQueue, GenerationWorker],
})
export class OptimizationModule {}
