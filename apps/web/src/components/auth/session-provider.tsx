'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiProblemError } from '@/shared/api/api-error';
import { unauthorizedRedirectTarget } from '@/client/auth-redirect';

export interface WorkspaceSummary {
  id: string;
  name: string;
  unitName: string;
  timezone: string;
  industryCode?: string;
  role: 'OWNER' | 'SCHEDULER' | 'VIEWER';
}

type SessionStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'error';
interface SessionContextValue {
  status: SessionStatus;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId?: string;
  setActiveWorkspace(id: string): void;
  refreshSession(preferredWorkspaceId?: string): Promise<void>;
  logout(): Promise<void>;
  error?: ApiProblemError;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>();
  const [error, setError] = useState<ApiProblemError>();
  const refreshInFlight = useRef<Promise<void> | null>(null);

  const refreshSession = useCallback(async (preferredWorkspaceId?: string) => {
    if (refreshInFlight.current) await refreshInFlight.current;
    const pending = (async () => {
      setStatus('loading');
      setError(undefined);
      try {
        const response = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' });
        const payload = await response.json() as { workspaces?: WorkspaceSummary[]; code?: string; correlationId?: string };
        if (!response.ok) {
          if (response.status === 401) {
            setWorkspaces([]);
            setStatus('unauthenticated');
            const redirect = typeof window === 'undefined'
              ? '/login'
              : unauthorizedRedirectTarget(401, window.location.pathname, window.location.search) ?? '/login';
            router.replace(redirect);
            return;
          }
          throw new ApiProblemError(response.status, payload.code ?? 'REQUEST_FAILED', payload.correlationId);
        }
        if (!Array.isArray(payload.workspaces)) throw new ApiProblemError(502, 'INVALID_API_RESPONSE');
        setWorkspaces(payload.workspaces);
        setActiveWorkspaceId((current) =>
          (preferredWorkspaceId && payload.workspaces!.some(workspace => workspace.id === preferredWorkspaceId))
            ? preferredWorkspaceId
            : payload.workspaces!.some(workspace => workspace.id === current) ? current : payload.workspaces![0]?.id);
        setStatus('authenticated');
      } catch (cause) {
        setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
        setStatus('error');
      }
    })();
    refreshInFlight.current = pending;
    try { await pending; }
    finally { if (refreshInFlight.current === pending) refreshInFlight.current = null; }
  }, [router]);

  const logout = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    setWorkspaces([]);
    setActiveWorkspaceId(undefined);
    setStatus('unauthenticated');
    router.replace('/login');
  }, [router]);

  useEffect(() => { void refreshSession(); }, [refreshSession]);
  const setActiveWorkspace = useCallback((id: string) => {
    if (workspaces.some((workspace) => workspace.id === id)) setActiveWorkspaceId(id);
  }, [workspaces]);
  const value = useMemo(() => ({ status, workspaces, activeWorkspaceId, setActiveWorkspace, refreshSession, logout, error }), [status, workspaces, activeWorkspaceId, setActiveWorkspace, refreshSession, logout, error]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
