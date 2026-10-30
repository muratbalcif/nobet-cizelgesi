'use client';

import { useSession } from './session-provider';

export function LogoutButton() {
  const { logout } = useSession();
  return <button onClick={() => void logout()} className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Oturumu kapat</button>;
}
