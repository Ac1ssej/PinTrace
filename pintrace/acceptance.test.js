'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parse, compare, exitCode } = require('./engine');
const { freezeContract, verifyContract } = require('./chain');
const { compileIntent } = require('./intent');
const { callTool } = require('./mcp');

const ex = name => path.join(__dirname, 'examples', name + '.net');
const base = fs.readFileSync(ex('base'), 'utf8');
const p = parse(base, 'base');
const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, 'cli.js'), ...args], { encoding: 'utf8' });

test('CLI, MCP and shared comparison never pass a copper requirement on a netlist', () => {
  const intent = '保护 J1，要求物理铜连通';
  const cli = run('diff', ex('base'), ex('base'), '--intent', intent);
  assert.equal(cli.status, 3);
  assert.equal(JSON.parse(cli.stdout).verification.indeterminate[0].code, 'NO_BOARD_GEOMETRY');
  const mcp = callTool('pintrace_diff', { beforePath: ex('base'), afterPath: ex('base'), intent });
  assert.equal(mcp.exitCode, 3);
  assert.equal(mcp.report.verification.verdict, 'INDETERMINATE');
  assert.equal(exitCode(compare(base, base, { intent })), 3);
});

test('contract preserves explicit rename, remove, power peers and target scope', () => {
  const renamed = fs.readFileSync(ex('renamed'), 'utf8');
  assert.equal(exitCode(compare(base, renamed, { intent: '保护 J1，允许将 TX 改名为 UART_TX' })), 0);
  assert.equal(exitCode(compare(base, base.replace('U1-2', 'TP1-1'), {intent:'保护 J1，允许移除 U1-2'})), 4);
  assert.equal(exitCode(compare(base, base.replace(/U1-2\n/, ''), {intent:'保护 J1，允许移除 U1-2'})), 0);
  assert.equal(exitCode(compare(base, base.replace('U1-4', 'U2-4'), {intent:'保护 J1'})), 4);
  assert.throws(() => compare(base, base, {intent:'保护 J1', protect:'U1'}));
  assert.throws(() => freezeContract(p, {targets:'J1', allow:'U1-2=RX'}));
  assert.throws(() => freezeContract(p, {targets:'J1-3', allow:'TP1-1=RX'}));
  assert.throws(() => compileIntent('保护 J1，要求物理铜连通但允许短路'));
});

test('reject empty, edited or malformed contracts and invalid hop counts', () => {
  const c = freezeContract(p, {targets:'J1'});
  assert.throws(() => verifyContract({...c, pins:[]}, p));
  assert.throws(() => verifyContract({...c, targets:['J5']}, p));
  assert.equal(run('trace', ex('base'), '--target', 'J1', '--hops', '-2').status, 2);
  assert.equal(run('freeze', ex('base'), '--target', 'J1', '--hops', 'NaN').status, 2);
});

test('contract compares actual series path even if the far endpoint is unchanged', () => {
  const old = '(\nTX\nJ1-1\nR1-1\n)\n(\nMID\nR1-2\nFB1-1\n)\n(\nOUT\nFB1-2\nU1-1\n)';
  const next = old.replaceAll('FB1-', 'FB2-');
  const report = compare(old, next, {intent:'保护 J1'});
  assert.equal(exitCode(report), 4);
  assert.equal(report.verification.violations[0].code, 'SIGNAL_CHAIN_RETARGETED');
});
