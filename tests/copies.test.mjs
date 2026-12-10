import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../origin/catalog.mjs';
import { TextGrid } from '../origin/text.mjs';
import { createWorkspace } from '../assembly/workspace.mjs';
import { publish } from '../assembly/publication.mjs';
import { ObservationLog } from '../diagnostics/observations.mjs';
import { HandoffDesk } from '../review/handoff.mjs';
import { checkReceipt } from '../review/receipt-check.mjs';
import { claimInventory, copyView } from '../review/copies.mjs';
import { WorkSession } from '../web/session.mjs';
import { serveWorkspace } from '../web/server.mjs';
import { event, fixture, fullReadings, readings, resource } from './fixtures.mjs';

const sourceRoot = fileURLToPath(new URL('../', import.meta.url));

// A compact recipe with one registered original range reproduced twice in
// full and once as a prefix-only occurrence, with unrelated glue between.
function syntheticWorkspace({ partialOnly = false } = {}) {
  const sourceText = 'function claim() {\n  return 42;\n}\n';
  const grid = new TextGrid(sourceText, 'claim.js');
  const fullEnd = grid.position(33);   // {line:2,column:1} — the closing brace
  const prefixEnd = grid.position(31);  // {line:1,column:12} — drops '\n}'
  const steps = [
    { id: 'header', kind: 'literal', text: "'use strict';\n" },
  ];
  if (!partialOnly) {
    steps.push(
      { id: 'first-full', kind: 'copy', source: 'claim.js', end: fullEnd },
      { id: 'gap-one', kind: 'literal', text: '\n/* unrelated gap A */\n' },
      { id: 'second-full', kind: 'copy', source: 'claim.js', end: fullEnd },
      { id: 'gap-two', kind: 'literal', text: '\n/* unrelated gap B */\n' },
    );
  }
  steps.push(
    { id: 'partial-head', kind: 'copy', source: 'claim.js', end: prefixEnd },
    { id: 'tail-glue', kind: 'literal', text: '\n' },
  );
  return createWorkspace({
    label: 'copy claim synthetic',
    file: 'claim-bundle.js',
    sourceFiles: ['claim.js'],
    regions: [{
      id: 'core', title: '领取核心', owner: 'claims', source: 'claim.js',
      start: { line: 0, column: 0 }, end: fullEnd,
    }],
    sites: [{ label: 'claim-check', region: 'core' }],
    steps,
    windows: [partialOnly
      ? { id: 'partial-only', title: 'partial only', first: 'partial-head', last: 'partial-head' }
      : { id: 'all-copies', title: 'all copies', first: 'first-full', last: 'partial-head' }],
  }, [{ name: 'claim.js', text: sourceText }]);
}

function syntheticResource(ws) {
  return 'http://127.0.0.1:9/owned/' + ws.id + '/claim-bundle.js';
}

function forgeMissingCopy(receipt, ordinalToRemove) {
  const forged = structuredClone(receipt);
  const index = forged.copies.findIndex(copy => copy.ordinal === ordinalToRemove);
  assert.notEqual(index, -1);
  forged.copies.splice(index, 1);
  delete forged.id;
  forged.id = digest(JSON.stringify(forged));
  return forged;
}

test('claim inventory merges the 62 adjacent fragments of each east copy into one complete copy', async () => {
  const ws = await fixture();
  const inventory = claimInventory(ws, 'east');
  assert.equal(inventory.scope.region, 'east');
  assert.equal(inventory.scope.units, 163);
  assert.equal(inventory.copies.length, 2);
  assert.equal(inventory.complete.length, 2);
  assert.equal(inventory.partial.length, 0);
  assert.deepEqual(inventory.complete.map(copy => [copy.from, copy.until]), [[14, 177], [498, 661]]);
  assert.deepEqual(inventory.complete.map(copy => copy.anchors), [62, 62]);
  for (const copy of inventory.complete) {
    assert.equal(copy.status, 'complete');
    assert.equal(copy.verbatim, true);
    assert.equal(copy.units, 163);
    assert.equal(copy.text, inventory.scope.text);
    assert.deepEqual(copy.start, { line: 0, column: 0 });
    assert.deepEqual(copy.end, { line: 4, column: 2 });
  }
  assert.deepEqual(inventory.complete[0].generatedStart, { line: 1, column: 0 });
  assert.deepEqual(inventory.complete[0].generatedEnd, { line: 5, column: 2 });
  assert.deepEqual(inventory.complete[1].generatedStart, { line: 15, column: 0 });
  assert.deepEqual(inventory.complete[1].generatedEnd, { line: 19, column: 2 });

  const view = copyView(inventory.complete[1]);
  assert.equal(view.status, 'complete');
  assert.deepEqual(view.start, { line: 15, column: 0 });
  assert.deepEqual(view.end, { line: 19, column: 2 });
  assert.deepEqual(view.originalStart, { line: 0, column: 0 });
  assert.equal(view.anchors, 62);
});

