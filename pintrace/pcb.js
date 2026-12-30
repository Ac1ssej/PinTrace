'use strict';
// Multi-layer EasyEDA Pro (.epcb2) CRDT parser & pad/copper extractor.
// Works in both Node.js and browser environments.
const _copper = typeof module !== 'undefined' ? require('./copper') : (typeof CopperEngine !== 'undefined' ? CopperEngine : null);

function isCopperLayer(layerId) {
  return layerId === 1 || layerId === 2 || (Number.isInteger(layerId) && layerId >= 15 && layerId <= 46);
}

// Both the pad centre and polygon vertices use the footprint's drawing coordinates.
function placeFootprintPoint(c, fp, px, py) {
  const rad = c.angle * Math.PI / 180;
  const dx = px - fp.originX;
  const dy = (py - fp.originY) * (c.layerId === 2 ? -1 : 1);
  return [
    Number((c.x + dx * Math.cos(rad) - dy * Math.sin(rad)).toFixed(5)),
    Number((c.y + dx * Math.sin(rad) + dy * Math.cos(rad)).toFixed(5))
  ];
}

function buildPadShape(shape, c, fp) {
  const dp = shape.defaultPad;
  if (!dp || typeof dp !== 'object') return null;
  const padType = dp.padType || 'RECT';
  const isThroughHole = shape.layerId === 12;
  const holeDiameter = shape.hole && Number.isFinite(shape.hole.width) ? shape.hole.width : 0;
  const localPadAngle = Number.isFinite(shape.padAngle) ? shape.padAngle : 0;
  const worldAngle = c.layerId === 2 ? (c.angle - localPadAngle) : (c.angle + localPadAngle);
  const wRad = worldAngle * Math.PI / 180;

  if (padType === 'POLYGON' && Array.isArray(dp.path) && _copper) {
    const decoded = _copper.decodeSubpath(dp.path, 1);
    if (decoded && decoded.pts.length >= 3) {
      const pts = decoded.pts.map(([px, py]) => placeFootprintPoint(c, fp, px, py));
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of pts) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      const boundR = Math.max(Math.hypot(x1 - x0, y1 - y0) / 2, 1);
      return {
        padType: 'POLYGON',
        isThroughHole,
        holeDiameter,
        angle: worldAngle,
        cos: Math.cos(wRad),
        sin: Math.sin(wRad),
        hx: (x1 - x0) / 2,
        hy: (y1 - y0) / 2,
        boundR,
        poly: { pts, bbox: [x0, y0, x1, y1] }
      };
    }
  }

  const width = Number.isFinite(dp.width) ? dp.width : 0;
  const height = Number.isFinite(dp.height) ? dp.height : width;
  if (width <= 0 || height <= 0) return null;
  const hx = width / 2, hy = height / 2;
  return {
    padType,
    isThroughHole,
    holeDiameter,
    width,
    height,
    hx,
    hy,
    radius: Number.isFinite(dp.radius) ? dp.radius : 0,
    angle: worldAngle,
    cos: Math.cos(wRad),
    sin: Math.sin(wRad),
    boundR: Math.hypot(hx, hy)
  };
}

