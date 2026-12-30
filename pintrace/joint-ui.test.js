'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JointUI = require('./joint-ui');

function loadUartRecord() {
  const code = fs.readFileSync(path.join(__dirname, 'evidence', 'UART-loop.js'), 'utf8');
  const sb = { globalThis: {} };
  vm.runInNewContext(code + '\n;globalThis.__rec = uartRecord;', sb);
  return sb.globalThis.__rec;
}

test('UART demo scenarios produce expected joint verdicts and native archive metadata', () => {
  const record = loadUartRecord();
  const expected = [
    ['baseline', 0, 'PASS', true],
    ['planned', 0, 'PASS', true],
    ['swapped', 4, 'FAIL', true],
    ['repaired', 0, 'PASS', true],
    ['drift', 4, 'FAIL', false]
  ];
  for (const [key, code, verdict, hasNative] of expected) {
    const built = JointUI.buildDemoScenario(record, key, false);
    assert.equal(built.report.exitCode, code, key);
    assert.equal(built.report.verdict, verdict, key);
    assert.equal(built.contract.fingerprint, record.contractFingerprint);
    assert.equal(Boolean(built.nativeArchive), hasNative, key + ' nativeArchive');
  }
  const drift = JointUI.buildDemoScenario(record, 'drift', false);
  assert.equal(drift.report.summary.logicalAligned, false);
  assert.ok(drift.report.issues.some(i => i.side === 'comparison' && i.code === 'SCH_PCB_SCHEMATIC_ONLY_PIN' && i.pin === 'TP1-1'));

  const cut = JointUI.buildDemoScenario(record, 'planned', true);
  assert.equal(cut.report.exitCode, 5);
  assert.equal(cut.report.verdict, 'FAIL');
  assert.equal(cut.nativeArchive, null);
  assert.ok(cut.report.issues.some(i => i.code === 'PHYSICAL_OPEN_CIRCUIT' && i.net === 'TX'));
});

test('Anti-mixing guard blocks partial local uploads while allowing all-local review', () => {
  const partial = JointUI.checkLocalReadiness(
    { contract: 'local', schematic: 'demo', pcb: 'demo' },
    { contract: '{}', schematic: '(\nTX\nJ1-3\n)', pcb: '{}' }
  );
  assert.equal(partial.mode, 'local');
  assert.equal(partial.ready, false);
  assert.equal(partial.mixed, true);
  assert.deepEqual(partial.missing, ['schematic', 'pcb']);

  const emptyLocal = JointUI.checkLocalReadiness(
    { contract: 'local', schematic: 'local', pcb: 'local' },
    { contract: '{}', schematic: '   ', pcb: '{}' }
  );
  assert.equal(emptyLocal.ready, false);
  assert.deepEqual(emptyLocal.missing, ['schematic']);

  const ready = JointUI.checkLocalReadiness(
    { contract: 'local', schematic: 'local', pcb: 'local' },
    { contract: '{}', schematic: '(\nTX\nJ1-3\n)', pcb: '{}' }
  );
  assert.equal(ready.ready, true);
  assert.equal(ready.mixed, false);
});

test('runLocalReview validates JSON contract and forwards to JointReview without refreezing', () => {
  const record = loadUartRecord();
  const built = JointUI.buildDemoScenario(record, 'planned', false);
  const res = JointUI.runLocalReview(built.contractText, built.schematicText, built.pcbText);
  assert.equal(res.exitCode, 0);
  assert.equal(res.contractFingerprint, record.contractFingerprint);

  assert.throws(() => JointUI.runLocalReview('{bad json', built.schematicText, built.pcbText), /JSON/);
  assert.throws(() => JointUI.runLocalReview(built.contractText, built.pcbText, built.pcbText), /Protel2/);
});

test('joint.html and joint-ui.js enforce strict CSP and avoid unsafe innerHTML', () => {
  const html = fs.readFileSync(path.join(__dirname, 'joint.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, 'joint-ui.js'), 'utf8');
  assert.match(html, /Content-Security-Policy/i);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /connect-src 'none'/);
  assert.equal(js.includes('innerHTML'), false, 'must not use innerHTML');
  assert.equal(js.includes('outerHTML'), false, 'must not use outerHTML');
  assert.equal(js.includes('insertAdjacentHTML'), false, 'must not use insertAdjacentHTML');
});
