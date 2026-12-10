import { digest } from '../origin/catalog.mjs';
import { comparePoints } from '../origin/text.mjs';
import { assess, assessClaim } from './decision.mjs';
import { checkReceipt } from './receipt-check.mjs';

function collate(parts) {
  const spans = [];
  for (const part of parts) {
    if (part.reason || !part.originalStart) {
      throw new Error('handoff includes a position without a copied origin');
    }
    const last = spans.at(-1);
    if (last && last.region === part.region && last.source === part.source
        && comparePoints(last.end, part.originalStart) === 0
        && comparePoints(last.generatedEnd, part.start) === 0) {
      last.end = part.originalEnd;
      last.generatedEnd = part.end;
      continue;
    }
    spans.push({
      source: part.source,
      region: part.region,
      start: part.originalStart,
      end: part.originalEnd,
      generatedStart: part.start,
      generatedEnd: part.end,
    });
  }
  return spans;
}

function makePacket(workspace, decision, run) {
  const { start, end } = decision.selection;
  const parts = workspace.trace.window(start, end);
  const spans = collate(parts);
  const excerpts = spans.map(span => {
    const source = workspace.catalog.excerpt(span.source, span.start, span.end);
    const emitted = workspace.trace.grid.slice(span.generatedStart, span.generatedEnd);
    if (emitted !== source.text) {
      throw new Error('receipt text cannot be explained by its origin');
    }
    return {
      ...source,
      region: span.region,
      generatedStart: span.generatedStart,
      generatedEnd: span.generatedEnd,
    };
  });
  const ids = new Set(decision.assignments.flatMap(item => item.evidence));
  const witnesses = run.events.filter(event => ids.has(event.id)).map(event => ({
    id: event.id,
    label: event.label,
    region: event.primary.region,
    generated: event.primary.position,
    original: event.primary.original,
  }));
  return {
    build: workspace.id,
    file: workspace.manifest.file,
    run: run.id,
    selection: decision.selection,
    assignments: decision.assignments,
    excerpts,
    witnesses,
  };
}

function witnessRecords(run, assignments) {
  const ids = new Set(assignments.flatMap(item => item.evidence));
  return run.events.filter(event => ids.has(event.id)).map(event => ({
    id: event.id,
    label: event.label,
    region: event.primary.region,
    generated: event.primary.position,
    original: event.primary.original,
  }));
}

function claimCopyRecord(copy) {
  return {
    ordinal: copy.ordinal,
    status: copy.status,
    source: copy.source,
    region: copy.region,
    owner: copy.owner,
    digest: copy.digest,
    start: copy.start,
    end: copy.end,
    text: copy.text,
    generatedStart: copy.generatedStart,
    generatedEnd: copy.generatedEnd,
    from: copy.from,
    until: copy.until,
    units: copy.units,
    anchors: copy.anchors,
    witnessIds: copy.witnessIds.slice(),
  };
}

// A copy-claim packet lists every complete copy of one registered original
// range as its own non-contiguous span. Text between copies is deliberately
// absent: it is unrelated generated glue and never enters the handover.
function makeClaimPacket(workspace, decision, run) {
  const { claim, inventory, assignments } = decision;
  const copies = inventory.complete.map(claimCopyRecord);
  const partialCopies = inventory.partial.map(claimCopyRecord);
  const excerpts = copies.map(copy => ({
    source: copy.source,
    digest: copy.digest,
    start: copy.start,
    end: copy.end,
    text: copy.text,
    region: copy.region,
    generatedStart: copy.generatedStart,
    generatedEnd: copy.generatedEnd,
  }));
  return {
    build: workspace.id,
    file: workspace.manifest.file,
    run: run?.id ?? null,
    kind: 'copies',
    claim: { ...claim },
    copies,
    partialCopies,
    excerpts,
    assignments: assignments.map(item => ({ ...item, evidence: item.evidence.slice() })),
    witnesses: witnessRecords(run, assignments),
  };
}

export class HandoffDesk {
  constructor(workspace, observations) {
    this.workspace = workspace;
    this.observations = observations;
    this.packets = new Map();
  }

  evaluate(selection, runId) {
    const run = runId ? this.observations.get(runId) : null;
    return assess(this.workspace, selection, run);
  }

  evaluateClaim(claim, runId) {
    const run = runId ? this.observations.get(runId) : null;
    return assessClaim(this.workspace, claim, run, { build: this.workspace.id });
  }

  issueClaim(region, runId) {
    return this.issue({ build: this.workspace.id, claim: { region } }, runId);
  }

  issue(selection, runId) {
    const run = runId ? this.observations.get(runId) : null;
    const decision = assess(this.workspace, selection, run);
    if (!decision.allowed) {
      return { decision, receipt: null };
    }
    const packet = decision.mode === 'copies'
      ? makeClaimPacket(this.workspace, decision, run)
      : makePacket(this.workspace, decision, run);
    const id = digest(JSON.stringify(packet));
    if (!this.packets.has(id)) {
      if (this.packets.size >= 512) {
        throw new Error('handoff notebook full');
      }
      const receipt = { id, ...packet };
      const verification = checkReceipt(this.workspace, receipt);
      if (!verification.valid) {
        throw new Error('handoff packet failed consistency check: '
          + verification.issues.map(issue => issue.code + ' ' + JSON.stringify(issue.detail ?? null)).join('; '));
      }
      this.packets.set(id, receipt);
    }
    return {
      decision,
      receipt: this.pickup(id),
    };
  }

  pickup(id) {
    const packet = this.packets.get(id);
    if (!packet) {
      throw new Error('handoff was not issued');
    }
    return structuredClone(packet);
  }

  inventory() {
    return [...this.packets.values()].map(packet => {
      const owners = [...new Set(packet.assignments.map(item => item.owner))];
      if (packet.kind === 'copies') {
        return {
          id: packet.id,
          run: packet.run,
          mode: 'copies',
          region: packet.claim.region,
          copies: packet.copies.length,
          partial: packet.partialCopies.length,
          owners,
          excerpts: packet.excerpts.length,
        };
      }
      return {
        id: packet.id,
        run: packet.run,
        mode: 'range',
        start: packet.selection.start,
        end: packet.selection.end,
        owners,
        excerpts: packet.excerpts.length,
      };
    });
  }
}
