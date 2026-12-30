'use strict';
// Zero-dependency MCP (Model Context Protocol) JSON-RPC 2.0 stdio server for PinTrace.
// Supports both newline-delimited JSON-RPC (MCP stdio spec) and Content-Length framing.
const fs = require('node:fs');
const path = require('node:path');
const { parse, compare, exitCode, inspectFile } = require('./engine');
const { traceTargets, freezeContract, verifyContract } = require('./chain');
const { compileIntent, contractOptions } = require('./intent');
const runProject = require('./project');

const SERVER_INFO = { name: 'pintrace', version: '2.0.0' };
const PROTOCOL_VERSION = '2024-11-05';

const TOOLS = [
  {
    name: 'pintrace_inspect',
    description: 'Inspect a single EasyEDA Pro .epcb2 board or Protel2 .net netlist. Returns layers, CRDT stats, physical multi-layer copper connectivity (CONNECTED/OPEN/INDETERMINATE), pad-copper conflicts, and foreign-net copper shorts.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to .epcb2 or Protel2 .net file' },
        maxItems: { type: 'integer', description: 'Max opens/shorts/conflicts to return (default 50)' }
      },
      required: ['path']
    }
  },
  {
    name: 'pintrace_diff',
    description: 'Compare baseline and revised .epcb2 / Protel2 .net files with optional interface protection, allowed additions, or deterministic Chinese/English ECO intent text. For two boards, report.copperReview separates new copper alerts from candidate.inspectExitCode. NO_NEW_ALERTS cannot override existing contacts, contract failures or the tool exitCode.',
    inputSchema: {
      type: 'object',
      properties: {
        beforePath: { type: 'string', description: 'Baseline .epcb2 or .net path' },
        afterPath: { type: 'string', description: 'Revised .epcb2 or .net path' },
        protect: { type: 'string', description: 'Comma-separated components or pins to lock (e.g. "USB1,U1-3")' },
        allow: { type: 'string', description: 'Comma-separated allowed new pin=net pairs (e.g. "TP1-1=TX")' },
        intent: { type: 'string', description: 'Optional Chinese/English ECO intent rule text' }
      },
      required: ['beforePath', 'afterPath']
    }
  },
  {
    name: 'pintrace_trace_chains',
    description: 'Trace multi-hop pin-to-pin signal chains from target connectors, ICs, pins, or nets across 2-pin series passives (resistors, ferrite beads, fuses, inductors, coupling capacitors).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to .epcb2 or Protel2 .net file' },
        targets: { type: 'string', description: 'Comma-separated components, pins, or nets (e.g. "USB1,J1")' },
        maxHops: { type: 'integer', description: 'Max series passive hops (default 3)' }
      },
      required: ['path', 'targets']
    }
  },
  {
    name: 'pintrace_freeze_contract',
    description: 'Auto-extract a fingerprinted PinTrace interface & multi-hop signal-chain contract (pintrace.contract/v1) from a baseline board or netlist. Use before an AI or manual revision to catch connector swaps even when two revised logical mappings agree.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Baseline .epcb2 or .net path' },
        targets: { type: 'string', description: 'Comma-separated components, pins, or nets to lock' },
        allow: { type: 'string', description: 'Optional allowed new pin=net additions' },
        intent: { type: 'string', description: 'Optional deterministic Chinese/English ECO intent text' },
        maxHops: { type: 'integer', description: 'Max series hops (default 3)' },
        requireCopper: { type: 'boolean', description: 'Enforce physical copper connectivity on protected nets' },
        outPath: { type: 'string', description: 'Optional new JSON path to write contract (fails if file exists)' }
      },
      required: ['path']
    }
  },
  {
    name: 'pintrace_verify_contract',
    description: 'Verify a candidate .epcb2 board or Protel2 .net against a frozen PinTrace contract. Detects Silent Double-Faults, mutual pin swaps, broken/retargeted multi-hop signal chains, pad-copper conflicts, foreign shorts, and physical opens.',
    inputSchema: {
      type: 'object',
      properties: {
        contractPath: { type: 'string', description: 'Path to frozen contract JSON file' },
        contract: { type: 'object', description: 'Inline pintrace.contract/v1 object (alternative to contractPath)' },
        candidatePath: { type: 'string', description: 'Candidate .epcb2 or .net path to verify' }
      },
      required: ['candidatePath']
    }
  },
  {
    name: 'pintrace_compile_intent',
    description: 'Deterministically compile Chinese or English ECO intent rules into a structured, human-reviewable contract specification without calling any LLM. Fails closed on unrecognized clauses.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Chinese or English ECO rule text (e.g. "保护 USB1，允许新增 TP1-1=TX，要求物理铜连通")' },
        strict: { type: 'boolean', description: 'Fail closed on unrecognized clauses (default true)' }
      },
      required: ['text']
    }
  },
  {
    name: 'pintrace_joint_review',
    description: 'Review a current Protel2 schematic and EasyEDA Pro PCB against each other and a previously frozen contract. Read exitCode and issues even when the two design files agree.',
    inputSchema: {
      type:'object',
      properties:{
        contractPath:{type:'string',description:'Historical PinTrace contract JSON file'},
        schematicPath:{type:'string',description:'Current schematic Protel2 .net export'},
        boardPath:{type:'string',description:'Current .epcb2 board'}
      },
      additionalProperties:false,
      required:['contractPath','schematicPath','boardPath']
    }
  },
  {
    name: 'pintrace_cross_check_project',
    description: 'Open a disposable EasyEDA Pro .eprj3 project copy in a dedicated headless lceda-pro CLI session, export schematic Protel2 netlist, cross-check against .epcb2, and close the headless session.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string', description: 'Path to disposable .eprj3 project file' },
        sheetPath: { type: 'string', description: 'Path to .esch2 schematic page inside the project' },
        boardPath: { type: 'string', description: 'Path to .epcb2 board file inside the project' },
        netOutPath: { type: 'string', description: 'New .net snapshot path (must not already exist)' },
        protect: { type: 'string', description: 'Optional targets to protect during cross-check' }
      },
      required: ['projectPath', 'sheetPath', 'boardPath', 'netOutPath']
    }
  }
];

