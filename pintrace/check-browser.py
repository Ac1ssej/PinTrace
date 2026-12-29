"""Optional local smoke tests in an isolated Chromium profile. No packages."""
from pathlib import Path
from tempfile import TemporaryDirectory
import shutil, subprocess, sys, os, hashlib, base64, argparse

root = Path(__file__).resolve().parent
parser=argparse.ArgumentParser()
parser.add_argument('browser', nargs='?', default=os.path.join(
    os.environ.get('PROGRAMFILES', ''), 'Google', 'Chrome', 'Application', 'chrome.exe'))
parser.add_argument('--live',type=Path,help='Standalone HTML made from four live snapshots')
args=parser.parse_args()
browser=args.browser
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
    document.querySelector('[data-case=width]').click();
    check(last.status==='same'&&PinTrace.exitCode(last)===4&&byId('report').innerText.includes('实测 6 mil'),'width');
    document.querySelector('.focus-trace').click();
    document.querySelector('[data-case=bridge]').click();
    check(last.status==='same' && PinTrace.exitCode(last)===5 && last.copperDiff.newShorts[0].floating,'bridge');
    document.querySelector('.versions button').click();
    document.querySelector('.focus-bridge').click();
    check(byId('report').innerText.includes('桥接记录行'),'bridge evidence');
    document.querySelector('[data-case=renamegap]').click();
    check(last.status==='renamed' && PinTrace.exitCode(last)===5 && last.verification.verdict==='FAIL','rename gap');
    check(last.copperDiff.newlyOpened[0].net==='DBG_TX','rename evidence');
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
    for (const f of __REVIEW_CASES__){
      for (const [key,code] of [['after',4],['control',0]]){
        fields[0].value=f.before;
        fields[1].value=f[key];
        fields[1].dispatchEvent(new Event('input'));
        byId('intentInput').value=f.intent;
        byId('compileIntentBtn').click();
        byId('applyIntent').click();
        check(last && PinTrace.exitCode(last)===code,f.name+key);
        if(code){
          check(last.verification.violations.some(v=>v.code===f.reason),f.name+' code');
          check(document.body.innerText.includes(f.detail),f.name+' evidence');
        }
      }
    }
    document.body.dataset.smoke='passed';
    """.replace('__REVIEW_CASES__',(root/'examples/review.json').read_text(encoding='utf8')), encoding='utf8')
    url = (d/'smoke.html').as_uri()
    result = subprocess.run([browser,'--headless','--no-first-run','--disable-background-networking',
        '--disable-extensions','--disable-gpu','--user-data-dir='+str(d/'profile'),
        '--dump-dom',url],capture_output=True,timeout=35,check=True)
    if b'data-smoke="passed"' not in result.stdout:
        print(result.stderr[-850:],result.stdout[-1300:])
        sys.exit(1)
    print('Browser smoke passed: intent confirmation, missing copper, series swap, broken trace, demos, malformed input, mixed-source guard, rerender, widths.')
    if args.live:
        script="""
        const clicked=[...document.querySelectorAll('#steps button')];
        if(clicked.length!==4)throw Error('steps');
        for(const [i,expected] of ['PASS','FAIL','FAIL','PASS'].entries()){
          clicked[i].click();
          if(last.verification.verdict!==expected||last.status!=='same'||last.nativeStage.drc.failedItems!==0)throw Error('stage '+i);
          if(i===1&&!(last.nativeStage.drc.totalCount===0&&last.verification.violations[0].code==='TRACE_TOO_NARROW'))throw Error('width');
          if(i===2&&!(last.nativeStage.ratlines>0&&last.copperDiff.newlyOpened[0].net==='SWCLK'))throw Error('open');
          document.querySelector('.focus-trace').click();
        }
        fields[1].dispatchEvent(new Event('input'));
        if(!byId('loop').hidden||last.nativeStage)throw Error('stale native data');
        buttons[0].click();
        if(last.moved.length!==2)throw Error('USB');
        document.body.dataset.liveSmoke='passed';
        """
        digest=base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
        live=args.live.read_text(encoding='utf8').replace("script-src ","script-src 'sha256-"+digest+"' ",1)
        target=d/'live.html'
        target.write_bytes((live+'<script>'+script+'</script>').encode())
        result=subprocess.run([browser,'--headless','--no-first-run','--disable-background-networking',
            '--disable-extensions','--disable-gpu','--user-data-dir='+str(d/'profile2'),
            '--dump-dom',target.as_uri()],capture_output=True,timeout=60,check=True)
        if b'data-live-smoke="passed"' not in result.stdout:
            print(result.stderr[-500:],result.stdout[-650:])
            sys.exit(1)
        print('Live replay passed: four measured stages, trace focus, stale evidence removal, USB switch.')
