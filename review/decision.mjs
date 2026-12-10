import { readPoint } from '../origin/text.mjs';
import { annotateCopyWitnesses, claimDescriptor, claimInventory } from './copies.mjs';

export function readSelection(workspace, raw) {
  if (!raw || raw.build !== workspace.id) {
    throw new Error('select a window in the current build');
  }
  const start = readPoint(raw.start);
  const end = readPoint(raw.end);
  const range = workspace.trace.grid.interval(start, end);
  return {
    build: workspace.id,
    start: range.start,
    end: range.end,
    units: range.length,
  };
}

function witnessesByRegion(run) {
  const byRegion = new Map();
  if (!run) {
    return byRegion;
  }
  for (const event of run.events) {
    if (event.reason || !event.primary?.region) {
      continue;
    }
    const region = event.primary.region;
    const events = byRegion.get(region) || [];
    events.push(event.id);
    byRegion.set(region, events);
  }
  return byRegion;
}

function gapIssues(parts) {
  const issues = [];
  for (const part of parts) {
    if (!part.reason) {
      continue;
    }
    const last = issues.at(-1);
    if (last && last.reason === part.reason && last.until === part.from) {
      last.end = part.end;
      last.until = part.until;
      last.units += part.length;
      continue;
    }
    issues.push({
      type: 'coverage',
      reason: part.reason,
      start: part.start,
      end: part.end,
      from: part.from,
      until: part.until,
      units: part.length,
    });
  }
  return issues;
}

export function assessClaim(workspace, claimInput, run, envelope = {}) {
  const regionId = typeof claimInput === 'string'
    ? claimInput
    : claimInput?.region ?? claimInput?.regionId ?? claimInput?.id;
  if (!regionId || typeof regionId !== 'string') {
    throw new Error('copy claim needs a registered region');
  }
  if (envelope.build && envelope.build !== workspace.id) {
    throw new Error('select a window in the current build');
  }
  if (run && run.build !== workspace.id) {
    throw new Error('capture and selection belong to different builds');
  }
  const inventory = claimInventory(workspace, regionId);
  const evidence = annotateCopyWitnesses(inventory, run, workspace);
  const issues = [];
  for (const copy of inventory.copies) {
    if (copy.verbatim) {
      continue;
    }
    issues.push({
      type: 'coverage',
      reason: 'copy-mismatch',
      region: regionId,
      ordinal: copy.ordinal,
      start: copy.generatedStart,
      end: copy.generatedEnd,
      from: copy.from,
      until: copy.until,
      units: copy.units,
    });
  }
  if (inventory.complete.length === 0) {
    issues.push({
      type: 'coverage',
      reason: 'no-complete-copy',
      region: regionId,
      owner: inventory.scope.owner,
    });
  }
  if (!evidence.length) {
    issues.push({
      type: 'diagnostic',
      reason: 'missing-witness',
      region: regionId,
      owner: inventory.scope.owner,
    });
  }
  const assignment = {
    region: regionId,
    owner: inventory.scope.owner,
    source: inventory.scope.source,
    units: inventory.complete.reduce((total, copy) => total + copy.units, 0),
    evidence: evidence.slice(),
  };
  return {
    mode: 'copies',
    allowed: issues.length === 0 && inventory.complete.length > 0,
    build: workspace.id,
    run: run?.id ?? null,
    claim: claimDescriptor(inventory),
    inventory,
    assignments: [assignment],
    issues,
    marks: inventory.partial.map(copy => ({
      kind: 'partial-copy',
      region: regionId,
      ordinal: copy.ordinal,
      start: copy.generatedStart,
      end: copy.generatedEnd,
      originalStart: copy.start,
      originalEnd: copy.end,
      units: copy.units,
    })),
  };
}

export function assess(workspace, selection, run) {
  if (selection && (selection.claim || (typeof selection.region === 'string' && !selection.start))) {
    const claimInput = selection.claim ?? { region: selection.region };
    return assessClaim(workspace, claimInput, run, selection);
  }
  const bounds = readSelection(workspace, selection);
  if (run && run.build !== bounds.build) {
    throw new Error('capture and selection belong to different builds');
  }
  const coverage = workspace.trace.inspect(bounds.start, bounds.end);
  const witnesses = witnessesByRegion(run);
  const issues = gapIssues(coverage.parts);
  const assignments = [];
  for (const [region, units] of Object.entries(coverage.regions)) {
    const definition = workspace.regions.require(region);
    const evidence = witnesses.get(region) || [];
    assignments.push({
      region,
      owner: definition.owner,
      source: definition.source,
      units,
      evidence: evidence.slice(),
    });
    if (!evidence.length) {
      issues.push({
        type: 'diagnostic',
        reason: 'missing-witness',
        region,
        owner: definition.owner,
      });
    }
  }
  return {
    allowed: issues.length === 0 && assignments.length > 0,
    build: workspace.id,
    run: run?.id ?? null,
    selection: bounds,
    verified: coverage.verified,
    assignments,
    issues,
  };
}
