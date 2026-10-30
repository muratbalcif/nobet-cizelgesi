'use client';

import type { WorkspaceSummary } from '@/components/auth/session-provider';

export function WorkspaceSwitcher({ workspaces, value, onChange }: {
  workspaces: WorkspaceSummary[];
  value?: string;
  onChange(value: string): void;
}) {
  if (workspaces.length === 0) return null;
  return <label className="flex min-w-0 flex-1 items-center gap-3 text-sm text-slate-600 sm:flex-none">
    <span className="sr-only">Çalışma alanı</span>
    <select aria-label="Çalışma alanı" value={value ?? workspaces[0].id} onChange={(event) => onChange(event.target.value)} className="w-full min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium text-slate-900 sm:max-w-[230px]">
      {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name} · {workspace.unitName}</option>)}
    </select>
  </label>;
}
