'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('./engine');
const { traceTargets, freezeContract, verifyContract } = require('./chain');
const { compileIntent } = require('./intent');

const net = (...blocks) => blocks.map(([n, ...pins]) => '(\n' + n + '\n' + pins.join('\n') + '\n)').join('\n');

// Realistic board with USB connector -> 22R series resistors (R1, R2) -> ferrite bead (FB1) -> MCU (U1)
const usbBoard = net(
  ['USB_DM_EXT', 'USB1-5', 'R1-1'],
  ['USB_DP_EXT', 'USB1-6', 'R2-1'],
  ['MCU_USB_DM', 'R1-2', 'FB1-1'],
  ['MCU_USB_DP', 'R2-2', 'U1-19'],
  ['MCU_USB_DM_F', 'FB1-2', 'U1-18'],
  ['UART_TX', 'J1-3', 'U1-20'],
  ['UART_RX', 'J1-4', 'U1-21'],
  ['+5V', 'USB1-1', 'LDO1-1', 'C1-1'],
  ['GND', 'USB1-4', 'LDO1-2', 'C1-2', 'U1-1', 'J1-1']
);

test('traces multi-hop signal chains across 2-pin resistors and ferrite beads without flooding power rails', () => {
  const p = parse(usbBoard, 'usb');
  const tr = traceTargets(p, 'USB1');
  const dm = tr.chains.find(c => c.from === 'USB1-5');
  const dp = tr.chains.find(c => c.from === 'USB1-6');
  const gnd = tr.chains.find(c => c.from === 'USB1-4');
  assert.deepEqual(dm.endpoints, [{ pin: 'U1-18', net: 'MCU_USB_DM_F', via: ['R1', 'FB1'], steps:[
    {entry:'R1-1',exit:'R1-2',from:'USB_DM_EXT',to:'MCU_USB_DM'},
    {entry:'FB1-1',exit:'FB1-2',from:'MCU_USB_DM',to:'MCU_USB_DM_F'}
  ] }]);
  assert.deepEqual(dp.endpoints, [{ pin: 'U1-19', net: 'MCU_USB_DP', via: ['R2'], steps:[
    {entry:'R2-1',exit:'R2-2',from:'USB_DP_EXT',to:'MCU_USB_DP'}
  ] }]);
  assert.equal(gnd.isPower, true);
  assert.deepEqual(gnd.endpoints, [{ pin: '@RAIL:GND', net: 'GND', via: [] }]);
});

test('frozen contract catches Silent Double-Fault (USB_DM/DP swapped on connector even if board is self-consistent)', () => {
  const base = parse(usbBoard, 'base');
  const contract = freezeContract(base, { targets: 'USB1,J1' });
  assert.equal(contract.schema, 'pintrace.contract/v1');
  assert.ok(contract.fingerprint && contract.fingerprint.length === 8);

  // Clean board passes
  assert.equal(verifyContract(contract, base).verdict, 'PASS');

  // Silent double-fault: USB1-5 and USB1-6 swapped consistently in both Sch & PCB
  const swapped = usbBoard
    .replace('USB1-5', '__TMP__')
    .replace('USB1-6', 'USB1-5')
    .replace('__TMP__', 'USB1-6');
  const res = verifyContract(contract, parse(swapped, 'swapped'));
  assert.equal(res.verdict, 'FAIL');
  assert.equal(res.swaps.length, 1);
  assert.deepEqual(res.swaps[0].pins, ['USB1-5', 'USB1-6']);
  assert.ok(res.violations.some(v => v.code === 'PIN_NET_CHANGED'));
  assert.ok(res.violations.some(v => v.code === 'SIGNAL_CHAIN_RETARGETED'));
});