test('one claim issuance collects every complete east copy and records which copy holds the scene', async () => {
  const ws = await fixture();
  const log = new ObservationLog(ws, resource);
  const run = log.collect(fullReadings(ws));
  const desk = new HandoffDesk(ws, log);

  const evaluated = desk.evaluateClaim({ region: 'east' }, run.id);
  assert.equal(evaluated.mode, 'copies');
  assert.equal(evaluated.allowed, true);
  assert.deepEqual(evaluated.issues, []);
  assert.deepEqual(evaluated.claim, {
    region: 'east', source: 'survey/east.js',
    start: { line: 0, column: 0 }, end: { line: 4, column: 2 }, units: 163,
  });
  assert.deepEqual(evaluated.assignments, [{
    region: 'east',
    owner: 'terrain',
    source: 'survey/east.js',
    units: 326,
    evidence: ['r1-e1'],
  }]);

  const output = desk.issueClaim('east', run.id);
  assert.ok(output.receipt);
  const receipt = output.receipt;
  assert.equal(receipt.kind, 'copies');
  assert.equal(receipt.claim.region, 'east');
  assert.equal(receipt.run, 'r1');
  assert.equal(receipt.copies.length, 2);
  assert.equal(receipt.partialCopies.length, 0);
  assert.equal(receipt.excerpts.length, 2);
  assert.deepEqual(receipt.copies.map(copy => copy.ordinal), [1, 2]);
  // The real fixture east stack is one unit into the second (reprinted) copy.
  assert.deepEqual(receipt.copies[0].witnessIds, []);
  assert.deepEqual(receipt.copies[1].witnessIds, ['r1-e1']);
  assert.deepEqual(receipt.witnesses.map(item => item.id), ['r1-e1']);
  assert.equal(checkReceipt(ws, receipt).valid, true);

  // Identical claim reuses the frozen ticket and the notebook lists it as a claim.
  const again = desk.issueClaim('east', run.id);
  assert.equal(again.receipt.id, receipt.id);
  assert.equal(desk.inventory().length, 1);
  assert.deepEqual(desk.inventory()[0], {
    id: receipt.id,
    run: 'r1',
    mode: 'copies',
    region: 'east',
    copies: 2,
    partial: 0,
    owners: ['terrain'],
    excerpts: 2,
  });
});

test('claim issuance is blocked without a captured scene for the region', async () => {
  const ws = await fixture();
  const log = new ObservationLog(ws, resource);
  const westRun = log.collect(readings(ws, [event(ws, 'west-copy', 'west-check')]));
  const desk = new HandoffDesk(ws, log);

  const withWrongRegion = desk.issueClaim('east', westRun.id);
  assert.equal(withWrongRegion.receipt, null);
  assert.ok(withWrongRegion.decision.issues.some(issue =>
    issue.reason === 'missing-witness' && issue.region === 'east'));
  assert.equal(desk.inventory().length, 0);

  const withoutRun = desk.issueClaim('east', null);
  assert.equal(withoutRun.receipt, null);
  assert.ok(withoutRun.decision.issues.some(issue => issue.reason === 'missing-witness'));
});

test('synthetic inventory marks the prefix-only occurrence partial and excludes gap glue', () => {
  const ws = syntheticWorkspace();
  const inventory = claimInventory(ws, 'core');
  assert.equal(inventory.complete.length, 2);
  assert.equal(inventory.partial.length, 1);
  assert.equal(inventory.copies.length, 3);
  const [first, second, partial] = inventory.copies;

  assert.equal(first.status, 'complete');
  assert.equal(second.status, 'complete');
  assert.equal(partial.status, 'partial');
  assert.equal(partial.verbatim, true);
  assert.equal(partial.originalFrom, 0);
  assert.equal(partial.originalUntil, 31);
  assert.equal(partial.units, 31);
  assert.equal(partial.text, 'function claim() {\n  return 42;');

  const fullText = 'function claim() {\n  return 42;\n}';
  for (const copy of inventory.complete) {
    assert.equal(copy.text, fullText);
    assert.ok(!copy.text.includes('unrelated gap'));
  }

  const pieces = new Map(ws.manifest.pieces.map(piece => [piece.id, piece]));
  assert.equal(first.from, pieces.get('first-full').from);
  assert.equal(first.until, pieces.get('first-full').until);
  assert.equal(second.from, pieces.get('second-full').from);
  assert.equal(second.until, pieces.get('second-full').until);
  assert.equal(partial.from, pieces.get('partial-head').from);

  // The unrelated generated text between independent copies stays outside every copy span.
  const gap = ws.trace.grid.text.slice(pieces.get('gap-one').from, pieces.get('gap-one').until);
  assert.match(gap, /unrelated gap A/);
  assert.ok(first.until <= pieces.get('gap-one').from);
  assert.ok(pieces.get('gap-one').until <= second.from);
  assert.ok(second.until <= pieces.get('gap-two').from);
  assert.ok(pieces.get('gap-two').until <= partial.from);
});

