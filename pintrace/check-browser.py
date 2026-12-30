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
    document.querySelector('[data-case=revision]').click();
    for(const [index,open,short] of [[0,0,0],[1,1,0],[2,0,1],[3,0,1],[0,0,0]]){
      document.querySelectorAll('.review-demo button')[index].click();
      const c=last.copperReview;
      check(c.existingShorts===(index===3?0:1)&&c.newlyOpened===open&&c.newShorts===short,'revision delta');
      check(last.verification.verdict==='FAIL'&&PinTrace.exitCode(last)===5,'strict review');
      check(document.querySelector('.review-grid').innerText.includes('新版整板 · 有物理告警'),'board status');
      if(index===3)check(byId('report').innerText.includes('桥接记录行 77/78/79')&&c.candidate.shorts===1,'expanded bridge');
      else check(document.querySelector('#report details').innerText.includes('既有接触'),'existing contacts');
      check(titles[0].innerText.includes('既有铜桥')&&titles[1].innerText.includes(['等价分段','切断 TX','新增铜桥','延伸旧铜桥'][index]),'revision titles');
      check(document.querySelector('#loop summary').textContent.includes('原始快照'),'live title intact');
    }
    document.querySelector('[data-case=renamegap]').click();
    check(!document.querySelector('.review-demo'),'clear revision');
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
    byId('protect').value='';
    for(const base of ['(\\nTX\\nJ1-3\\nU1-5\\n)\\n(\\nRX\\nJ1-4\\nU1-6\\n)',
      widthDemo(false).split('\\n').filter(s=>!s.includes('"type":"LINE"')).join('\\n')]){
      fields[0].value=base;
      fields[1].value=bridgeDemo();
      render();
      check(last&&PinTrace.exitCode(last)===5&&byId('banner').classList.contains('blocked'),'candidate physical fault');
      check(byId('report').innerText.includes('缺少可比基准')&&byId('report').innerText.includes('桥接记录行'),'candidate detail');
      check(last.copperReview.newShorts===null,'unknown historical origin');
      document.querySelector('.focus-bridge').click();
    }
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
    fields[0].value=widthDemo(false);
    fields[1].value=fields[0].value+'\\n'+JSON.stringify({type:'FILL',id:'grid'})+'||'+
      JSON.stringify({netName:'',fillStyle:'GRID',layerId:1,path:[[0,0,'L',1,1,2,0]]})+'|';
    fields[1].dispatchEvent(new Event('input'));
    byId('intentInput').value='保护 J1，要求物理铜连通';
    byId('compileIntentBtn').click();
    byId('applyIntent').click();
    check(PinTrace.exitCode(last)===3&&byId('summary').textContent.includes('无法判定')&&
      document.body.innerText.includes('填充图案或轮廓未建模'),'unsupported grid');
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


    script="""
    const el=id=>document.getElementById(id);
    const steps=[...document.querySelectorAll('nav button')];
    if(steps.length!==4||!el('reason').textContent.includes('J1-3'))throw Error('initial');
    for(const [i,code] of [0,0,4,0].entries()){
      steps[i].click();
      if(!el('result').textContent.endsWith('/ '+code)||el('drc').textContent!=='0 项'||
        el('rats').textContent!=='0 条'||el('logical').textContent!=='一致'||
        document.querySelectorAll('svg line').length!==uartRecord.stages[i].routes.length)throw Error('stage '+i);
      el('cut').click();
      if(el('drc').textContent!=='未运行'||el('rats').textContent!=='未测量'||
        !el('result').textContent.endsWith('/ 5')||!el('connected').textContent.startsWith('1 / 2')||
        el('proof').textContent.includes('boardSHA256'))throw Error('cut '+i);
      el('cut').click();
      if(!el('result').textContent.endsWith('/ '+code))throw Error('restore '+i);
      el('cut').click();
    }
    if(document.documentElement.scrollWidth>window.innerWidth+1)throw Error('overflow');
    document.body.dataset.uartSmoke='passed';
    """
    target=d/'uart.html'
    for width in [375,1100]:
        if width==375:
            (d/'evidence').mkdir()
            for filename in ['uart.js','uart-model.js','evidence/UART-loop.js']:
                shutil.copy(root/filename,d/filename)
            (d/'uart-check.js').write_text(script,encoding='utf8')
            target.write_text((root/'uart.html').read_text(encoding='utf8').replace('</body>',
                '<script src="uart-check.js"></script></body>'),encoding='utf8')
        else:
            target=d/'uart-single.html'
            subprocess.run(['node',str(root/'make-uart.js'),str(target)],check=True)
            digest=base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
            standalone=target.read_text(encoding='utf8').replace("script-src ","script-src 'sha256-"+digest+"' ",1)
            target.write_bytes(standalone.replace('</body>','<script>'+script+'</script></body>').encode())
        result=subprocess.run([browser,'--headless','--no-first-run','--disable-background-networking',
            '--disable-extensions','--disable-gpu','--user-data-dir='+str(d/('uart-profile-'+str(width))),
            '--window-size='+str(width)+',900','--dump-dom',target.as_uri()],capture_output=True,timeout=45,check=True)
        if b'data-uart-smoke="passed"' not in result.stdout:
            print(result.stderr[-500:],result.stdout[-650:])
            sys.exit(1)
    print('UART passed: four stages, cut, restore, invalidation and offline bundle.')
