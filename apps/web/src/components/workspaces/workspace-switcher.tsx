'use client';

import type { WorkspaceSummary } from '@/components/auth/session-provider';

export function WorkspaceSwitcher({ workspaces, value, onChange }: {
  workspaces: WorkspaceSummary[];
  value?: string;
  onChange(value: string): void;
}) {
  if (workspaces.length === 0) return null;
  return <label className="flex items-center gap-3 text-sm text-slate-600">
    <span className="sr-only">Çalışma alanı</span>
    <select aria-label="Çalışma alanı" value={value ?? workspaces[0].id} onChange={(event) => onChange(event.target.value)} className="max-w-[230px] rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium text-slate-900">
      {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name} · {workspace.unitName}</option>)}
    </select>
  </label>;
}
