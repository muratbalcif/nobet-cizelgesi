interface LoadingStateProps {
  label?: string;
}

export function LoadingState({ label = 'Yükleniyor' }: LoadingStateProps) {
  return (
    <div role="status" aria-live="polite" className="flex min-h-36 items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white p-6 text-sm font-medium text-slate-600">
      <span aria-hidden="true" className="size-5 animate-spin rounded-full border-2 border-slate-200 border-t-teal-700" />
      <span>{label}</span>
    </div>
  );
}