function readText(filePath, label) {
  if (!filePath || typeof filePath !== 'string') throw Error('缺少文件路径 ' + label);
  return fs.readFileSync(filePath, 'utf8');
}

function callTool(name, args = {}) {
  if(name==='pintrace_joint_review'){
    return require('./joint').review(JSON.parse(readText(args.contractPath,'contractPath')),
      readText(args.schematicPath,'schematicPath'),readText(args.boardPath,'boardPath'));
  }
  if (name === 'pintrace_inspect') {
    const raw = readText(args.path, 'path');
    const parsed = parse(raw, path.basename(args.path));
    const lim = Number.isInteger(args.maxItems) ? Math.max(1, args.maxItems) : 50;
    return inspectFile(parsed, args.path, lim);
  }

  if (name === 'pintrace_diff') {
    const before = readText(args.beforePath, 'beforePath');
    const after = readText(args.afterPath, 'afterPath');
    const report = compare(before, after, { protect: args.protect, allow: args.allow, intent: args.intent });
    return { exitCode: exitCode(report), intentSpec: report.intentSpec || null, report };
  }

  if (name === 'pintrace_trace_chains') {
    const raw = readText(args.path, 'path');
    const parsed = parse(raw, path.basename(args.path));
    return traceTargets(parsed, args.targets, { maxHops: args.maxHops });
  }

  if (name === 'pintrace_freeze_contract') {
    const raw = readText(args.path, 'path');
    const parsed = parse(raw, path.basename(args.path));
    const contract = freezeContract(parsed, contractOptions({
      targets: args.targets, allow: args.allow, maxHops: args.maxHops,
      requireCopper: args.requireCopper, intent: args.intent
    }));
    if (args.outPath) {
      fs.writeFileSync(args.outPath, JSON.stringify(contract, null, 2), { encoding: 'utf8', flag: 'wx' });
    }
    return contract;
  }

  if (name === 'pintrace_verify_contract') {
    if (Boolean(args.contract) === Boolean(args.contractPath)) throw Error('请只指定一份契约');
    const contract = args.contract || JSON.parse(readText(args.contractPath, 'contractPath'));
    const raw = readText(args.candidatePath, 'candidatePath');
    const parsed = parse(raw, path.basename(args.candidatePath));
    return verifyContract(contract, parsed);
  }

  if (name === 'pintrace_compile_intent') {
    return compileIntent(args.text, { strict: args.strict !== false });
  }

  if (name === 'pintrace_cross_check_project') {
    const binary = process.env.PINTRACE_EDA_BINARY;
    if (!binary || !path.isAbsolute(binary) || args.binary !== undefined)
      throw Error('请在 MCP 宿主设置 PINTRACE_EDA_BINARY 指向嘉立创客户端绝对路径，工具参数不能指定程序');
    const result = runProject(
      binary, args.projectPath, args.sheetPath, args.boardPath, args.netOutPath, args.protect || ''
    );
    return { exitCode: exitCode(result), result };
  }

  throw Object.assign(new Error('Unknown tool: ' + name), { code: -32601 });
}

