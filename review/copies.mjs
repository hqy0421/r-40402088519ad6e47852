// A copy claim is keyed by a registered responsibility region, whose bounds are
// the single original-manuscript range that every complete copy must reproduce.
export function claimScope(workspace, regionId) {
  const region = workspace.regions.require(regionId);
  const source = workspace.catalog.require(region.source);
  const text = source.grid.slice(region.start, region.end);
  return {
    region: region.id,
    title: region.title,
    owner: region.owner,
    source: region.source,
    start: region.start,
    end: region.end,
    from: region.from,
    until: region.until,
    units: region.until - region.from,
    text,
    digest: source.hash,
  };
}

function classifyGroup(workspace, group, scope, ordinal) {
  const sourceGrid = workspace.catalog.require(scope.source).grid;
  const originalFrom = sourceGrid.offset(group.originalStart);
  const originalUntil = sourceGrid.offset(group.originalEnd);
  const exactScope = originalFrom === scope.from && originalUntil === scope.until;
  const containedInScope = originalFrom >= scope.from && originalUntil <= scope.until;
  const status = exactScope ? 'complete' : containedInScope ? 'partial' : 'outside';
  const generatedText = workspace.trace.grid.text.slice(group.from, group.until);
  const originalText = sourceGrid.text.slice(originalFrom, originalUntil);
  const verbatim = generatedText === originalText
    && (status !== 'complete'
      || (generatedText === scope.text && group.length === scope.units));
  return {
    ordinal,
    status,
    verbatim,
    source: scope.source,
    region: scope.region,
    owner: scope.owner,
    // Actual mapped original interval of this occurrence.
    start: group.originalStart,
    end: group.originalEnd,
    originalFrom,
    originalUntil,
    // Generated interval of the merged copy (adjacent mapping fragments count as one).
    generatedStart: group.start,
    generatedEnd: group.end,
    from: group.from,
    until: group.until,
    units: group.length,
    anchors: group.anchors,
    text: generatedText,
    digest: scope.digest,
    witnessIds: [],
  };
}

// Independently rebuild the copy inventory of one registered original range
// from the published bundle and its source map. Issuance and offline receipt
// checking both go through this function, so the ticket cannot define its own
// notion of which copies exist.
export function claimInventory(workspace, regionId) {
  const scope = claimScope(workspace, regionId);
  const groups = workspace.occurrences.list(regionId);
  const copies = groups.map((group, index) => classifyGroup(workspace, group, scope, index + 1));
  return {
    scope,
    copies,
    complete: copies.filter(copy => copy.status === 'complete'),
    partial: copies.filter(copy => copy.status === 'partial'),
    outside: copies.filter(copy => copy.status === 'outside'),
  };
}

// Attach accepted capture events to the concrete copy span whose generated
// coordinates contain the stack frame. Region-level site evidence still gates
// the claim; this per-copy linkage makes the scene location auditable.
export function annotateCopyWitnesses(inventory, run, workspace) {
  if (!run) {
    return [];
  }
  const events = run.events.filter(event =>
    !event.reason && event.primary?.region === inventory.scope.region);
  for (const copy of inventory.copies) {
    copy.witnessIds = events.filter(event => {
      const offset = workspace.trace.grid.offset(event.primary.position);
      return offset >= copy.from && offset < copy.until;
    }).map(event => event.id);
  }
  return events.map(event => event.id);
}

// Shape consumed by the web region panel and the CLI: generated coordinates
// are exposed as start/end while the original interval stays explicit.
export function copyView(copy) {
  return {
    ordinal: copy.ordinal,
    status: copy.status,
    verbatim: copy.verbatim,
    units: copy.units,
    anchors: copy.anchors,
    from: copy.from,
    until: copy.until,
    start: copy.generatedStart,
    end: copy.generatedEnd,
    generatedStart: copy.generatedStart,
    generatedEnd: copy.generatedEnd,
    originalStart: copy.start,
    originalEnd: copy.end,
    witnessIds: copy.witnessIds.slice(),
  };
}

export function claimDescriptor(inventory) {
  const { scope } = inventory;
  return {
    region: scope.region,
    source: scope.source,
    start: scope.start,
    end: scope.end,
    units: scope.units,
  };
}