test('a synthetic claim ticket carries both complete copies and the marked partial and verifies', async () => {
  const ws = syntheticWorkspace();
  const resource = syntheticResource(ws);
  const log = new ObservationLog(ws, resource);
  const run = log.collect(readings(ws, [event(ws, 'first-full', 'claim-check', resource)], resource));
  const desk = new HandoffDesk(ws, log);

  const output = desk.issueClaim('core', run.id);
  assert.ok(output.receipt, JSON.stringify(output.decision.issues));
  const receipt = output.receipt;
  assert.equal(receipt.kind, 'copies');
  assert.equal(receipt.copies.length, 2);
  assert.equal(receipt.partialCopies.length, 1);
  assert.equal(receipt.partialCopies[0].status, 'partial');
  assert.equal(receipt.partialCopies[0].ordinal, 3);
  assert.equal(receipt.assignments[0].units, 66);
  assert.deepEqual(receipt.assignments[0].evidence, ['r1-e1']);
  assert.equal(checkReceipt(ws, receipt).valid, true);
});

test('a range with only a partial occurrence cannot be issued even with scene evidence', async () => {
  const ws = syntheticWorkspace({ partialOnly: true });
  const inventory = claimInventory(ws, 'core');
  assert.equal(inventory.complete.length, 0);
  assert.equal(inventory.partial.length, 1);

  const resource = syntheticResource(ws);
  const log = new ObservationLog(ws, resource);
  const run = log.collect(readings(ws, [event(ws, 'partial-head', 'claim-check', resource)], resource));
  const desk = new HandoffDesk(ws, log);
  const output = desk.issueClaim('core', run.id);
  assert.equal(output.receipt, null);
  assert.ok(output.decision.issues.some(issue => issue.reason === 'no-complete-copy'));
  assert.equal(desk.inventory().length, 0);
});

test('offline reconciliation detects a removed complete copy even when the hash is recomputed', async () => {
  const ws = await fixture();
  const log = new ObservationLog(ws, resource);
  const run = log.collect(fullReadings(ws));
  const receipt = new HandoffDesk(ws, log).issueClaim('east', run.id).receipt;
  assert.equal(checkReceipt(ws, receipt).valid, true);

  // Tamper A: delete one complete copy and recompute the chained ticket id.
  const forged = forgeMissingCopy(receipt, 2);
  const result = checkReceipt(ws, forged);
  assert.equal(result.valid, false);
  const codes = result.issues.map(issue => issue.code);
  assert.ok(codes.includes('receipt-copy-missing'), JSON.stringify(result.issues));
  assert.ok(!codes.includes('receipt-digest'), 'recomputed hash should defeat only the digest gate');

  // Tamper B: a content edit without recomputing the id is caught by the digest gate.
  const naive = structuredClone(receipt);
  naive.copies[0].units += 1;
  const naiveResult = checkReceipt(ws, naive);
  assert.equal(naiveResult.valid, false);
  const naiveCodes = naiveResult.issues.map(issue => issue.code);
  assert.ok(naiveCodes.includes('receipt-digest'));
  assert.ok(naiveCodes.includes('receipt-copy-mismatch'));
});

test('removing a declared partial appearance is detected as receipt-partial-missing', async () => {
  const ws = syntheticWorkspace();
  const resource = syntheticResource(ws);
  const log = new ObservationLog(ws, resource);
  const run = log.collect(readings(ws, [event(ws, 'first-full', 'claim-check', resource)], resource));
  const receipt = new HandoffDesk(ws, log).issueClaim('core', run.id).receipt;

  const forged = structuredClone(receipt);
  forged.partialCopies.splice(0, 1);
  delete forged.id;
  forged.id = digest(JSON.stringify(forged));
  const result = checkReceipt(ws, forged);
  assert.equal(result.valid, false);
  assert.ok(result.issues.map(issue => issue.code).includes('receipt-partial-missing'));
});