function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const { id, method, params } = msg;
  if (id === undefined) return null;

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO
        }
      };
    }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const data = callTool(toolName, toolArgs);
        return {
          jsonrpc: '2.0', id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
            isError: false
          }
        };
      } catch (err) {
        return {
          jsonrpc: '2.0', id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ error: err.message }) }],
            isError: true
          }
        };
      }
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } };
  } catch (err) {
    return { jsonrpc: '2.0', id, error: { code: err.code || -32603, message: err.message } };
  }
}

function startStdio(input = process.stdin, output = process.stdout) {
  let buf = Buffer.alloc(0);
  let useContentLength = false;

  const send = obj => {
    if (!obj) return;
    const payload = JSON.stringify(obj);
    if (useContentLength) {
      const len = Buffer.byteLength(payload, 'utf8');
      output.write(`Content-Length: ${len}\r\n\r\n${payload}`);
    } else {
      output.write(payload + '\n');
    }
  };

  function processBuffer() {
    while (buf.length > 0) {
      const strStart = buf.slice(0, 32).toString('utf8');
      if (/^Content-Length:/i.test(strStart)) {
        useContentLength = true;
        const headerEnd = buf.indexOf('\r\n\r\n');
        if (headerEnd < 0) return;
        const header = buf.slice(0, headerEnd).toString('utf8');
        const m = /Content-Length:\s*(\d+)/i.exec(header);
        if (!m) { buf = buf.slice(headerEnd + 4); continue; }
        const len = parseInt(m[1], 10);
        if (buf.length < headerEnd + 4 + len) return;
        const body = buf.slice(headerEnd + 4, headerEnd + 4 + len).toString('utf8');
        buf = buf.slice(headerEnd + 4 + len);
        try { send(handleMessage(JSON.parse(body))); }
        catch (e) { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: e.message } }); }
      } else {
        const nl = buf.indexOf(10);
        if (nl < 0) return;
        const line = buf.slice(0, nl).toString('utf8').trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        try { send(handleMessage(JSON.parse(line))); }
        catch (e) { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: e.message } }); }
      }
    }
  }

  input.on('data', chunk => {
    buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')]);
    processBuffer();
  });
}

function printConfig() {
  const scriptPath = path.resolve(__dirname, 'mcp.js');
  const cfg = {
    mcpServers: {
      pintrace: {
        command: 'node',
        args: [scriptPath]
      }
    }
  };
  console.log(JSON.stringify(cfg, null, 2));
}

if (require.main === module) {
  if (process.argv.includes('--config')) printConfig();
  else startStdio();
}

module.exports = { TOOLS, callTool, handleMessage, startStdio };
