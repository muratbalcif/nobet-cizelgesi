interface FeedbackStateProps {
  kind: 'success' | 'pending';
  message: string;
  compact?: boolean;
}

/** Shared accessible feedback for completed actions and decisions awaiting approval. */
export function FeedbackState({ kind, message, compact = false }: FeedbackStateProps) {
  const tone = kind === 'success'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
    : 'border-amber-200 bg-amber-50 text-amber-950';
  const size = compact ? 'inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold' : 'block rounded-xl border p-3 text-sm font-medium';

  return <p role="status" aria-live="polite" className={`${size} ${tone}`}>{message}</p>;
}