test('CLI check-receipt accepts a claim ticket and rejects a hash-recomputed ticket missing a copy', async () => {
  const ws = await fixture();
  const publicationDir = await mkdtemp(path.join(os.tmpdir(), 'atlas-copies-pub-'));
  const receiptDir = await mkdtemp(path.join(os.tmpdir(), 'atlas-copies-receipts-'));
  try {
    await publish(ws, publicationDir);
    const log = new ObservationLog(ws, resource);
    const run = log.collect(fullReadings(ws));
    const receipt = new HandoffDesk(ws, log).issueClaim('east', run.id).receipt;
    const validFile = path.join(receiptDir, 'claim-valid.json');
    await writeFile(validFile, JSON.stringify(receipt, null, 2));

    const validCli = spawnSync(process.execPath, [
      path.join(sourceRoot, 'cli', 'main.mjs'),
      'check-receipt', '--receipt', validFile, '--out', publicationDir, '--json',
    ], { encoding: 'utf8' });
    assert.equal(validCli.status, 0, validCli.stderr);
    const validReport = JSON.parse(validCli.stdout);
    assert.equal(validReport.valid, true, JSON.stringify(validReport.issues));

    const forgedFile = path.join(receiptDir, 'claim-missing-copy.json');
    await writeFile(forgedFile, JSON.stringify(forgeMissingCopy(receipt, 2), null, 2));
    const badCli = spawnSync(process.execPath, [
      path.join(sourceRoot, 'cli', 'main.mjs'),
      'check-receipt', '--receipt', forgedFile, '--out', publicationDir, '--json',
    ], { encoding: 'utf8' });
    assert.notEqual(badCli.status, 0, badCli.stdout + badCli.stderr);
    const badReport = JSON.parse(badCli.stdout);
    assert.equal(badReport.valid, false);
    assert.ok(badReport.issues.some(issue => issue.code === 'receipt-copy-missing'),
      JSON.stringify(badReport.issues));
  } finally {
    await rm(publicationDir, { recursive: true, force: true });
    await rm(receiptDir, { recursive: true, force: true });
  }
});

test('loopback API serves the claim inventory and issues the all-copies ticket in one notebook', async () => {
  const ws = await fixture();
  const server = await serveWorkspace(ws);
  async function post(operation, input = {}, id) {
    return fetch(server.origin + '/api/' + operation, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(id ? { 'X-Atlas-Session': id } : {}) },
      body: JSON.stringify(input),
    });
  }
  try {
    const opened = await (await post('open')).json();
    const regionResponse = await post('region', { id: 'east' }, opened.session);
    assert.equal(regionResponse.status, 200);
    const region = await regionResponse.json();
    assert.equal(region.completeCount, 2);
    assert.equal(region.partialCount, 0);
    assert.deepEqual(region.occurrences.map(item => item.status), ['complete', 'complete']);
    assert.equal(region.claim.units, 163);

    const capture = await post('collect', fullReadings(ws, opened.resource), opened.session);
    assert.equal(capture.status, 200);
    const { id: run } = await capture.json();

    const issued = await post('issue', { build: opened.build, run, claim: { region: 'east' } }, opened.session);
    assert.equal(issued.status, 200);
    const { receipt } = await issued.json();
    assert.ok(receipt);
    assert.equal(receipt.kind, 'copies');
    assert.equal(receipt.copies.length, 2);
    assert.equal(checkReceipt(ws, receipt).valid, true);

    // A second notebook has no access to the first notebook's ticket.
    const other = await (await post('open')).json();
    const pickup = await post('pickup', { id: receipt.id }, other.session);
    assert.equal(pickup.status, 400);
  } finally {
    await server.close();
  }
});

test('WorkSession.region exposes copy views with status marks for the UI', async () => {
  const ws = await fixture();
  const session = new WorkSession(ws, resource);
  const region = session.region('east');
  assert.equal(region.region.id, 'east');
  assert.equal(region.completeCount, 2);
  assert.equal(region.partialCount, 0);
  assert.equal(region.occurrences[0].status, 'complete');
  assert.equal(region.occurrences[0].ordinal, 1);
  assert.equal(region.occurrences[1].witnessIds.length, 0);
  assert.equal(region.claim.region, 'east');
});