function locatePads(pads, components, attrs, devices, library, tracks, outline, extras) {
  const { vias = [], fills = [], pours = [], pouredIslands = [], pouredSpokes = [], copperLayers = [1, 2], layerNames = {}, nets = new Map() } = extras || {};
  const points = [], byPin = new Map(), endpoints = new Map();
  const key = (x, y, layer) => [Math.floor(x), Math.floor(y), layer].join('/');

  // Legacy outer-layer endpoint index (preserved for exact centre-point metrics & UI compatibility)
  for (const t of tracks) {
    if (![1, 2].includes(t.layer)) continue;
    for (const [x, y] of [[t.x, t.y], [t.ex, t.ey]]) {
      const k = key(x, y, t.layer);
      if (!endpoints.has(k)) endpoints.set(k, []);
      endpoints.get(k).push({ x, y, net: t.net, line: t.line });
    }
  }

  for (const pad of pads) {
    const c = components.get(pad.id), a = attrs.get(pad.id);
    if (!a || ![1, 2].includes(c.layerId) || ![c.x, c.y, c.angle].every(Number.isFinite)) continue;
    const fp = library.get(a.Footprint || devices.get(a.Device));
    const shape = fp?.pads.get(pad.localId);
    if (!shape || String(shape.num) !== pad.number || ![shape.centerX, shape.centerY].every(Number.isFinite)) continue;

    const [x, y] = placeFootprintPoint(c, fp, shape.centerX, shape.centerY);
    const layer = c.layerId, near = [];

    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const end of endpoints.get(key(x + i, y + j, layer)) || []) {
        if (Math.hypot(end.x - x, end.y - y) <= 0.02 && end.net) near.push(end);
      }
    }

    const padShape = buildPadShape(shape, c, fp);
    const isThroughHole = Boolean(padShape?.isThroughHole);
    const nonPlated=shape.layerId===12 && shape.plated===false;
    // A mechanical hole is not a copper barrel. Do not union independent lands.
    const padLayers = nonPlated ? [] : isThroughHole ? copperLayers : [layer];
    if(nonPlated){
      near.length=0;
      const dp=shape.defaultPad,h=shape.hole;
      const bare=dp?.padType==='ELLIPSE' && h?.holeType==='ROUND' &&
        dp.width===h.width && dp.height===h.height && !shape.padOffsetX && !shape.padOffsetY;
      if(pad.net || !bare) extras.unsupported.push({reason:'non_plated_pad',type:'PAD',
        net:pad.net,pin:pad.pin,line:shape.definitionLine,padNetLine:pad.line,layer:shape.layerId});
    }
    const point = {
      pin: pad.pin, ref: a.Designator, x, y, layer, layers: padLayers, ...(nonPlated?{plated:false}:{}),
      isThroughHole, shape: padShape, line: pad.line, net: pad.net, near
    };
    points.push(point);
    if (!byPin.has(pad.pin)) byPin.set(pad.pin, []);
    byPin.get(pad.pin).push(point);
  }

  // Run full multi-layer physical copper analysis when CopperEngine is available
  let copper = null;
  if (_copper) {
    copper = _copper.analyzeCopper({
      points, tracks, vias, fills, pours, pouredIslands, pouredSpokes,
      copperLayers, nets, padRecords: pads.length, incompleteTracks: extras.incompleteTracks, unsupported: extras.unsupported
    });
  }

  // Merge centre conflicts + physical pad-body conflicts (deduplicated by pad point)
  const conflictMap = new Map();
  for (const p of points) {
    if (p.near.some(end => end.net && end.net !== p.net)) conflictMap.set(p, p);
  }
  if (copper) {
    for (const c of copper.conflicts) {
      const existing = byPin.get(c.pin)?.find(pt => pt.line === c.line);
      if (existing && !conflictMap.has(existing)) conflictMap.set(existing, existing);
    }
  }
  const conflicts = [...conflictMap.values()];

  return {
    points, byPin, tracks, vias, fills, pours, pouredIslands, pouredSpokes,
    outline, copperLayers, layerNames, conflicts, copper, incompleteTracks: extras.incompleteTracks
  };
}

// POLY is a stroke, not a filled or implicitly closed contour.
function strokePoints(path) {
  if (!Array.isArray(path)) return null;
  if (path[0] === 'CIRCLE' && path.length === 4) {
    const [,cx,cy,r]=path;
    if (![cx,cy,r].every(Number.isFinite) || r<=0) return null;
    // Bound chord sagitta below 0.01 mil. Reject unbounded expansions.
    const count=Math.max(24,Math.ceil(Math.PI/Math.acos(1-Math.min(1,0.01/r))));
    if (count>4096) return null;
    const pts=Array.from({length:count},(_,i)=>{
      const a=i*2*Math.PI/count;
      return [cx+r*Math.cos(a),cy+r*Math.sin(a)];
    });
    return [...pts,pts[0]];
  }
  if (!Number.isFinite(path[0]) || !Number.isFinite(path[1]) || path[2]!=='L') return null;
  const pts=[[path[0],path[1]]];
  for(let i=2;i<path.length;){
    if(path[i]==='L')i++;
    if(!Number.isFinite(path[i])||!Number.isFinite(path[i+1]))return null;
    pts.push([path[i++],path[i++]]);
  }
  return pts;
}

