# F3-04 Drag-and-drop schedule editing

## Decisions
- Extend the F3-03 workspace-scoped assignment command with atomic `MOVE` and `SWAP` operations. Dropping an assigned employee onto an open slot moves the assignment; dropping it onto an occupied slot swaps the two staff. Persistence locates the source and target within the same tenant/revision and validates the resulting placements in one transaction.
- The calendar provides native HTML drag/drop for desktop use, with accessible shift/person selection and confirm controls for touch and keyboard users. Dragging an employee onto an open/occupied slot previews the proposed result only in local presentation state.
- The preview is never written into canonical calendar data. Only a successful API response followed by a fresh calendar read shows the change. Validation, conflict, or stale-version errors discard the preview and retain/reload persisted state.
- Only DRAFT/READY, same-workspace own staff are editable. PUBLISHED remains immutable and must be forked first. Any `UNVERIFIED_EXTERNAL` warning locks editing for that revision.
- Reuse central RBAC, tenant-scoped persistence, expectedVersion, transaction audit/outbox, same-origin proxy, and no schema migration.

## Acceptance
- Assign a staff member from the pool to an open slot, move an already assigned staff member to an open slot, replace an occupied slot from available staff, and atomically swap two assigned staff between shifts.
- Reject invalid capacity, qualification, leave, rest/overlap, tenant, revision state, and stale version without persisting optimistic UI state.
- Keyboard and touch users can choose source/target and confirm a move without dragging; status and errors are announced to assistive technology.
