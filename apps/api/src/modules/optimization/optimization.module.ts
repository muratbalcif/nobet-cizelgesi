import { Module } from '@nestjs/common';
import { CreateSolverSnapshotService } from './application/create-solver-snapshot.service';
import { SOLVER_SNAPSHOT_STORE } from './application/solver-snapshot.port';
import { PrismaSolverSnapshotStore } from './infrastructure/prisma-solver-snapshot-store';
import { SolverSnapshotRetentionWorker } from './infrastructure/solver-snapshot-retention.worker';
import { SolverSnapshotsController } from './presentation/solver-snapshots.controller';

@Module({
  controllers: [SolverSnapshotsController],
  providers: [CreateSolverSnapshotService, { provide: SOLVER_SNAPSHOT_STORE, useClass: PrismaSolverSnapshotStore }, SolverSnapshotRetentionWorker],
})
export class OptimizationModule {}
