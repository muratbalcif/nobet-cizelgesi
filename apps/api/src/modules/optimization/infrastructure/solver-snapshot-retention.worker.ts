import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { SolverSnapshotStore, SOLVER_SNAPSHOT_STORE } from '../application/solver-snapshot.port';

@Injectable()
export class SolverSnapshotRetentionWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(@Inject(SOLVER_SNAPSHOT_STORE) private readonly store: SolverSnapshotStore) {}
  onModuleInit(): void {
    this.timer = setInterval(() => { void this.store.deleteExpired(new Date()).catch(() => undefined); }, 60 * 60 * 1000);
    this.timer.unref();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }
}
