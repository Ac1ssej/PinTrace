'use strict';
// Cross-verify CLI (verify + joint) and MCP stdio (pintrace_verify_contract + pintrace_joint_review)
// on all 4 stages plus cross-stage drift pairs from a saved second-live.js directory.
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const path = require('node:path');
const { verificationExitCode } = require('./chain');
const { BOARD_REL, replay } = require('./second-live');

function runMcp(requests) {
  const options = { encoding: 'utf8', windowsHide: true, timeout: 25000 };
  const rpc = spawnSync(process.execPath, [path.join(__dirname, 'mcp.js')], {
    ...options,
    input: requests.map(r => JSON.stringify({ jsonrpc: '2.0', ...r })).join('\n') + '\n'
  });
  assert.equal(rpc.status, 0, rpc.error?.message || rpc.stderr);
  return rpc.stdout.trim().split('\n').map(line => JSON.parse(line));
}

function compareVerify(root, record) {
  const contractPath = path.resolve(root, 'contract.json');
  const cases = record.stages.map(s => ({
    stage: s,
    args: { contractPath, candidatePath: path.resolve(root, s.key, BOARD_REL) }
  }));
  const requests = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', clientInfo: { name: 'second-check', version: '1' }, capabilities: {} } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    ...cases.map((c, i) => ({
      id: i + 3,
      method: 'tools/call',
      params: { name: 'pintrace_verify_contract', arguments: c.args }
    }))
  ];
  const responses = runMcp(requests);
  assert.deepEqual(responses.map(r => r.id), [1, 2, 3, 4, 5, 6]);
  const toolNames = responses[1].result.tools.map(t => t.name);
  assert.ok(toolNames.includes('pintrace_verify_contract'));
  assert.ok(toolNames.includes('pintrace_joint_review'));

  const options = { encoding: 'utf8', windowsHide: true, timeout: 20000 };
  return cases.map(({ stage, args }, i) => {
    const cli = spawnSync(
      process.execPath,
      [path.join(__dirname, 'cli.js'), 'verify', args.contractPath, args.candidatePath],
      options
    );
    assert.equal(cli.status, stage.verifyExit, cli.error?.message || cli.stderr);
    const cliJson = JSON.parse(cli.stdout);
    const mcpResult = responses[i + 2].result;
    assert.equal(mcpResult.isError, false);
    const mcpJson = JSON.parse(mcpResult.content[0].text);
    assert.deepEqual(mcpJson, cliJson, 'verify CLI 与 MCP 返回不一致: ' + stage.key);
    assert.equal(mcpJson.contractFingerprint, record.contractFingerprint);
    assert.equal(mcpJson.verdict, stage.verifyVerdict);
    assert.equal(verificationExitCode(mcpJson), cli.status);
    return { mode: 'verify', key: stage.key, cliExit: cli.status, mcpVerdict: mcpJson.verdict, identical: true };
  });
}

function compareJoint(root, record) {
  const contractPath = path.resolve(root, 'contract.json');
  const pairs = [
    ...record.stages.map(s => [s.key, s.key, s.jointExit]),
    ['planned', 'baseline', 4],
    ['fault', 'planned', 4]
  ];
  const requests = pairs.map(([sch, pcb], i) => ({
    id: i + 1,
    method: 'tools/call',
    params: {
      name: 'pintrace_joint_review',
      arguments: {
        contractPath,
        schematicPath: path.resolve(root, sch + '.net'),
        boardPath: path.resolve(root, pcb, BOARD_REL)
      }
    }
  }));
  const responses = runMcp(requests);
  assert.equal(responses.length, requests.length);

  const options = { encoding: 'utf8', windowsHide: true, timeout: 20000 };
  return pairs.map(([sch, pcb, expectExit], i) => {
    const args = requests[i].params.arguments;
    const cli = spawnSync(
      process.execPath,
      [path.join(__dirname, 'cli.js'), 'joint', args.contractPath, args.schematicPath, args.boardPath],
      options
    );
    assert.equal(cli.status, expectExit, cli.error?.message || cli.stderr);
    const cliJson = JSON.parse(cli.stdout);
    const mcpResult = responses[i].result;
    assert.equal(mcpResult.isError, false);
    const mcpJson = JSON.parse(mcpResult.content[0].text);
    assert.deepEqual(mcpJson, cliJson, 'joint CLI 与 MCP 返回不一致: ' + sch + '/' + pcb);
    assert.equal(mcpJson.contractFingerprint, record.contractFingerprint);
    assert.equal(mcpJson.exitCode, expectExit);
    assert.equal(mcpJson.summary.logicalAligned, sch === pcb);
    if (sch === 'fault' && pcb === 'fault') {
      assert.equal(mcpJson.issues.length, 4);
      for (const side of ['schematic', 'pcb']) {
        const sideIssues = mcpJson.issues.filter(item => item.side === side);
        assert.deepEqual(sideIssues.map(item => item.code), ['SIGNAL_CHAIN_RETARGETED', 'SIGNAL_CHAIN_RETARGETED']);
        assert.deepEqual(sideIssues.map(item => item.pin).sort(), ['P1-1', 'P1-2']);
      }
    } else if (sch !== pcb) {
      assert.ok(mcpJson.issues.some(item => item.side === 'comparison'));
    }
    return {
      mode: 'joint',
      key: sch + '/' + pcb,
      logicalAligned: mcpJson.summary.logicalAligned,
      cliExit: cli.status,
      mcpVerdict: mcpJson.verdict,
      identical: true
    };
  });
}

function check(root) {
  const record = replay(root);
  return [...compareVerify(root, record), ...compareJoint(root, record)];
}

module.exports = { check, compareVerify, compareJoint };

if (require.main === module) {
  try {
    console.log(JSON.stringify(check(process.argv[2]), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
