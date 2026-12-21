// Two-Tier Undo Manager: Immediate Ctrl+Z + 1-Hour Coalesced Change Batches

function hourBucketFor(tsMs) {
  const d = new Date(tsMs);
  d.setMinutes(0, 0, 0);
  return d.toISOString().slice(0, 16) + 'Z';
}

function cloneVal(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

/**
 * Records an invertible mutation in BOTH:
 * 1) Immediate undo stack (for fine-grained Ctrl+Z)
 * 2) Current 1-hour coalesced batch (for long-term Time Machine rollback & recency tracking)
 */
export function recordMutation(state, op) {
  const nowIso = op.timestamp || new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const bucket = hourBucketFor(nowMs);

  const fullOp = {
    opId: `op_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    label: op.label || `${op.entityType}.${op.field}`,
    entityType: op.entityType, // 'project' | 'task' | 'pantry' | 'calendar' | 'friend' | 'journal' | 'periodic'
    entityId: op.entityId,
    projectId: op.projectId || (op.entityType === 'project' ? op.entityId : null),
    field: op.field,
    oldVal: cloneVal(op.oldVal),
    newVal: cloneVal(op.newVal),
    changeWeight: op.changeWeight ?? 0.5
  };

  // Tier 1: Immediate undo stack (capped at 60)
  state.undoStack = state.undoStack || [];
  state.undoStack.push(fullOp);
  if (state.undoStack.length > 60) state.undoStack.shift();

  // Tier 2: 1-Hour Coalesced Batch
  state.undoBatches = state.undoBatches || [];
  let batch = state.undoBatches.find((b) => b.hourBucket === bucket && !b.revertedAt && !b.sealed);
  if (!batch) {
    batch = {
      batchId: `batch_${bucket}`,
      hourBucket: bucket,
      startedAt: nowIso,
      updatedAt: nowIso,
      sealed: false,
      revertedAt: null,
      totalWeight: 0,
      rawOpCount: 0,
      ops: []
    };
    state.undoBatches.unshift(batch);
  }

  batch.updatedAt = nowIso;
  batch.rawOpCount += 1;
  batch.totalWeight = Number((batch.totalWeight + fullOp.changeWeight).toFixed(2));

  // Coalesce same (entityType, entityId, field) within the same hour!
  const existingIdx = batch.ops.findIndex(
    (o) => o.entityType === fullOp.entityType && o.entityId === fullOp.entityId && o.field === fullOp.field
  );

  if (existingIdx >= 0) {
    const prev = batch.ops[existingIdx];
    prev.newVal = fullOp.newVal;
    prev.timestamp = fullOp.timestamp;
    prev.label = fullOp.label;
    prev.changeWeight = Number(Math.min(8, prev.changeWeight + fullOp.changeWeight).toFixed(2));
    // If net change cancelled out (e.g. A -> B -> A within the hour), drop it
    if (JSON.stringify(prev.oldVal) === JSON.stringify(prev.newVal)) {
      batch.ops.splice(existingIdx, 1);
    }
  } else {
    batch.ops.push(fullOp);
  }

  // Also log weighted change for project recency calculation
  if (fullOp.projectId && fullOp.changeWeight > 0) {
    state.changeLog.push({
      id: `ch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      batchId: batch.batchId,
      projectId: fullOp.projectId,
      entityId: fullOp.entityId,
      timestamp: nowIso,
      changeWeight: fullOp.changeWeight,
      summary: fullOp.label,
      revertedAt: null
    });
  }
}

function getCollection(state, entityType) {
  const map = {
    project: state.projects,
    task: state.tasks,
    pantry: state.pantryItems,
    calendar: state.calendarEvents,
    friend: state.friends,
    periodic: state.periodicTasks,
    nag: state.nags
  };
  return map[entityType] || null;
}

export function applyInverseOp(state, op) {
  if (op.entityType === 'journal') {
    state.journalText = op.oldVal;
    return true;
  }

  const col = getCollection(state, op.entityType);
  if (!col) return false;

  if (op.field === '__create__') {
    const idx = col.findIndex((x) => x.id === op.entityId);
    if (idx >= 0) col.splice(idx, 1);
    return true;
  }

  if (op.field === '__delete__') {
    if (op.oldVal) col.push(cloneVal(op.oldVal));
    return true;
  }

  const target = col.find((x) => x.id === op.entityId);
  if (!target) return false;

  if (op.field.startsWith('tab:')) {
    const tabName = op.field.slice(4);
    target.tabs = target.tabs || {};
    target.tabs[tabName] = cloneVal(op.oldVal);
    return true;
  }

  target[op.field] = cloneVal(op.oldVal);
  return true;
}

export function undoLastImmediate(state) {
  if (!state.undoStack || state.undoStack.length === 0) return null;
  const op = state.undoStack.pop();
  applyInverseOp(state, op);
  return op;
}

export function revertHourlyBatch(state, batchId) {
  const batch = (state.undoBatches || []).find((b) => b.batchId === batchId);
  if (!batch || batch.revertedAt) return null;

  // Replay inverse ops in reverse order
  for (let i = batch.ops.length - 1; i >= 0; i--) {
    applyInverseOp(state, batch.ops[i]);
  }
  batch.revertedAt = new Date().toISOString();

  // Mark changeLog entries from this batch as reverted so recency reflects rollback
  for (const ch of state.changeLog) {
    if (ch.batchId === batchId) ch.revertedAt = batch.revertedAt;
  }
  return batch;
}

export function sealCurrentHourBatch(state) {
  const open = (state.undoBatches || []).find((b) => !b.sealed && !b.revertedAt);
  if (!open) return null;
  open.sealed = true;
  return open;
}
