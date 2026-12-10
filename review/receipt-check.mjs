import { digest, list } from '../origin/catalog.mjs';
import { comparePoints } from '../origin/text.mjs';
import { claimInventory } from './copies.mjs';
import {
  addIssue,
  checkAssignments,
  checkLegacyReceipt,
  verifyWitnesses,
} from './receipt-check-legacy.mjs';

function samePoint(left, right) {
  return Boolean(left && right && comparePoints(left, right) === 0);
}

function verifyClaimCopy(workspace, declared, expected, issues, totals, accumulate) {
  if (!declared || typeof declared !== 'object') {
    addIssue(issues, 'receipt-copy-invalid', null);
    return;
  }
  const detail = declared.generatedStart ?? declared.from ?? null;
  if (declared.status !== expected.status) {
    addIssue(issues, 'receipt-copy-status', detail);
  }
  if (declared.source !== expected.source || declared.region !== expected.region
      || declared.owner !== expected.owner) {
    addIssue(issues, 'receipt-copy-mismatch', detail);
  }
  if (!samePoint(declared.generatedStart, expected.generatedStart)
      || !samePoint(declared.generatedEnd, expected.generatedEnd)
      || !samePoint(declared.start, expected.start)
      || !samePoint(declared.end, expected.end)) {
    addIssue(issues, 'receipt-copy-mismatch', detail);
  }
  if (declared.from !== expected.from || declared.until !== expected.until
      || declared.units !== expected.units || declared.anchors !== expected.anchors) {
    addIssue(issues, 'receipt-copy-mismatch', detail);
  }
  const source = workspace.catalog.require(declared.source);
  if (declared.digest !== source.hash) {
    addIssue(issues, 'receipt-source-stale', declared.source);
  }
  const original = workspace.catalog.excerpt(declared.source, declared.start, declared.end);
  if (original.text !== declared.text || original.digest !== declared.digest) {
    addIssue(issues, 'receipt-source-stale', declared.source);
  }
  const emitted = workspace.trace.grid.text.slice(declared.from, declared.until);
  if (emitted !== declared.text) {
    addIssue(issues, 'receipt-copy-mismatch', detail);
  }
  // Re-walk the source map over this one copy and check every adjacent
  // mapping fragment agrees with the declared original progression.
  const trace = workspace.trace.window(declared.generatedStart, declared.generatedEnd);
  const sourceGrid = source.grid;
  const origin = sourceGrid.offset(declared.start);
  for (const part of trace) {
    if (part.reason || part.source !== declared.source || part.region !== declared.region
        || sourceGrid.offset(part.originalStart) !== origin + part.from - declared.from) {
      addIssue(issues, 'receipt-origin-mismatch', part.start);
      break;
    }
  }
  if (accumulate) {
    totals.set(declared.region, (totals.get(declared.region) || 0) + Number(declared.units || 0));
  }
}

// Independent reconciliation of a copy-claim ticket against the publication:
// the verifier rebuilds the complete/partial copy set from bundle + map and
// requires the receipt to account for every complete copy, even if the ticket
// hash was recomputed after an edit.
function checkClaimReceipt(workspace, packet, issues) {
  const rawClaim = packet.claim;
  if (!rawClaim || typeof rawClaim !== 'object') {
    throw new Error('copies receipt missing claim');
  }
  const inventory = claimInventory(workspace, rawClaim.region);
  const scope = inventory.scope;
  if (rawClaim.source !== scope.source
      || !samePoint(rawClaim.start, scope.start)
      || !samePoint(rawClaim.end, scope.end)
      || rawClaim.units !== scope.units) {
    addIssue(issues, 'receipt-claim-scope', rawClaim.region);
  }

  const declaredCopies = list(packet.copies, 'receipt copies');
  if (!declaredCopies.length) {
    addIssue(issues, 'receipt-copy-missing', rawClaim.region);
  }
  const totals = new Map();
  const matchedComplete = new Set();
  for (const declared of declaredCopies) {
    const expected = inventory.complete.find(item =>
      declared?.from === item.from && declared?.until === item.until);
    if (!expected) {
      addIssue(issues, 'receipt-copy-unknown', declared?.generatedStart ?? declared?.from ?? null);
      continue;
    }
    if (matchedComplete.has(expected.from)) {
      addIssue(issues, 'receipt-copy-repeated', expected.generatedStart);
    }
    matchedComplete.add(expected.from);
    verifyClaimCopy(workspace, declared, expected, issues, totals, true);
  }
  for (const expected of inventory.complete) {
    if (!matchedComplete.has(expected.from)) {
      addIssue(issues, 'receipt-copy-missing', expected.generatedStart);
    }
  }

  // Partial appearances must be marked on the ticket as well.
  if (!Array.isArray(packet.partialCopies)) {
    addIssue(issues, 'receipt-partial-unlisted', rawClaim.region);
  } else {
    const matchedPartial = new Set();
    for (const declared of packet.partialCopies) {
      const expected = inventory.partial.find(item =>
        declared?.from === item.from && declared?.until === item.until);
      if (!expected) {
        addIssue(issues, 'receipt-partial-unknown', declared?.generatedStart ?? declared?.from ?? null);
        continue;
      }
      matchedPartial.add(expected.from);
      verifyClaimCopy(workspace, declared, expected, issues, totals, false);
    }
    for (const expected of inventory.partial) {
      if (!matchedPartial.has(expected.from)) {
        addIssue(issues, 'receipt-partial-missing', expected.generatedStart);
      }
    }
  }

  const witnesses = verifyWitnesses(workspace, packet, issues);
  checkAssignments(workspace, packet, totals, witnesses, issues);
}

export function checkReceipt(workspace, packet) {
  const { id, ...content } = packet;
  const issues = [];
  if (id !== digest(JSON.stringify(content))) {
    addIssue(issues, 'receipt-digest', id);
  }
  if (packet.file !== workspace.manifest.file || packet.build !== workspace.id) {
    addIssue(issues, 'receipt-build', packet.build);
    return { valid: false, build: workspace.id, receipt: id, issues };
  }
  try {
    if (packet.kind === 'copies' || packet.claim) {
      checkClaimReceipt(workspace, packet, issues);
    } else {
      checkLegacyReceipt(workspace, packet, issues);
    }
  } catch (error) {
    addIssue(issues, 'receipt-invalid', error.message);
  }
  return {
    valid: issues.length === 0,
    build: workspace.id,
    receipt: id,
    issues,
  };
}
