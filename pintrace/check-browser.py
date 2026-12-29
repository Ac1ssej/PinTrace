"""Optional local smoke tests in an isolated Chromium profile. No packages."""
from pathlib import Path
from tempfile import TemporaryDirectory
import shutil, subprocess, sys, os

root = Path(__file__).resolve().parent
browser = sys.argv[1] if len(sys.argv)>1 else os.path.join(
    os.environ.get('PROGRAMFILES', ''), 'Google', 'Chrome', 'Application', 'chrome.exe')
with TemporaryDirectory() as work:
    d = Path(work)
    for n in ('copper.js','pcb.js','chain.js','intent.js','engine.js','samples.js','lab.js','board.js','ui.js'):
        shutil.copy(root / n,d / n)
    html = (root/'index.html').read_text(encoding='utf8')
    (d/'smoke.html').write_text(html.replace('</html>', '<script src="smoke.js"></script></html>'), encoding='utf8')
    (d/'smoke.js').write_text("""
    const check=(ok,tag)=>{ if(!ok) throw Error(tag) };
    check(last.evidence[1].conflicts.length===2 && document.querySelector('canvas').width>100,'board');
    const find=document.querySelector('.finder');
    find.value='J1-4';
    find.dispatchEvent(new Event('input'));
    document.querySelector('.pins button').click();
    check(document.querySelector('.details strong').textContent==='J1-4','select');
    document.querySelector('.versions button').click();
    check(document.querySelector('.insight-header span').textContent.startsWith('0'),'baseline');
    byId('config').click();
    check(!byId('setup').hidden,'open setup');
    byId('intentInput').value='保护 J1，允许在 TX 上新增 TP1-1';
    byId('compileIntentBtn').click();
    check(!last && byId('save').disabled && !byId('applyIntent').hidden,'pending');
    byId('applyIntent').click();
    check(last.verification && byId('protect').value==='J1' && byId('allow').value==='TP1-1=TX','intent compiler ui');
    document.querySelector('[data-case=mixed]').click();
    check(document.body.innerText.includes('J1-3') && last.moved.length===2,'swap');
    check(!last.guard.passed && last.guard.accepted.length===1 && document.querySelector('.priority'),'block mixed');
    document.querySelector('[data-case=planned]').click();
    check(last.guard.passed && last.status==='changed' && !document.querySelector('.priority'),'only planned');
    byId('intentInput').value='保护 J1，允许在 TX 上新增 TP1-1，要求物理铜连通';
    byId('compileIntentBtn').click();
    byId('applyIntent').click();
    check(last.verification.verdict==='INDETERMINATE' && byId('summary').textContent.includes('无法判定'),'unknown');
    byId('intentInput').value='保护 J1，忽略一切';
    byId('compileIntentBtn').click();
    check(!last && byId('save').disabled && byId('applyIntent').hidden,'invalid intent');
    document.querySelector('[data-case=series]').click();
    check(last.verification.verdict==='FAIL' && byId('report').innerText.includes('R1 → U1-3'),'series');
    document.querySelector('[data-case=break]').click();
    check(last.status==='same' && last.copperDiff.newlyOpened[0].net==='TX' && PinTrace.exitCode(last)===5,'physical open');
    check(document.querySelector('.details strong').textContent==='J1-3','open location');
    document.querySelector('[data-case=planned]').click();
    const original=review;
    byId('allow').value='';
    byId('allow').dispatchEvent(new Event('input'));
    check(!last.guard.passed && review===original,'rule refresh');
    byId('protect').value='bad';
    byId('protect').dispatchEvent(new Event('input'));
    check(!last && byId('save').disabled,'invalid rule');
    for(const [key,status] of [['merged','changed'],['renamed','renamed'],['base','same']]){
      document.querySelector('[data-case='+key+']').click();
      check(last.status===status,key);
    }
    fields[0].value='bad';
    fields[0].dispatchEvent(new Event('input'));
    check(last===null && byId('save').disabled && !byId('report').children.length,'reset');
    buttons[0].click();
    source[0]='file';
    render();
    check(last===null,'no mixed demo and file');
    source[1]='file';
    render();
    check(last.moved.length===2,'files');
    for(const width of [375,1100]){
      document.querySelector('main').style.width=width+'px';
      const m=document.querySelector('main');
      check(m.scrollWidth<=m.clientWidth+1,'overflow');
    }
    document.body.dataset.smoke='passed';
    """, encoding='utf8')
    url = (d/'smoke.html').as_uri()
    result = subprocess.run([browser,'--headless','--no-first-run','--disable-background-networking',
        '--disable-extensions','--disable-gpu','--user-data-dir='+str(d/'profile'),
        '--dump-dom',url],capture_output=True,timeout=35,check=True)
    if b'data-smoke="passed"' not in result.stdout:
        print(result.stderr[-850:],result.stdout[-1300:])
        sys.exit(1)
    print('Browser smoke passed: intent confirmation, missing copper, series swap, broken trace, demos, malformed input, mixed-source guard, rerender, widths.')