test('frozen contract catches downstream swap across series resistors even when connector net names stay identical', () => {
  const base = parse(usbBoard, 'base');
  const contract = freezeContract(base, { targets: 'USB1' });
  // USB1-5 still has USB_DM_EXT -> R1-1, USB1-6 still has USB_DP_EXT -> R2-1,
  // but downstream U1-18 and U1-19 are swapped!
  const downstreamSwap = usbBoard
    .replace('U1-18', '__U__')
    .replace('U1-19', 'U1-18')
    .replace('__U__', 'U1-19');
  const res = verifyContract(contract, parse(downstreamSwap, 'downstream'));
  assert.equal(res.verdict, 'FAIL');
  assert.ok(res.violations.some(v => v.code === 'SIGNAL_CHAIN_RETARGETED' && v.pin === 'USB1-5'));
  assert.ok(res.violations.some(v => v.code === 'SIGNAL_CHAIN_RETARGETED' && v.pin === 'USB1-6'));
});

test('net names along an unchanged series path remain enforced separately from its topology',()=>{
  const contract=freezeContract(parse(usbBoard,'base'),{targets:'USB1-5'});
  for(const [name,at] of [['MCU_USB_DM','R1-2'],['MCU_USB_DM_F','FB1-2']]){
    const changed=usbBoard.replace('\n'+name+'\n','\nNEW_NET\n');
    const r=verifyContract(contract,parse(changed,'after'));
    assert.equal(r.verdict,'FAIL');
    assert.deepEqual(r.violations.map(v=>[v.code,v.pin,v.at,v.expected,v.actual]),
      [['SIGNAL_CHAIN_NET_CHANGED','USB1-5',at,name,'NEW_NET']]);
  }
  const input=verifyContract(contract,parse(usbBoard.replace('USB_DM_EXT','NEW_IN'),'after'));
  assert.deepEqual(input.violations.map(v=>v.code),['PIN_NET_CHANGED']);
});

test('allowed ECO additions and net renames pass while unapproved peer changes fail', () => {
  const base = parse(usbBoard, 'base');
  const contract = freezeContract(base, {
    targets: 'J1',
    allow: {
      addPins: [{ pin: 'TP1-1', net: 'UART_TX' }],
      renameNets: [{ from: 'UART_TX', to: 'DBG_TX' }]
    }
  });
  const okRev = usbBoard.replace('UART_TX\nJ1-3', 'DBG_TX\nJ1-3\nTP1-1');
  const okRes = verifyContract(contract, parse(okRev, 'okRev'));
  assert.equal(okRes.verdict, 'PASS');
  assert.ok(okRes.accepted.some(a => a.code === 'ALLOWED_ADD' && a.pin === 'TP1-1'));
  assert.ok(okRes.accepted.some(a => a.code === 'ALLOWED_RENAME' && a.to === 'DBG_TX'));

  const badRev = okRev.replace('UART_RX\nJ1-4', 'UART_RX\nJ1-4\nTP2-1');
  const badRes = verifyContract(contract, parse(badRev, 'badRev'));
  assert.equal(badRes.verdict, 'FAIL');
  assert.ok(badRes.violations.some(v => v.code === 'PEER_SET_CHANGED' && v.unexpected.includes('TP2-1')));
});

test('deterministic Chinese & English intent compiler compiles rules and fails closed on ambiguity', () => {
  const zh = compileIntent('保护 USB1 和 J1，允许在 UART_TX 上新增 TP1-1，允许将 UART_TX 改名为 DBG_TX，要求物理铜连通');
  assert.deepEqual(zh.targets, ['USB1', 'J1']);
  assert.deepEqual(zh.allow.addPins, [{ pin: 'TP1-1', net: 'UART_TX' }]);
  assert.deepEqual(zh.allow.renameNets, [{ from: 'UART_TX', to: 'DBG_TX' }]);
  assert.equal(zh.checks.requireCopper, true);
  assert.equal(zh.requiresConfirmation, true);

  const en = compileIntent('protect J1, USB1; allow add TP1-1=TX; allow rename TX->UART_TX; require copper');
  assert.deepEqual(en.targets, ['J1', 'USB1']);
  assert.deepEqual(en.allow.addPins, [{ pin: 'TP1-1', net: 'TX' }]);
  assert.deepEqual(en.allow.renameNets, [{ from: 'TX', to: 'UART_TX' }]);
  assert.equal(en.checks.requireCopper, true);

  // Strict fail-closed on vague/unparseable clause
  assert.throws(() => compileIntent('保护 J1，随便帮我优化一下布局'), /无法确定解析/);
});
