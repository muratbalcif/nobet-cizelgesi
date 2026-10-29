export interface RevisionChangeSummary {
  addedShifts: number;
  removedShifts: number;
  changedShifts: number;
  addedAssignments: number;
  removedAssignments: number;
  changedAssignments: number;
  totalChanges: number;
}

export function revisionChangeSummary(summary: RevisionChangeSummary): string {
  if (summary.totalChanges === 0) return 'Değişiklik yok';
  const labels = [
    [summary.addedShifts, 'vardiya eklendi'],
    [summary.removedShifts, 'vardiya kaldırıldı'],
    [summary.changedShifts, 'vardiya bilgisi değişti'],
    [summary.addedAssignments, 'atama eklendi'],
    [summary.removedAssignments, 'atama kaldırıldı'],
    [summary.changedAssignments, 'atama yöntemi değişti'],
  ] as const;
  return labels.filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`).join(' · ');
}
