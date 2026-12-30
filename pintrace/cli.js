'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parse, compare, exitCode, inspectFile } = require('./engine');
const { traceTargets, freezeContract, verifyContract, verificationExitCode } = require('./chain');
const { compileIntent, contractOptions } = require('./intent');

function parseFlags(args, allowed) {
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const k = args[i];
    if (!allowed.has(k) || Object.hasOwn(opts,k.slice(2))) throw Error('参数无效 ' + k);
    if (allowed.get(k) === 'bool') {
      opts[k.slice(2)] = true;
    } else {
      const v = args[++i];
      if (!v || !v.trim() || v.startsWith('--')) throw Error('参数缺失或重复 ' + k);
      opts[k.slice(2)] = v;
    }
  }
  return opts;
}


try {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === '--help' || argv[0] === '-h') {
    console.log([
      'PinTrace CLI v2.0 · 嘉立创 EDA 多层实铜与信号链路复核工具',
      '',
      '用法:',
      '  node pintrace/cli.js <旧版> <新版> [--protect J1,U1-2 [--allow TP1-1=TX] | --intent "..."]',
      '  node pintrace/cli.js inspect <板文件.epcb2|网表.net>',
      '  node pintrace/cli.js trace <板文件|网表> --target USB1,J1 [--hops 3]',
      '  node pintrace/cli.js freeze <基准板|网表> (--target USB1 [--allow TP1-1=TX] | --intent "...") [--require-copper] [--out contract.json]',
      '  node pintrace/cli.js verify <契约.json> <候选板|网表>',
      '  node pintrace/cli.js joint <历史契约.json> <当前原理图.net> <当前板.epcb2>',
      '  node pintrace/cli.js intent "<中文或英文改板保护规则>"',
      '  node pintrace/cli.js mcp [--config]'
    ].join('\n'));
    process.exitCode = argv.length ? 0 : 2;
  } else if (argv[0] === 'mcp') {
    const mcp = require('./mcp');
    if (argv.includes('--config')) {
      console.log(JSON.stringify({ mcpServers: { pintrace: { command: 'node', args: [path.resolve(__dirname, 'mcp.js')] } } }, null, 2));
    } else {
      mcp.startStdio();
    }
  } else if (argv[0] === 'joint') {
    if(argv.length!==4) throw Error('用法: node pintrace/cli.js joint <历史契约.json> <当前原理图.net> <当前板.epcb2>');
    const [contract,schematic,pcb]=argv.slice(1).map(file=>fs.readFileSync(file,'utf8'));
    const report=require('./joint').review(JSON.parse(contract),schematic,pcb);
    console.log(JSON.stringify(report,null,2));
    process.exitCode=report.exitCode;
  } else if (argv[0] === 'inspect') {
    const file = argv[1];
    if (!file || argv.length!==2) throw Error('用法: node cli.js inspect <板文件.epcb2|网表.net>');
    const parsed = parse(fs.readFileSync(file, 'utf8'), path.basename(file));
    const out = inspectFile(parsed, file);
    console.log(JSON.stringify(out, null, 2));
    process.exitCode = out.exitCode;
  } else if (argv[0] === 'trace') {
    const file = argv[1];
    if (!file) throw Error('用法: node cli.js trace <板文件|网表> --target USB1 [--hops 3]');
    const opts = parseFlags(argv.slice(2), new Map([['--target', 'val'], ['--hops', 'val']]));
    const parsed = parse(fs.readFileSync(file, 'utf8'), path.basename(file));
    const maxHops = opts.hops ? Number(opts.hops) : 3;
    const out = traceTargets(parsed, opts.target, { maxHops });
    console.log(JSON.stringify(out, null, 2));
    process.exitCode = 0;
  } else if (argv[0] === 'freeze') {
    const file = argv[1];
    if (!file) throw Error('用法: node cli.js freeze <基准板|网表> --target USB1 [--allow ...] [--intent "..."] [--require-copper] [--out contract.json]');
    const opts = parseFlags(argv.slice(2), new Map([
      ['--target', 'val'], ['--protect', 'val'], ['--allow', 'val'], ['--intent', 'val'],
      ['--hops', 'val'], ['--out', 'val'], ['--require-copper', 'bool']
    ]));
    const parsed = parse(fs.readFileSync(file, 'utf8'), path.basename(file));
    if (opts.target && opts.protect) throw Error('请只使用 --target 或 --protect');
    const contract = freezeContract(parsed, contractOptions({
      targets: opts.target || opts.protect, allow: opts.allow, intent: opts.intent,
      maxHops: opts.hops ? Number(opts.hops) : 3, requireCopper: Boolean(opts['require-copper'])
    }));
    const json = JSON.stringify(contract, null, 2);
    if (opts.out) fs.writeFileSync(opts.out, json, { encoding: 'utf8', flag: 'wx' });
    console.log(json);
    process.exitCode = 0;
  } else if (argv[0] === 'verify') {
    const [, contractFile, candidateFile] = argv;
    if (argv.length!==3 || !contractFile || !candidateFile) throw Error('用法: node cli.js verify <契约.json> <候选板|网表>');
    const contract = JSON.parse(fs.readFileSync(contractFile, 'utf8'));
    const parsed = parse(fs.readFileSync(candidateFile, 'utf8'), path.basename(candidateFile));
    const report = verifyContract(contract, parsed);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = verificationExitCode(report);
  } else if (argv[0] === 'intent') {
    const text = argv.slice(1).join(' ');
    const spec = compileIntent(text);
    console.log(JSON.stringify(spec, null, 2));
    process.exitCode = 0;
  } else {
    // Backward-compatible diff mode: node cli.js [diff] <old> <new> [--protect ...] [--allow ...] [--intent ...]
    const start = argv[0] === 'diff' ? 1 : 0;
    const before = argv[start], after = argv[start + 1];
    const rest = argv.slice(start + 2);
    if (!after || rest.length % 2) throw Error('用法: node cli.js 旧版 新版 [--protect J1,U1-2] [--allow TP1-1=TX]');
    const options = {};
    for (let i = 0; i < rest.length; i += 2) {
      if (!['--protect', '--allow', '--intent'].includes(rest[i]) || !rest[i + 1].trim() || options[rest[i].slice(2)])
        throw Error('参数无效或重复 ' + rest[i]);
      options[rest[i].slice(2)] = rest[i + 1];
    }
    const report = compare(fs.readFileSync(before, 'utf8'), fs.readFileSync(after, 'utf8'), options);
    if (rest.length && !report.guard) throw Error('保护目标不能为空');
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = exitCode(report);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
