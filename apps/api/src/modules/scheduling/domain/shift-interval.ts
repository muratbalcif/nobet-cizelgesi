/** Pure domain value object: time windows use half-open intervals [start,end). */
export class ShiftInterval {
  readonly startsAt: Date;
  readonly endsAt: Date;

  constructor(startsAt: Date, endsAt: Date) {
    const start = startsAt.getTime();
    const end = endsAt.getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      throw new Error('INVALID_SHIFT_INTERVAL');
    }
    this.startsAt = new Date(start);
    this.endsAt = new Date(end);
  }

  get durationMinutes(): number {
    return (this.endsAt.getTime() - this.startsAt.getTime()) / 60000;
  }

  overlaps(other: ShiftInterval): boolean {
    return this.startsAt.getTime() < other.endsAt.getTime() &&
      other.startsAt.getTime() < this.endsAt.getTime();
  }

  /** Non-negative minutes between two non-overlapping assignments; null for overlap. */
  gapMinutes(other: ShiftInterval): number | null {
    if (this.overlaps(other)) return null;
    if (this.endsAt.getTime() <= other.startsAt.getTime()) {
      return (other.startsAt.getTime() - this.endsAt.getTime()) / 60000;
    }
    return (this.startsAt.getTime() - other.endsAt.getTime()) / 60000;
  }
}
