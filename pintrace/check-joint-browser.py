"""Local headless Chrome DOM verification for pintrace/joint.html (no image recognition, no network)."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json, os, shutil, subprocess, sys

root = Path(__file__).resolve().parent
uart7 = Path(sys.argv[1])
chrome = sys.argv[2] if len(sys.argv)>2 else os.path.join(os.environ.get('PROGRAMFILES', ''), 'Google', 'Chrome', 'Application', 'chrome.exe')
if not Path(chrome).exists():
    raise SystemExit('Chrome binary not found: ' + chrome)

with TemporaryDirectory() as work:
    d = Path(work)
    for f in ('copper.js', 'pcb.js', 'chain.js', 'intent.js', 'engine.js', 'uart-model.js', 'joint.js', 'joint-ui.js'):
        shutil.copy(root / f, d / f)
    (d / 'evidence').mkdir()
    shutil.copy(root / 'evidence' / 'UART-loop.js', d / 'evidence' / 'UART-loop.js')

    # Embed real uart-7 local files for local 3-file import test
    real_contract = (uart7 / 'contract.json').read_text(encoding='utf8')
    real_planned_net = (uart7 / 'planned.net').read_text(encoding='utf8')
    real_planned_pcb = (uart7 / 'planned' / 'pcb' / 'PCB2.epcb2').read_text(encoding='utf8')
    real_swapped_net = (uart7 / 'swapped.net').read_text(encoding='utf8')
    real_swapped_pcb = (uart7 / 'swapped' / 'pcb' / 'PCB2.epcb2').read_text(encoding='utf8')

    smoke = f"""
    (() => {{
      const check = (ok, tag) => {{ if (!ok) throw Error('FAIL:' + tag); }};
      const byId = id => document.getElementById(id);
      const st = () => globalThis.__jointUiState();

      // 1. Default view loads 03 swapped (4/FAIL) with download enabled and native archive text
      check(st().mode === 'demo' && st().scenario === 'swapped', 'default-swapped');
      check(st().lastReport && st().lastReport.exitCode === 4, 'default-exit-4');
      check(!byId('downloadJson').disabled, 'download-enabled-default');
      check(byId('banner').classList.contains('fail'), 'banner-fail-class');
      check(byId('report').textContent.includes('J1-3') && byId('report').textContent.includes('J1-4'), 'swap-pins-shown');
      check(byId('cards').textContent.includes('历史留档 DRC 0 项'), 'native-archive-shown');

      // 2. Switch across all 5 demo scenarios
      const exp = [
        ['baseline', 0, 'pass'],
        ['planned', 0, 'pass'],
        ['swapped', 4, 'fail'],
        ['repaired', 0, 'pass'],
        ['drift', 4, 'fail']
      ];
      for (const [key, code, cls] of exp) {{
        document.querySelector('[data-scenario=' + key + ']').click();
        check(st().lastReport && st().lastReport.exitCode === code, 'demo-' + key);
        check(byId('banner').classList.contains(cls), 'banner-' + key);
      }}
      check(byId('report').textContent.includes('SCH_PCB_SCHEMATIC_ONLY_PIN') && byId('report').textContent.includes('TP1-1'), 'drift-issue');
      check(byId('cards').textContent.includes('未运行原生 DRC'), 'drift-no-native');

      // 3. Cut TX simulation on planned -> physical 5/FAIL
      document.querySelector('[data-scenario=planned]').click();
      byId('cutTxBtn').click();
      check(st().cutTx === true && st().lastReport.exitCode === 5, 'cut-tx-5');
      check(byId('report').textContent.includes('PHYSICAL_OPEN_CIRCUIT'), 'cut-tx-open');
      check(byId('cards').textContent.includes('未运行原生 DRC'), 'cut-no-native');

      // 4. Open local panel, edit 1 slot -> IMMEDIATELY clears old conclusion & blocks demo+local mixing!
      byId('toggleLocal').click();
      check(!byId('localPanel').hidden, 'local-panel-open');
      byId('textContract').value = {json.dumps(real_contract)};
      byId('textContract').dispatchEvent(new Event('input'));
      check(st().mode === 'local' && st().lastReport === null, 'clear-on-edit');
      check(byId('downloadJson').disabled, 'download-disabled-on-partial');
      check(byId('bannerTitle').textContent.includes('待补齐本地三件套'), 'anti-mix-banner');
      check(byId('localHint').textContent.includes('避免混用演示数据'), 'anti-mix-hint');

      // 5. Supply remaining 2 real uart-7 local files (planned) -> 0/PASS
      byId('textSchematic').value = {json.dumps(real_planned_net)};
      byId('textSchematic').dispatchEvent(new Event('input'));
      check(st().lastReport === null, 'still-waiting-for-pcb');
      byId('textPcb').value = {json.dumps(real_planned_pcb)};
      byId('textPcb').dispatchEvent(new Event('input'));
      check(st().lastReport && st().lastReport.exitCode === 0 && st().lastReport.verdict === 'PASS', 'local-uart7-planned-pass');
      check(!byId('downloadJson').disabled, 'download-enabled-local');
      check(byId('cards').textContent.includes('未运行原生 DRC'), 'local-no-native-drc');
      check(byId('report').textContent.includes('TP1-1=TX'), 'local-allowed-add');

      // 6. Real uart-7 swapped local files -> 4/FAIL even though logicalAligned=true
      byId('textSchematic').value = {json.dumps(real_swapped_net)};
      byId('textSchematic').dispatchEvent(new Event('input'));
      check(st().lastReport && st().lastReport.exitCode === 4 && !st().lastReport.summary.logicalAligned, 'local-drift-4');
      byId('textPcb').value = {json.dumps(real_swapped_pcb)};
      byId('textPcb').dispatchEvent(new Event('input'));
      check(st().lastReport && st().lastReport.exitCode === 4 && st().lastReport.summary.logicalAligned, 'local-sync-swap-4');

      // A pending or failed read must not reuse previous data or overwrite later edits.
      let pending;
      window.FileReader=class {{readAsText(){{pending=this;}}}};
      const file=byId('filePcb');
      Object.defineProperty(file,'files',{{value:[{{name:'next.epcb2'}}]}});
      const pick=()=>file.dispatchEvent(new Event('change'));
      pick();
      pending.onerror();
      byId('textSchematic').dispatchEvent(new Event('input'));
      check(!st().lastReport && !byId('textPcb').value,'stale-pcb-after-error');
      pick();
      byId('textPcb').value={json.dumps(real_swapped_pcb)};
      byId('textPcb').dispatchEvent(new Event('input'));
      pending.result='obsolete';
      pending.onload();
      check(st().lastReport?.summary.logicalAligned,'edit-beats-late-reader');

      // 7. XSS / safe text rendering check & invalid input immediately clears conclusion
      const xssPayload = '(<img src=x onerror=alert(1)>';
      byId('textContract').value = xssPayload;
      byId('textContract').dispatchEvent(new Event('input'));
      check(st().lastReport === null && byId('downloadJson').disabled, 'invalid-clears');
      check(document.querySelectorAll('img').length === 0, 'no-xss-img');

      pick();
      byId('clearLocal').click();
      pending.result='obsolete'; pending.onload();
      check(st().mode === 'demo' && st().lastReport && st().lastReport.exitCode === 4, 'back-to-demo');

      // 9. Responsive overflow check at 375px mobile & 1100px desktop
      for (const w of [375, 1100]) {{
        document.documentElement.style.width = w + 'px';
        document.body.style.width = w + 'px';
        const m = document.querySelector('main');
        check(m.scrollWidth <= m.clientWidth + 2, 'overflow-' + w + ':' + m.scrollWidth + '>' + m.clientWidth);
      }}

      const marker = document.createElement('div');
      marker.id = 'SMOKE_RESULT';
      marker.textContent = 'JOINT_DOM_SMOKE_PASS';
      document.body.append(marker);
    }})();
    """
    (d / 'smoke.js').write_text(smoke, encoding='utf8')
    html = (root / 'joint.html').read_text(encoding='utf8')
    (d / 'smoke.html').write_text(html.replace('</body>', '<script src="smoke.js"></script></body>'), encoding='utf8')

    cmd = [
        chrome,
        '--headless=new',
        '--disable-gpu',
        '--disable-background-networking',
        '--disable-extensions',
        '--user-data-dir=' + str(d / 'profile'),
        '--dump-dom',
        (d / 'smoke.html').as_uri()
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding='utf8', timeout=30)
    if res.returncode or 'JOINT_DOM_SMOKE_PASS' not in res.stdout:
        print('STDOUT tail:', res.stdout[-1500:])
        print('STDERR:', res.stderr[-1500:])
        sys.exit(1)
    print('HEADLESS_CHROME_DOM_OK: JOINT_DOM_SMOKE_PASS (desktop 1100px + mobile 375px + uart-7 local 3-file + anti-mix + XSS)')