function parseBoard(text, label) {
  let line = 0, inBoard = false, boards = 0;
  let doc = '', uuid = '', outline = null;

  // CRDT append-only state maps for PCB document
  const compMap = new Map();       // id -> { body, line }
  const attrMap = new Map();       // id -> { body, line }
  const padNetMap = new Map();     // canonical key -> { id, key, body, line, ticket }
  const padNetRawToCanon = new Map(); // raw head.id -> canonical key
  const polyMap = new Map();
  const lineMap = new Map();       // id -> { body, line, type }
  const viaMap = new Map();        // id -> { body, line }
  const fillMap = new Map();       // id -> { body, line }
  const pourMap = new Map();       // id -> { body, line }
  const pouredMap = new Map();     // id -> { body, line }
  const layerMap = new Map();      // layerId -> { name, type, use }
  const missingLayers = new Map();
  const layered = new Set(['LINE','ARC','POLY','FILL','POUR']);

  const devices = new Map(), library = new Map();
  const criticalTypes = new Set(['COMPONENT', 'ATTR', 'PAD_NET']);
  const relevant = new Set(['COMPONENT', 'ATTR', 'PAD_NET', 'LINE', 'ARC', 'POLY', 'VIA', 'FILL', 'POUR', 'POURED', 'LAYER']);
  let tombstones = 0, padNetTombstones = 0;

  const fail = message => { throw Error(label + ' · 第 ' + line + ' 行 · ' + message); };
  const decode = raw => {
    try { return JSON.parse(raw); }
    catch { fail('工程记录不是完整的 JSON'); }
  };

  if (/[\0\uFFFD]/.test(text)) fail('请使用 UTF-8 编码的 .epcb2 文件');

  for (const raw of text.split(/\r\n?|\n/)) {
    line++;
    const s = raw.trim();
    if (!s) continue;
    const idx = s.indexOf('||');
    if (idx < 0) fail('请打开工程 pcb 文件夹的 .epcb2 文件');
    const head = decode(s.slice(0, idx));
    if (!head || typeof head.type !== 'string') fail('工程记录缺少类型');
    const { type, id } = head;

    const geometry = (doc === 'FOOTPRINT' && (type === 'PAD' || type === 'CANVAS')) || (doc === 'DEVICE' && type === 'META') ||
      (inBoard && ['LINE', 'ARC', 'POLY', 'VIA', 'FILL', 'POUR', 'POURED', 'LAYER'].includes(type));
    if (type !== 'DOCHEAD' && !geometry && (!inBoard || !relevant.has(type))) continue;

    // Handle CRDT deletion tombstones (body === '|')
    if (s.slice(idx + 2) === '|') {
      if (inBoard && criticalTypes.has(type) && !id) {
        fail(type + ' 含空记录，缺少对象标识');
      }
      if (inBoard && id) {
        tombstones++;
        if(layered.has(type))missingLayers.delete(type+':'+id);
        if (type === 'COMPONENT') compMap.delete(id);
        else if (type === 'ATTR') attrMap.delete(id);
        else if (type === 'PAD_NET') {
          padNetTombstones++;
          padNetMap.delete(id);
          // Also clear canonical (compId, padNum, localId) key if raw id matches
          const rawMapped = padNetRawToCanon.get(id);
          if (rawMapped) {
            // A tombstone for the pre-migration ID must not erase its newer replacement.
            if (padNetMap.get(rawMapped)?.id === id) padNetMap.delete(rawMapped);
            padNetRawToCanon.delete(id);
          }
        }
        else if (type === 'LINE' || type === 'ARC') lineMap.delete(type + ':' + id);
        else if (type === 'POLY') polyMap.delete(id);
        else if (type === 'VIA') viaMap.delete(id);
        else if (type === 'FILL') fillMap.delete(id);
        else if (type === 'POUR') pourMap.delete(id);
        else if (type === 'POURED') pouredMap.delete(id);
      } else if (doc === 'FOOTPRINT' && type === 'PAD' && id) {
        library.get(uuid)?.pads.delete(id);
      } else if (doc === 'FOOTPRINT' && type === 'CANVAS' && library.has(uuid)) {
        const fp = library.get(uuid);
        fp.originX = fp.originY = 0;
      }
      continue;
    }

    const body = decode(s.slice(idx + 2, s.endsWith('|') ? -1 : undefined));
    if (!body || typeof body !== 'object') fail('缺少工程记录内容');

    if (type === 'DOCHEAD') {
      if (!body.docType) fail('文档类型缺失');
      doc = body.docType;
      uuid = body.uuid;
      inBoard = doc === 'PCB';
      if (inBoard && ++boards > 1) fail('一次只支持一个 PCB 文档');
      if (doc === 'FOOTPRINT' && uuid && !library.has(uuid)) library.set(uuid, {pads:new Map(), originX:0, originY:0});
    } else if (doc === 'FOOTPRINT' && type === 'CANVAS' && library.has(uuid)) {
      const {originX = 0, originY = 0} = body;
      if (![originX, originY].every(Number.isFinite)) fail('封装画布原点坐标无效');
      Object.assign(library.get(uuid), {originX, originY});
    } else if (doc === 'FOOTPRINT' && type === 'PAD') {
      library.get(uuid)?.pads.set(id, {...body,definitionLine:line});
    } else if (doc === 'DEVICE' && type === 'META' && uuid) {
      devices.set(uuid, body.attributes?.Footprint);
    } else if (inBoard) {
      // A later edit can move an existing object off copper without a tombstone.
      if(id && !isCopperLayer(body.layerId)){
        if(type==='FILL')fillMap.delete(id);
        if(type==='POLY')polyMap.delete(id);
        if(type==='POUR')pourMap.delete(id);
        if(type==='LINE'||type==='ARC')lineMap.delete(type+':'+id);
      }
      // Only a valid non-copper layer can exclude an object from copper review.
      // Resolve replacements and deletions before reporting missing layer data.
      if(layered.has(type)){
        const key=id?type+':'+id:'anonymous:'+line;
        if(!Number.isInteger(body.layerId)||body.layerId<=0){
          missingLayers.set(key,{type,body,line});
          continue;
        }
        missingLayers.delete(key);
      }
      if (type === 'LAYER') {
        let lid = body.layerId;
        if (lid === undefined && typeof id === 'string' && id.startsWith('[')) {
          try { lid = JSON.parse(id)[1]; } catch {}
        }
        if (Number.isInteger(lid)) {
          layerMap.set(lid, { name: body.layerName || ('L' + lid), type: body.layerType || '', use: body.use !== false });
        }
      } else if ((type === 'LINE' || type === 'ARC') && isCopperLayer(body.layerId)) {
        const keyId = id ? (type + ':' + id) : ('_anon_' + line);
        lineMap.set(keyId, { body, line, type });
      } else if (type === 'VIA') {
        viaMap.set(id || ('_anon_' + line), { body, line });
      } else if (type === 'FILL' && isCopperLayer(body.layerId)) {
        fillMap.set(id || ('_anon_' + line), { body, line });
      } else if (type === 'POUR' && isCopperLayer(body.layerId)) {
        pourMap.set(id || ('_anon_' + line), { body, line });
      } else if (type === 'POURED') {
        pouredMap.set(id || ('_anon_' + line), { body, line });
      } else if (type === 'POLY' && isCopperLayer(body.layerId)) {
        polyMap.set(id || ('_anon_'+line), {body,line});
      } else if (type === 'POLY' && body.layerId === 11 && body.path?.[0] === 'R' &&
                 body.path[5] === 0 && body.path.slice(1, 5).every(Number.isFinite)) {
        outline = body.path.slice(1, 5);
      } else if (type === 'COMPONENT') {
        if (!id) fail('元件标识缺失');
        if (compMap.has(id) && tombstones === 0 && !head.ticket) fail('元件标识重复 ' + id);
        compMap.set(id, { body, line });
      } else if (type === 'ATTR') {
        attrMap.set(id || ('_anon_' + line), { body, line });
      } else if (type === 'PAD_NET') {
        if (!id) fail('焊盘网络记录缺少标识');
        const key = decode(id);
        if (!Array.isArray(key) || key[0] !== 'PAD_NET' || !key[1] ||
            typeof key[2] !== 'string' || typeof body.padNet !== 'string') {
          fail('焊盘网络记录不完整');
        }
        const localId = key[3] ?? body.padId ?? '';
        const canonKey = localId ? JSON.stringify([key[1], key[2], localId]) : id;
        const ticket = Number.isFinite(head.ticket) ? head.ticket : line;
        const prev = padNetMap.get(canonKey);
        if (!prev || ticket >= prev.ticket) {
          padNetMap.set(canonKey, { id, key, body, line, ticket });
          padNetRawToCanon.set(id, canonKey);
        }
      }
    }
  }

  if (!boards || !padNetMap.size) fail('未找到 PCB 文档或 PAD_NET 焊盘记录');

  // Reconstruct live components and attributes after CRDT replay
  const components = new Map();
  for (const [id, entry] of compMap) components.set(id, entry.body);

  const attrs = new Map(), refs = new Map(), names = new Map();
  const wantedAttrKeys = new Set(['Designator', 'Footprint', 'Device', 'Name', 'Value', 'Manufacturer Part', 'Supplier Part']);
  for (const entry of attrMap.values()) {
    const { body, line: attrLine } = entry;
    if (!wantedAttrKeys.has(body.key)) continue;
    const { parentId, value } = body;
    if (!parentId) {
      if (body.key === 'Designator') { line = attrLine; fail('位号缺失'); }
      continue;
    }
    if (!attrs.has(parentId)) attrs.set(parentId, {});
    attrs.get(parentId)[body.key] = value;
    if (body.key !== 'Designator') continue;
    // Skip attributes orphaned by deleted components in CRDT-edited files
    if (!components.has(parentId) && tombstones > 0) continue;
    if (typeof value !== 'string' || !value.trim()) { line = attrLine; fail('位号缺失'); }
    // Allow duplicate identical ATTR records for the same component (seen in real CRDT exports like X86-PC)
    if (refs.has(parentId) && refs.get(parentId) !== value) { line = attrLine; fail('位号重复 ' + value); }
    if (names.has(value) && names.get(value) !== parentId) { line = attrLine; fail('位号重复 ' + value); }
    refs.set(parentId, value);
    names.set(value, parentId);
  }

  // Reconstruct live PAD_NET records
  const pads = [];
  let orphanedPadNets = 0, unnumberedMechanicalPads = 0;
  for (const entry of padNetMap.values()) {
    line = entry.line;
    const { key, body } = entry;
    if (!components.has(key[1]) || !refs.has(key[1])) {
      if (padNetTombstones > 0) { orphanedPadNets++; continue; }
      fail('焊盘无法关联到元件位号 ' + key[1]);
    }
    if (key[2] === '' && body.padNet === '') {
      unnumberedMechanicalPads++;
      continue;
    }
    pads.push({ id: key[1], number: key[2], localId: key[3] ?? body.padId, net: body.padNet, line: entry.line });
  }
  if (!pads.length) fail('未找到可关联到有效元件的焊盘记录');

  const mapped = new Map(), pins = new Map(), nets = new Map(), unconnected = new Set();
  for (const pad of pads) {
    line = pad.line;
    const name = refs.get(pad.id);
    const p = name + '-' + pad.number;
    pad.pin = p;
    if (!/^[A-Za-z0-9_.$]+-[A-Za-z0-9_.$]+$/.test(p)) fail('位号或焊盘号有歧义 ' + p);
    if (mapped.has(p)) {
      if (mapped.get(p) !== pad.net) fail(p + ' 同一脚号出现不同网络');
      continue;
    }
    mapped.set(p, pad.net);
    if (pad.net === '') { unconnected.add(p); continue; }
    if (!pad.net.trim()) fail('网络名仅含空白');
    pins.set(p, pad.net);
    if (!nets.has(pad.net)) nets.set(pad.net, []);
    nets.get(pad.net).push(p);
  }
  if (!nets.size) fail('没有已连接的焊盘');
  for (const group of nets.values()) group.sort();

  // Reconstruct copper layers & primitives
  const usedCopperLayers = new Set([1, 2]);
  const layerNames = {};
  for (const [lid, info] of layerMap) {
    if (isCopperLayer(lid)) {
      layerNames[lid] = info.name;
      if (info.use) usedCopperLayers.add(lid);
    }
  }

  const tracks = [], incompleteTracks = [], unsupported=[];
  function unknown(reason,type,body,line){
    const layer = type==='VIA' ? body.startLayerId : body.layerId;
    const item = {reason,type,net:body.netName||'',line};
    if (isCopperLayer(layer)) item.layer = layer;
    unsupported.push(item);
  }
  for(const {type,body,line} of missingLayers.values())unknown('invalid_layer',type,body,line);
  for(const {body,line} of polyMap.values()){
    const {width,layerId:layer,netName:net}=body;
    const pts=strokePoints(body.path);
    if(!pts||!Number.isFinite(width)||width<=0||(body.polyType&&body.polyType!=='NORMAL')){
      unknown('unsupported_stroke','POLY',body,line);
      continue;
    }
    usedCopperLayers.add(layer);
    for(let i=1;i<pts.length;i++){
      const [x,y]=pts[i-1],[ex,ey]=pts[i];
      tracks.push({x,y,ex,ey,width,layer,net:net||'',line,angle:0,kind:'poly'});
    }
  }
  for (const { body, line: lno, type } of lineMap.values()) {
    const { startX: x, startY: y, endX: ex, endY: ey, layerId: layer, netName: net, width, angle } = body;
    if (type === 'ARC' && (![x,y,ex,ey,width,angle].every(Number.isFinite) || width<=0 || !angle)) {
      unknown('unsupported_arc','ARC',body,lno);
      continue;
    }
    if ([x, y, ex, ey, width].every(Number.isFinite) && width > 0) {
      usedCopperLayers.add(layer);
      tracks.push({ x, y, ex, ey, layer, net: net || '', width, line: lno, angle: type === 'ARC' ? angle : 0 });
    } else {
      if (net) incompleteTracks.push({net, layer, line: lno, type});
      unknown('incomplete_track', type, body, lno);
    }
  }

  // EasyEDA layer IDs are not stack indices. Bottom (2) follows the inner layers.
  for (const {body} of [...fillMap.values(), ...pourMap.values()]) usedCopperLayers.add(body.layerId);
  for (const {body} of viaMap.values()) {
    for (const layer of [body.startLayerId, body.endLayerId])
      if (Number.isInteger(layer) && isCopperLayer(layer)) usedCopperLayers.add(layer);
  }
  const depth = layer => layer === 2 ? 47 : layer;
  const copperLayers = [...usedCopperLayers].sort((a, b) => depth(a) - depth(b));

  const vias = [];
  for (const { body, line: lno } of viaMap.values()) {
    const { centerX: x, centerY: y, viaDiameter, holeDiameter, netName: net, viaType, startLayerId, endLayerId } = body;
    const validSpan = (startLayerId == null && endLayerId == null) ||
      (isCopperLayer(startLayerId) && isCopperLayer(endLayerId) && startLayerId !== endLayerId);
    if (![x, y, viaDiameter].every(Number.isFinite) || viaDiameter <= 0 || !validSpan) {
      unknown('incomplete_via', 'VIA', body, lno);
      continue;
    }
    let layers = copperLayers;
    if (copperLayers.includes(startLayerId) && copperLayers.includes(endLayerId) && startLayerId !== endLayerId) {
      const a = depth(startLayerId), b = depth(endLayerId);
      layers = copperLayers.filter(l => depth(l) >= Math.min(a,b) && depth(l) <= Math.max(a,b));
    }
    vias.push({
      x, y,
      diameter: viaDiameter,
      holeDiameter: Number.isFinite(holeDiameter) && holeDiameter > 0 ? holeDiameter : null,
      viaType: viaType || 'NORMAL',
      net: net || '',
      layers,
      line: lno
    });
  }

  const fills = [];
  if (_copper) {
    for (const { body, line: lno } of fillMap.values()) {
      if (body.fillStyle && body.fillStyle !== 'SOLID') {
        unknown('unsupported_fill','FILL',body,lno);
        continue;
      }
      const subpaths = _copper.decodePathList(body.path, 1);
      if (!subpaths.length) { unknown('unsupported_fill','FILL',body,lno); continue; }
      usedCopperLayers.add(body.layerId);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const sp of subpaths) {
        if (sp.bbox[0] < x0) x0 = sp.bbox[0];
        if (sp.bbox[1] < y0) y0 = sp.bbox[1];
        if (sp.bbox[2] > x1) x1 = sp.bbox[2];
        if (sp.bbox[3] > y1) y1 = sp.bbox[3];
      }
      fills.push({
        kind: 'fill', layer: body.layerId, net: body.netName || '',
        subpaths, bbox: [x0, y0, x1, y1], line: lno
      });
    }
  }

  // Track POUR outlines & computed POURED geometry (scaled * 10 from 10-mil units to mil)
  const pouredByPourId = new Map();
  for (const [id, entry] of pouredMap) {
    let pid = null;
    if (typeof id === 'string' && id.startsWith('[')) {
      try { const k = JSON.parse(id); if (k[0] === 'POURED' && k[1]) pid = k[1]; } catch {}
    }
    if (pid) pouredByPourId.set(pid, entry);
  }

  const pours = [], pouredIslands = [], pouredSpokes = [];
  if (_copper) {
    for (const [pid, { body, line: lno }] of pourMap) {
      const subpaths = _copper.decodePathList(body.path, 1);
      if (!subpaths.length) { unknown('unsupported_pour','POUR',body,lno); continue; }
      usedCopperLayers.add(body.layerId);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const sp of subpaths) {
        if (sp.bbox[0] < x0) x0 = sp.bbox[0];
        if (sp.bbox[1] < y0) y0 = sp.bbox[1];
        if (sp.bbox[2] > x1) x1 = sp.bbox[2];
        if (sp.bbox[3] > y1) y1 = sp.bbox[3];
      }
      const pouredEntry = pouredByPourId.get(pid);
      const hasPoured = Boolean(pouredEntry && Array.isArray(pouredEntry.body.pourFill) && pouredEntry.body.pourFill.length);
      if(body.netName && !hasPoured) unknown('unpoured_pour','POUR',body,lno);
      pours.push({
        id: pid, name: body.name || pid, layer: body.layerId, net: body.netName || '',
        subpaths, bbox: [x0, y0, x1, y1], hasPoured, line: lno
      });
      if (hasPoured) {
        const pourNet = body.netName || '';
        for (const pf of pouredEntry.body.pourFill) {
          const decoded = _copper.decodePathList(pf?.path, 10);
          if (!decoded.length) { unknown('unsupported_pour','POURED',body,pouredEntry.line); continue; }
          if (pf.fill===true) {
            let ix0 = Infinity, iy0 = Infinity, ix1 = -Infinity, iy1 = -Infinity;
            for (const sp of decoded) {
              if (sp.bbox[0] < ix0) ix0 = sp.bbox[0];
              if (sp.bbox[1] < iy0) iy0 = sp.bbox[1];
              if (sp.bbox[2] > ix1) ix1 = sp.bbox[2];
              if (sp.bbox[3] > iy1) iy1 = sp.bbox[3];
            }
            pouredIslands.push({
              kind: 'poured', pourId: pid, layer: body.layerId, net: pourNet,
              subpaths: decoded, bbox: [ix0, iy0, ix1, iy1], line: pouredEntry.line
            });
          } else if (Number.isFinite(pf.strokeWidth) && pf.strokeWidth > 0) {
            const w = pf.strokeWidth * 10;
            for (const sp of decoded) {
              for (let k = 1; k < sp.pts.length; k++) {
                pouredSpokes.push({
                  x1: sp.pts[k - 1][0], y1: sp.pts[k - 1][1],
                  x2: sp.pts[k][0], y2: sp.pts[k][1],
                  width: w, layer: body.layerId, net: pourNet, line: pouredEntry.line
                });
              }
            }
          } else unknown('unsupported_pour','POURED',body,pouredEntry.line);
        }
      }
    }
  }

  const finalCopperLayers = [...usedCopperLayers].sort((a, b) => a - b);
  const layout = locatePads(pads, components, attrs, devices, library, tracks, outline, {
    vias, fills, pours, pouredIslands, pouredSpokes,
    copperLayers: finalCopperLayers, layerNames, nets, incompleteTracks, unsupported
  });

  // Component metadata map by Designator (useful for signal-chain passive detection)
  const componentInfo = {};
  for (const [cid, ref] of refs) {
    const a = attrs.get(cid) || {};
    componentInfo[ref] = {
      value: a.Value || a.Name || '',
      part: a['Manufacturer Part'] || a['Supplier Part'] || '',
      footprint: a.Footprint || devices.get(a.Device) || ''
    };
  }

  return {
    nets, pins, unconnected, layout, componentInfo,
    crdt: { tombstones, padNetTombstones, orphanedPadNets, unnumberedMechanicalPads },
    stats: {
      format: 'epcb2',
      components: components.size,
      padRecords: pads.length,
      duplicatePads: pads.length - mapped.size,
      unconnected: [...unconnected].sort()
    }
  };
}
if (typeof module !== 'undefined') module.exports = parseBoard;
