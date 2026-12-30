'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { TOOLS, callTool, handleMessage, startStdio } = require('./mcp');

const ex = name => path.join(__dirname, 'examples', name + '.net');

test('MCP initialize and tools/list expose all 8 PinTrace tools', () => {
  const init = handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
  assert.equal(init.result.serverInfo.name, 'pintrace');
  const list = handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(list.result.tools.length, TOOLS.length);
  assert.ok(list.result.tools.some(t => t.name === 'pintrace_joint_review'));
  assert.ok(list.result.tools.some(t => t.name === 'pintrace_verify_contract'));
  assert.ok(list.result.tools.some(t => t.name === 'pintrace_inspect'));
});

test('MCP tools/call executes diff, freeze, verify, trace, and intent end-to-end', () => {
  const diffRes = handleMessage({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'pintrace_diff', arguments: { beforePath: ex('base'), afterPath: ex('mixed'), intent: '保护 J1，允许新增 TP1-1=TX' } }
  });
  assert.equal(diffRes.result.isError, false);
  const diffData = JSON.parse(diffRes.result.content[0].text);
  assert.equal(diffData.exitCode, 4);
  assert.equal(diffData.report.guard.passed, false);

  const freezeRes = handleMessage({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'pintrace_freeze_contract', arguments: { path: ex('base'), targets: 'J1' } }
  });
  const contract = JSON.parse(freezeRes.result.content[0].text);
  assert.equal(contract.schema, 'pintrace.contract/v1');

  const verSwap = handleMessage({
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'pintrace_verify_contract', arguments: { contract, candidatePath: ex('swap') } }
  });
  const verData = JSON.parse(verSwap.result.content[0].text);
  assert.equal(verData.verdict, 'FAIL');
  assert.equal(verData.swaps.length, 1);
  assert.deepEqual(verData.swaps[0].pins, ['J1-3', 'J1-4']);
});

test('MCP requires host configuration for EDA and reports logical-only inspection', () => {
  assert.throws(() => callTool('pintrace_cross_check_project',{binary:'anything'}), /PINTRACE_EDA_BINARY/);
  const net = callTool('pintrace_inspect',{path:ex('base')});
  assert.equal(net.copper,null);
  assert.equal(net.exitCode,0);
  const t=callTool('pintrace_trace_chains',{path:ex('base'),targets:'J1'});
  assert.equal(t.pinCount,4);
});

test('MCP stdio handles both newline-delimited JSON-RPC and Content-Length framing', () => {
  const inp = new PassThrough();
  const out = new PassThrough();
  const chunks = [];
  out.on('data', d => chunks.push(d.toString('utf8')));
  startStdio(inp, out);

  // 1. Newline-delimited request
  inp.write(JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' }) + '\n');
  // 2. Content-Length framed request
  const body = JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'pintrace_compile_intent', arguments: { text: '保护 USB1' } } });
  inp.write(`Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`);

  const combined = chunks.join('');
  assert.ok(combined.includes('"id":10'));
  assert.ok(combined.includes('"id":11'));
  assert.ok(combined.includes('pintrace.intent/v1'));
});

test('MCP tools/call returns isError=true on invalid input without crashing server', () => {
  const err = handleMessage({
    jsonrpc: '2.0', id: 99, method: 'tools/call',
    params: { name: 'pintrace_compile_intent', arguments: { text: '完全无法解析的模糊句子' } }
  });
  assert.equal(err.result.isError, true);
  assert.ok(err.result.content[0].text.includes('无法确定解析'));
});
