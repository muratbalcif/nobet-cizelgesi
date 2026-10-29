interface ErrorStateProps {
  message: string;
  correlationId?: string;
  onRetry?: () => void;
}

export function ErrorState({ message, correlationId, onRetry }: ErrorStateProps) {
  return (
    <section role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-rose-950">
      <h2 className="text-sm font-semibold">Bir sorun oluştu</h2>
      <p className="mt-1 text-sm leading-6 text-rose-900">{message}</p>
      {correlationId ? <p className="mt-3 text-xs text-rose-800">Destek kodu: <code>{correlationId}</code></p> : null}
      {onRetry ? (
        <button type="button" onClick={onRetry} className="mt-4 min-h-10 rounded-lg border border-rose-300 bg-white px-4 text-sm font-semibold text-rose-900 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700">
          Yeniden dene
        </button>
      ) : null}
    </section>
  );
}
