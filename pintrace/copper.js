'use strict';
// Zero-dependency multi-layer physical copper geometry & connectivity engine.
// Works in both Node.js and browser environments.
const CopperEngine = (() => {
  const EPS = 1e-6;
  const CONTACT_TOL = 0.05;
  const SHORT_MARGIN = 0.25;
  const ARC_SAGITTA = 0.01; // mil, below both the contact tolerance and short margin

  function arcGeometry(x0, y0, ex, ey, angle) {
    if (!Number.isFinite(angle) || Math.abs(angle) < 1e-4 || Math.abs(angle) >= 359.99) {
      return null;
    }
    const dx = ex - x0, dy = ey - y0;
    const chord = Math.hypot(dx, dy);
    if (chord < 1e-6) return null;
    const rad = angle * Math.PI / 180;
    const half = Math.tan(rad / 2);
    if (!Number.isFinite(half) || Math.abs(half) < 1e-9) return null;
    const q = 0.5 / half;
    const cx = (x0 + ex) / 2 - dy * q;
    const cy = (y0 + ey) / 2 + dx * q;
    const r = Math.hypot(x0 - cx, y0 - cy);
    const a0 = Math.atan2(y0 - cy, x0 - cx);
    return {cx,cy,r,a0,rad};
  }

  function arcPoints(x0,y0,ex,ey,angle) {
    const arc=arcGeometry(x0,y0,ex,ey,angle);
    if(!arc)return null;
    const {cx,cy,r,a0,rad}=arc;
    // Sagitta = 2 r sin²(step / 4). Never silently cap a coarse approximation.
    const maxStep = 4 * Math.asin(Math.sqrt(Math.min(1, ARC_SAGITTA / (2*r))));
    const steps = Math.max(2, Math.ceil(Math.abs(rad) / Math.min(Math.PI/12, maxStep)));
    if (!Number.isFinite(steps) || steps > 4096) return null;
    const pts = [];
    for (let i = 1; i < steps; i++) {
      const a = a0 + rad * (i / steps);
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    pts.push([ex, ey]);
    return pts;
  }

  function arcToSegments(x0, y0, ex, ey, angle) {
    const pts = arcPoints(x0, y0, ex, ey, angle);
    if (!pts) return null;
    const segs = [];
    let px = x0, py = y0;
    for (const [nx, ny] of pts) {
      if (Math.hypot(nx - px, ny - py) > 1e-6) segs.push([px, py, nx, ny]);
      px = nx; py = ny;
    }
    if (!segs.length) segs.push([x0, y0, ex, ey]);
    return segs;
  }

  function bboxOfPoints(pts) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const x = pts[i][0], y = pts[i][1];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
  }

  function decodeSubpath(sub, scale = 1) {
    if (!Array.isArray(sub) || sub.length < 3) return null;
    if (sub[0] === 'R' && sub.length >= 5) {
      const x = sub[1] * scale, y = sub[2] * scale;
      const w = sub[3] * scale, h = sub[4] * scale;
      const rot = Number.isFinite(sub[6]) ? sub[6] : 0;
      if (![x, y, w, h].every(Number.isFinite)) return null;
      let pts = [[x, y], [x + w, y], [x + w, y - h], [x, y - h]];
      if (rot) {
        const rad = rot * Math.PI / 180, cs = Math.cos(rad), sn = Math.sin(rad);
        pts = pts.map(([px, py]) => {
          const dx = px - x, dy = py - y;
          return [x + dx * cs - dy * sn, y + dx * sn + dy * cs];
        });
      }
      return { pts, bbox: bboxOfPoints(pts) };
    }
    if (sub[0] === 'CIRCLE' && sub.length >= 4) {
      const cx = sub[1] * scale, cy = sub[2] * scale, r = Math.abs(sub[3] * scale);
      if (![cx, cy, r].every(Number.isFinite) || r <= 0) return null;
      const pts = [];
      for (let i = 0; i < 16; i++) {
        const a = (i * Math.PI * 2) / 16;
        pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
      return { pts, bbox: [cx - r, cy - r, cx + r, cy + r], circle: [cx, cy, r] };
    }
    const pts = [];
    let i = 0;
    while (i < sub.length) {
      const v = sub[i];
      if (v === 'L') {
        if (!Number.isFinite(sub[i+1]) || !Number.isFinite(sub[i+2])) return null;
        i++;
        continue;
      }
      if (v === 'ARC') {
        const ang = sub[i + 1], ex = sub[i + 2], ey = sub[i + 3];
        if (!pts.length || ![ang, ex, ey].every(Number.isFinite)) return null;
        const prev = pts[pts.length - 1];
        const arc = arcPoints(prev[0], prev[1], ex * scale, ey * scale, ang);
        if (!arc) return null;
        for (const p of arc) pts.push(p);
        i += 4;
        continue;
      }
      if (Number.isFinite(v) && Number.isFinite(sub[i + 1])) {
        pts.push([v * scale, sub[i + 1] * scale]);
        i += 2;
      } else {
        return null;
      }
    }
    if (pts.length < 2) return null;
    return { pts, bbox: bboxOfPoints(pts) };
  }

  function decodePathList(paths, scale = 1) {
    if (!Array.isArray(paths) || !paths.length) return [];
    const list = Array.isArray(paths[0]) ? paths : [paths];
    const out = [];
    for (const sub of list) {
      const d = decodeSubpath(sub, scale);
      // Dropping an unreadable hole would turn empty space into copper.
      if (!d) return [];
      out.push(d);
    }
    return out;
  }

  function pointToSegDistSq(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-12) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
    let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const cx = ax + t * dx, cy = ay + t * dy;
    return (px - cx) * (px - cx) + (py - cy) * (py - cy);
  }

  function pointToSegDist(px, py, ax, ay, bx, by) {
    return Math.sqrt(pointToSegDistSq(px, py, ax, ay, bx, by));
  }

  function orient(ax, ay, bx, by, cx, cy) {
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  }

  function onSegment(ax, ay, bx, by, px, py) {
    return px >= Math.min(ax, bx) - EPS && px <= Math.max(ax, bx) + EPS &&
      py >= Math.min(ay, by) - EPS && py <= Math.max(ay, by) + EPS;
  }

  function segsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    if (Math.max(ax, bx) < Math.min(cx, dx) - EPS || Math.max(cx, dx) < Math.min(ax, bx) - EPS ||
        Math.max(ay, by) < Math.min(cy, dy) - EPS || Math.max(cy, dy) < Math.min(ay, by) - EPS) return false;
    const o1 = orient(ax, ay, bx, by, cx, cy);
    const o2 = orient(ax, ay, bx, by, dx, dy);
    const o3 = orient(cx, cy, dx, dy, ax, ay);
    const o4 = orient(cx, cy, dx, dy, bx, by);
    if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
    if (Math.abs(o1) <= EPS && onSegment(ax, ay, bx, by, cx, cy)) return true;
    if (Math.abs(o2) <= EPS && onSegment(ax, ay, bx, by, dx, dy)) return true;
    if (Math.abs(o3) <= EPS && onSegment(cx, cy, dx, dy, ax, ay)) return true;
    if (Math.abs(o4) <= EPS && onSegment(cx, cy, dx, dy, bx, by)) return true;
    return false;
  }

  function segSegDist(ax, ay, bx, by, cx, cy, dx, dy) {
    if (segsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
    const d1 = pointToSegDistSq(ax, ay, cx, cy, dx, dy);
    const d2 = pointToSegDistSq(bx, by, cx, cy, dx, dy);
    const d3 = pointToSegDistSq(cx, cy, ax, ay, bx, by);
    const d4 = pointToSegDistSq(dx, dy, ax, ay, bx, by);
    return Math.sqrt(Math.min(d1, d2, d3, d4));
  }

  // Centerline crossing, or a midpoint of the closest pair for width-only hits.
  // Resolve equal distances geometrically so reversing either line is harmless.
  function segmentContact(a,b) {
    const ax=a.x2-a.x1, ay=a.y2-a.y1, bx=b.x2-b.x1, by=b.y2-b.y1;
    const dx=b.x1-a.x1, dy=b.y1-a.y1, det=ax*by-ay*bx;
    if(det!==0){
      const t=(dx*by-dy*bx)/det, u=(dx*ay-dy*ax)/det;
      if(t>=0 && t<=1 && u>=0 && u<=1) return [a.x1+t*ax,a.y1+t*ay];
    }
    let best=Infinity,x,y;
    function project(px,py,s,vx,vy){
      const size=vx*vx+vy*vy;
      const t=size?Math.min(1,Math.max(0,((px-s.x1)*vx+(py-s.y1)*vy)/size)):0;
      const qx=s.x1+t*vx, qy=s.y1+t*vy;
      const d=(qx-px)**2+(qy-py)**2, mx=(px+qx)/2, my=(py+qy)/2;
      if(d<best || (d===best && (mx<x || (mx===x && my<y)))){
        best=d; x=mx; y=my;
      }
    }
    project(a.x1,a.y1,b,bx,by); project(a.x2,a.y2,b,bx,by);
    project(b.x1,b.y1,a,ax,ay); project(b.x2,b.y2,a,ax,ay);
    return [x,y];
  }

  // Refine a detected arc/line overlap on its original circle. Keep both roots
  // when a straight track passes twice through one arc.
  function arcLineWitnesses(s,l) {
    const {cx,cy,r}=s.circle;
    const vx=l.x2-l.x1,vy=l.y2-l.y1,len=Math.hypot(vx,vy);
    if(!len)return [];
    const ux=vx/len,uy=vy/len;
    const t=(cx-l.x1)*ux+(cy-l.y1)*uy;
    const qx=l.x1+t*ux,qy=l.y1+t*uy;
    const d=Math.hypot(qx-cx,qy-cy);
    const out=[];
    // Every chord spans at most 15 degrees. A radial point is on that
    // subarc exactly when it lies on the outer side of its chord.
    const side=(x,y)=>orient(s.x1,s.y1,s.x2,s.y2,x,y);
    const sign=Math.sign(side(cx,cy));
    const onArc=(x,y)=>side(x,y)*sign<=EPS;
    if(d<=r){
      const offset=Math.sqrt((r-d)*(r+d));
      for(const h of [-offset,offset]){
        const x=qx+h*ux,y=qy+h*uy;
        if(t+h>=-EPS && t+h<=len+EPS && onArc(x,y))out.push({x,y,d:0});
      }
      if(out.length)return out;
    }
    function radial(x,y){
      const dist=Math.hypot(x-cx,y-cy);
      if(dist<EPS)return;
      const ax=cx+r*(x-cx)/dist,ay=cy+r*(y-cy)/dist;
      if(onArc(ax,ay))out.push({x:(ax+x)/2,y:(ay+y)/2,d:Math.abs(dist-r)});
    }
    if(t>=0 && t<=len)radial(qx,qy);
    radial(l.x1,l.y1); radial(l.x2,l.y2);
    for(const [x,y] of [[s.x1,s.y1],[s.x2,s.y2]]){
      const f=Math.max(0,Math.min(len,(x-l.x1)*ux+(y-l.y1)*uy));
      const px=l.x1+f*ux,py=l.y1+f*uy;
      out.push({x:(px+x)/2,y:(py+y)/2,d:Math.hypot(x-px,y-py)});
    }
    return out;
  }

  // Join contact fragments only along a continuous stroke. A spatial radius
  // alone would swallow a second nearby crossing on another branch.
  function reportStrokeContacts(hits,segs,addShort){
    const groups=makeDSU(hits.length),ends=new Map();
    function index(i,a,b){
      const s=segs[a],other=segs[b];
      const dx=s.x2-s.x1,dy=s.y2-s.y1;
      const direction=s.circle
        ? ['arc',...[s.circle.cx,s.circle.cy,s.circle.r].map(v=>Number(v.toFixed(5)))]
        : Math.abs(dx)>=Math.abs(dy)?['x',Number((dy/dx).toFixed(10))]:['y',Number((dx/dy).toFixed(10))];
      for(const [x,y] of [[s.x1,s.y1],[s.x2,s.y2]]){
        if(pointToSegDist(x,y,other.x1,other.y1,other.x2,other.y2)>=s.hw+other.hw-SHORT_MARGIN)continue;
        const key=JSON.stringify([b,s.net,s.width,direction,x,y]);
        if(ends.has(key))groups.unite(i,ends.get(key));
        else ends.set(key,i);
      }
    }
    hits.forEach(({a,b},i)=>{ index(i,a,b); index(i,b,a); });
    const best=new Map(),sources=new Map();
    hits.forEach(({a,b},i)=>{
      const root=groups.find(i),pair=[segs[a].line,segs[b].line];
      if(!sources.has(root))sources.set(root,new Map());
      sources.get(root).set(pair.join('/'),pair);
    });
    function emit(root,s,t,x,y){
      const pairs=sources.get(root);
      addShort(s.layer,s.net,t.net,s.kind,t.kind,s.line,t.line,x,y,
        pairs.size>1?{contactPairs:[...pairs.values()]}:null);
    }
    hits.forEach(({a,b,d},i)=>{
      const s=segs[a],t=segs[b],root=groups.find(i);
      const points=s.circle?arcLineWitnesses(s,t):t.circle?arcLineWitnesses(t,s):[];
      if(!points.length){
        const [x,y]=segmentContact(s,t);
        points.push({x,y,d});
      }
      for(const p of points){
        const old=best.get(root);
        if(!old || p.d<old.d || (p.d===old.d && (p.x<old.x || (p.x===old.x && p.y<old.y))))
          best.set(root,{...p,s,t});
        if(!p.d)emit(root,s,t,p.x,p.y);
      }
    });
    for(const [root,{s,t,x,y,d}] of best){
      if(d)emit(root,s,t,x,y);
    }
  }

  function buildRingIndex(ring) {
    if (ring._idx || ring.circle || ring.pts.length <= 64) return ring._idx;
    const pts = ring.pts, n = pts.length;
    const y0 = ring.bbox[1], y1 = ring.bbox[3];
    const span = y1 - y0;
    if (span <= 1e-6) return null;
    const buckets = Math.min(512, Math.max(32, Math.floor(n / 16)));
    const invH = buckets / span;
    const strips = Array.from({ length: buckets }, () => []);
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yi = pts[i][1], yj = pts[j][1];
      const lo = Math.max(0, Math.min(buckets - 1, Math.floor((Math.min(yi, yj) - y0) * invH)));
      const hi = Math.max(0, Math.min(buckets - 1, Math.floor((Math.max(yi, yj) - y0) * invH)));
      for (let b = lo; b <= hi; b++) strips[b].push(i);
    }
    ring._idx = { y0, invH, buckets, strips };
    return ring._idx;
  }

  function pointInRing(px, py, ring) {
    const bb = ring.bbox;
    if (px < bb[0] - EPS || px > bb[2] + EPS || py < bb[1] - EPS || py > bb[3] + EPS) return false;
    if (ring.circle) {
      const [cx, cy, r] = ring.circle;
      return (px - cx) * (px - cx) + (py - cy) * (py - cy) <= (r + EPS) * (r + EPS);
    }
    const pts = ring.pts, n = pts.length;
    let inside = false;
    if (n > 64) {
      const idx = buildRingIndex(ring);
      if (idx) {
        const b = Math.max(0, Math.min(idx.buckets - 1, Math.floor((py - idx.y0) * idx.invH)));
        const list = idx.strips[b];
        for (let k = 0; k < list.length; k++) {
          const i = list[k], j = i === 0 ? n - 1 : i - 1;
          const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
          if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
        }
        return inside;
      }
    }
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }

  function pointNearRingEdge(px, py, ring, tol) {
    const bb = ring.bbox;
    if (px < bb[0] - tol || px > bb[2] + tol || py < bb[1] - tol || py > bb[3] + tol) return false;
    if (ring.circle) {
      const [cx, cy, r] = ring.circle;
      return Math.hypot(px - cx, py - cy) <= r + tol;
    }
    const pts = ring.pts, n = pts.length;
    const tolSq = tol * tol;
    if (n > 64) {
      const idx = buildRingIndex(ring);
      if (idx) {
        const lo = Math.max(0, Math.min(idx.buckets - 1, Math.floor((py - tol - idx.y0) * idx.invH)));
        const hi = Math.max(0, Math.min(idx.buckets - 1, Math.floor((py + tol - idx.y0) * idx.invH)));
        for (let b = lo; b <= hi; b++) {
          const list = idx.strips[b];
          for (let k = 0; k < list.length; k++) {
            const i = list[k], j = i === 0 ? n - 1 : i - 1;
            const xi = pts[i][0], xj = pts[j][0];
            if (px < Math.min(xi, xj) - tol || px > Math.max(xi, xj) + tol) continue;
            if (pointToSegDistSq(px, py, xj, pts[j][1], xi, pts[i][1]) <= tolSq) return true;
          }
        }
        return false;
      }
    }
    for (let i = 0, j = n - 1; i < n; j = i++) {
      if (pointToSegDistSq(px, py, pts[j][0], pts[j][1], pts[i][0], pts[i][1]) <= tolSq) return true;
    }
    return false;
  }

  function buildIslandIndex(island) {
    if (island._sidx !== undefined) return island._sidx;
    const subs = island.subpaths, m = subs.length;
    if (m <= 32) { island._sidx = null; return null; }
    const y0 = island.bbox[1], y1 = island.bbox[3], span = y1 - y0;
    if (span <= 1e-6) { island._sidx = null; return null; }
    const buckets = Math.min(256, Math.max(32, Math.floor(m / 8)));
    const invH = buckets / span;
    const strips = Array.from({ length: buckets }, () => []);
    const wide = [];
    for (let i = 0; i < m; i++) {
      const sb = subs[i].bbox;
      const lo = Math.max(0, Math.min(buckets - 1, Math.floor((sb[1] - y0) * invH)));
      const hi = Math.max(0, Math.min(buckets - 1, Math.floor((sb[3] - y0) * invH)));
      if (hi - lo > 32) { wide.push(i); continue; }
      for (let b = lo; b <= hi; b++) strips[b].push(i);
    }
    island._sidx = { y0, invH, buckets, strips, wide };
    return island._sidx;
  }

  function pointInIsland(px, py, island) {
    const bb = island.bbox;
    if (px < bb[0] - EPS || px > bb[2] + EPS || py < bb[1] - EPS || py > bb[3] + EPS) return false;
    const subs = island.subpaths;
    const sidx = buildIslandIndex(island);
    let parity = false;
    if (sidx) {
      for (let k = 0; k < sidx.wide.length; k++) {
        if (pointInRing(px, py, subs[sidx.wide[k]])) parity = !parity;
      }
      const b = Math.max(0, Math.min(sidx.buckets - 1, Math.floor((py - sidx.y0) * sidx.invH)));
      const list = sidx.strips[b];
      for (let k = 0; k < list.length; k++) {
        if (pointInRing(px, py, subs[list[k]])) parity = !parity;
      }
      return parity;
    }
    for (let i = 0; i < subs.length; i++) {
      if (pointInRing(px, py, subs[i])) parity = !parity;
    }
    return parity;
  }

  function pointNearIsland(px, py, island, tol) {
    const bb = island.bbox;
    if (px < bb[0] - tol || px > bb[2] + tol || py < bb[1] - tol || py > bb[3] + tol) return false;
    if (pointInIsland(px, py, island)) return true;
    if (tol <= 0) return false;
    const subs = island.subpaths;
    const sidx = buildIslandIndex(island);
    if (sidx) {
      for (let k = 0; k < sidx.wide.length; k++) {
        if (pointNearRingEdge(px, py, subs[sidx.wide[k]], tol)) return true;
      }
      const lo = Math.max(0, Math.min(sidx.buckets - 1, Math.floor((py - tol - sidx.y0) * sidx.invH)));
      const hi = Math.max(0, Math.min(sidx.buckets - 1, Math.floor((py + tol - sidx.y0) * sidx.invH)));
      for (let b = lo; b <= hi; b++) {
        const list = sidx.strips[b];
        for (let k = 0; k < list.length; k++) {
          if (pointNearRingEdge(px, py, subs[list[k]], tol)) return true;
        }
      }
      return false;
    }
    for (let i = 0; i < subs.length; i++) {
      if (pointNearRingEdge(px, py, subs[i], tol)) return true;
    }
    return false;
  }

  function segNearCircleBoundary(x1, y1, x2, y2, cx, cy, r, tol) {
    const dMin = pointToSegDist(cx, cy, x1, y1, x2, y2);
    if (dMin > r + tol) return false;
    const dMax = Math.max(Math.hypot(x1 - cx, y1 - cy), Math.hypot(x2 - cx, y2 - cy));
    return dMax >= r - tol;
  }

  function segNearRingEdge(x1, y1, x2, y2, ring, tol) {
    const bb = ring.bbox;
    const sx0 = x1 < x2 ? x1 : x2, sx1 = x1 < x2 ? x2 : x1;
    const sy0 = y1 < y2 ? y1 : y2, sy1 = y1 < y2 ? y2 : y1;
    if (sx1 + tol < bb[0] || sx0 - tol > bb[2] || sy1 + tol < bb[1] || sy0 - tol > bb[3]) return false;
    if (ring.circle) {
      const [cx, cy, r] = ring.circle;
      return segNearCircleBoundary(x1, y1, x2, y2, cx, cy, r, tol);
    }
    const pts = ring.pts, n = pts.length;
    if (n > 64) {
      const idx = buildRingIndex(ring);
      if (idx) {
        const lo = Math.max(0, Math.min(idx.buckets - 1, Math.floor((sy0 - tol - idx.y0) * idx.invH)));
        const hi = Math.max(0, Math.min(idx.buckets - 1, Math.floor((sy1 + tol - idx.y0) * idx.invH)));
        for (let b = lo; b <= hi; b++) {
          const list = idx.strips[b];
          for (let k = 0; k < list.length; k++) {
            const i = list[k], j = i === 0 ? n - 1 : i - 1;
            const ax = pts[j][0], ay = pts[j][1], bx = pts[i][0], by = pts[i][1];
            if ((ax > bx ? ax : bx) < sx0 - tol || (ax < bx ? ax : bx) > sx1 + tol) continue;
            if ((ay > by ? ay : by) < sy0 - tol || (ay < by ? ay : by) > sy1 + tol) continue;
            if (segSegDist(x1, y1, x2, y2, ax, ay, bx, by) <= tol) return true;
          }
        }
        return false;
      }
    }
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ax = pts[j][0], ay = pts[j][1], bx = pts[i][0], by = pts[i][1];
      if ((ax > bx ? ax : bx) < sx0 - tol || (ax < bx ? ax : bx) > sx1 + tol) continue;
      if ((ay > by ? ay : by) < sy0 - tol || (ay < by ? ay : by) > sy1 + tol) continue;
      if (segSegDist(x1, y1, x2, y2, ax, ay, bx, by) <= tol) return true;
    }
    return false;
  }

  function segNearIsland(x1, y1, x2, y2, island, tol) {
    const bb = island.bbox;
    const sx0 = x1 < x2 ? x1 : x2, sx1 = x1 < x2 ? x2 : x1;
    const sy0 = y1 < y2 ? y1 : y2, sy1 = y1 < y2 ? y2 : y1;
    if (sx1 + tol < bb[0] || sx0 - tol > bb[2] || sy1 + tol < bb[1] || sy0 - tol > bb[3]) return false;
    if (pointInIsland(x1, y1, island) || pointInIsland(x2, y2, island)) return true;
    const subs = island.subpaths;
    const sidx = buildIslandIndex(island);
    if (sidx) {
      for (let k = 0; k < sidx.wide.length; k++) {
        if (segNearRingEdge(x1, y1, x2, y2, subs[sidx.wide[k]], tol)) return true;
      }
      const lo = Math.max(0, Math.min(sidx.buckets - 1, Math.floor((sy0 - tol - sidx.y0) * sidx.invH)));
      const hi = Math.max(0, Math.min(sidx.buckets - 1, Math.floor((sy1 + tol - sidx.y0) * sidx.invH)));
      for (let b = lo; b <= hi; b++) {
        const list = sidx.strips[b];
        for (let k = 0; k < list.length; k++) {
          if (segNearRingEdge(x1, y1, x2, y2, subs[list[k]], tol)) return true;
        }
      }
      return false;
    }
    for (let i = 0; i < subs.length; i++) {
      if (segNearRingEdge(x1, y1, x2, y2, subs[i], tol)) return true;
    }
    return false;
  }

  function ringCircleBoundaryTouch(ring, circle, tol) {
    const [cx, cy, r] = circle;
    const bb = ring.bbox;
    if (cx + r + tol < bb[0] || cx - r - tol > bb[2] || cy + r + tol < bb[1] || cy - r - tol > bb[3]) return false;
    const pts = ring.pts, n = pts.length;
    if (n > 64) {
      const idx = buildRingIndex(ring);
      if (idx) {
        const lo = Math.max(0, Math.min(idx.buckets - 1, Math.floor((cy - r - tol - idx.y0) * idx.invH)));
        const hi = Math.max(0, Math.min(idx.buckets - 1, Math.floor((cy + r + tol - idx.y0) * idx.invH)));
        for (let b = lo; b <= hi; b++) {
          const list = idx.strips[b];
          for (let k = 0; k < list.length; k++) {
            const i = list[k], j = i === 0 ? n - 1 : i - 1;
            const ax = pts[j][0], ay = pts[j][1], bx = pts[i][0], by = pts[i][1];
            if ((ax > bx ? ax : bx) < cx - r - tol || (ax < bx ? ax : bx) > cx + r + tol) continue;
            if (segNearCircleBoundary(ax, ay, bx, by, cx, cy, r, tol)) return true;
          }
        }
        return false;
      }
    }
    for (let i = 0, j = n - 1; i < n; j = i++) {
      if (segNearCircleBoundary(pts[j][0], pts[j][1], pts[i][0], pts[i][1], cx, cy, r, tol)) return true;
    }
    return false;
  }

  function ringBoundariesTouch(r1, r2, tol) {
    const a = r1.bbox, b = r2.bbox;
    if (a[2] + tol < b[0] || b[2] + tol < a[0] || a[3] + tol < b[1] || b[3] + tol < a[1]) return false;
    if (r1.circle && r2.circle) {
      const d = Math.hypot(r1.circle[0] - r2.circle[0], r1.circle[1] - r2.circle[1]);
      return d <= r1.circle[2] + r2.circle[2] + tol && d >= Math.abs(r1.circle[2] - r2.circle[2]) - tol;
    }
    if (r1.circle) return ringCircleBoundaryTouch(r2, r1.circle, tol);
    if (r2.circle) return ringCircleBoundaryTouch(r1, r2.circle, tol);
    const small = r1.pts.length <= r2.pts.length ? r1 : r2;
    const large = small === r1 ? r2 : r1;
    const lbb = large.bbox;
    const pts = small.pts, n = pts.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ax = pts[j][0], ay = pts[j][1], bx = pts[i][0], by = pts[i][1];
      if ((ax > bx ? ax : bx) < lbb[0] - tol || (ax < bx ? ax : bx) > lbb[2] + tol) continue;
      if ((ay > by ? ay : by) < lbb[1] - tol || (ay < by ? ay : by) > lbb[3] + tol) continue;
      if (segNearRingEdge(ax, ay, bx, by, large, tol)) return true;
    }
    return false;
  }

  function collectIslandSubpaths(island, ox0, oy0, ox1, oy1) {
    const subs = island.subpaths, out = [];
    const sidx = buildIslandIndex(island);
    if (sidx) {
      for (let k = 0; k < sidx.wide.length; k++) {
        const sp = subs[sidx.wide[k]], sb = sp.bbox;
        if (!(sb[2] < ox0 || sb[0] > ox1 || sb[3] < oy0 || sb[1] > oy1)) out.push(sp);
      }
      const lo = Math.max(0, Math.min(sidx.buckets - 1, Math.floor((oy0 - sidx.y0) * sidx.invH)));
      const hi = Math.max(0, Math.min(sidx.buckets - 1, Math.floor((oy1 - sidx.y0) * sidx.invH)));
      const seen = lo < hi ? new Set() : null;
      for (let b = lo; b <= hi; b++) {
        const list = sidx.strips[b];
        for (let k = 0; k < list.length; k++) {
          const idx = list[k];
          if (seen) { if (seen.has(idx)) continue; seen.add(idx); }
          const sp = subs[idx], sb = sp.bbox;
          if (!(sb[2] < ox0 || sb[0] > ox1 || sb[3] < oy0 || sb[1] > oy1)) out.push(sp);
        }
      }
      return out;
    }
    for (let i = 0; i < subs.length; i++) {
      const sp = subs[i], sb = sp.bbox;
      if (!(sb[2] < ox0 || sb[0] > ox1 || sb[3] < oy0 || sb[1] > oy1)) out.push(sp);
    }
    return out;
  }

  function regionsTouch(regA, regB, tol = CONTACT_TOL) {
    const a = regA.bbox, b = regB.bbox;
    if (a[2] + tol < b[0] || b[2] + tol < a[0] || a[3] + tol < b[1] || b[3] + tol < a[1]) return false;
    const ox0 = Math.max(a[0], b[0]) - tol, oy0 = Math.max(a[1], b[1]) - tol;
    const ox1 = Math.min(a[2], b[2]) + tol, oy1 = Math.min(a[3], b[3]) + tol;
    const subsA = collectIslandSubpaths(regA, ox0, oy0, ox1, oy1);
    if (!subsA.length) return false;
    const subsB = collectIslandSubpaths(regB, ox0, oy0, ox1, oy1);
    if (!subsB.length) return false;

    for (let i = 0; i < subsA.length; i++) {
      const pts = subsA[i].pts;
      for (let k = 0; k < pts.length; k++) {
        const px = pts[k][0], py = pts[k][1];
        if (px >= ox0 && px <= ox1 && py >= oy0 && py <= oy1 && pointInIsland(px, py, regB)) return true;
      }
    }
    for (let i = 0; i < subsB.length; i++) {
      const pts = subsB[i].pts;
      for (let k = 0; k < pts.length; k++) {
        const px = pts[k][0], py = pts[k][1];
        if (px >= ox0 && px <= ox1 && py >= oy0 && py <= oy1 && pointInIsland(px, py, regA)) return true;
      }
    }
    for (let i = 0; i < subsA.length; i++) {
      for (let j = 0; j < subsB.length; j++) {
        if (ringBoundariesTouch(subsA[i], subsB[j], tol)) return true;
      }
    }
    return false;
  }

  function padCore(pad) {
    if (pad._core) return pad._core;
    const sh = pad.shape;
    if (!sh) {
      pad._core = { kind: 'point', x: pad.x, y: pad.y, r: 0 };
      return pad._core;
    }
    if (sh.padType === 'POLYGON' && sh.poly) {
      pad._core = { kind: 'poly', ring: sh.poly, r: 0 };
      return pad._core;
    }
    const cs = sh.cos, sn = sh.sin;
    if (sh.padType === 'ELLIPSE') {
      if (Math.abs(sh.hx - sh.hy) < 1e-4) {
        pad._core = { kind: 'point', x: pad.x, y: pad.y, r: sh.hx };
        return pad._core;
      }
      const pts = [];
      for (let i = 0; i < 64; i++) {
        const a = (i * Math.PI * 2) / 64;
        const lx = sh.hx * Math.cos(a), ly = sh.hy * Math.sin(a);
        pts.push([pad.x + lx * cs - ly * sn, pad.y + lx * sn + ly * cs]);
      }
      pad._core = { kind: 'poly', ring: { pts, bbox: bboxOfPoints(pts) }, r: 0 };
      return pad._core;
    }
    const r = sh.padType === 'OVAL' ? Math.min(sh.hx, sh.hy) : Math.min(sh.radius || 0, sh.hx, sh.hy);
    const chx = Math.max(0, sh.hx - r), chy = Math.max(0, sh.hy - r);
    if (chx <= EPS && chy <= EPS) {
      pad._core = { kind: 'point', x: pad.x, y: pad.y, r };
      return pad._core;
    }
    if (chx <= EPS || chy <= EPS) {
      const lx = chx > EPS ? chx : 0, ly = chx > EPS ? 0 : chy;
      const dx = lx * cs - ly * sn, dy = lx * sn + ly * cs;
      pad._core = { kind: 'seg', ax: pad.x - dx, ay: pad.y - dy, bx: pad.x + dx, by: pad.y + dy, r };
      return pad._core;
    }
    const corners = [[-chx, -chy], [chx, -chy], [chx, chy], [-chx, chy]];
    const pts = corners.map(([lx, ly]) => [pad.x + lx * cs - ly * sn, pad.y + lx * sn + ly * cs]);
    pad._core = { kind: 'poly', ring: { pts, bbox: bboxOfPoints(pts) }, r };
    return pad._core;
  }

  function pointToRingDist(px, py, ring) {
    if (pointInRing(px, py, ring)) return 0;
    const pts = ring.pts;
    let bestSq = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const dSq = pointToSegDistSq(px, py, pts[j][0], pts[j][1], pts[i][0], pts[i][1]);
      if (dSq < bestSq) bestSq = dSq;
    }
    return Math.sqrt(bestSq);
  }

  function segToRingDist(ax, ay, bx, by, ring) {
    if (pointInRing(ax, ay, ring) || pointInRing(bx, by, ring)) return 0;
    const pts = ring.pts;
    let best = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const d = segSegDist(ax, ay, bx, by, pts[j][0], pts[j][1], pts[i][0], pts[i][1]);
      if (d === 0) return 0;
      if (d < best) best = d;
    }
    return best;
  }

  function ringToRingDist(r1, r2) {
    const p1 = r1.pts, p2 = r2.pts;
    for (let i = 0; i < p1.length; i++) if (pointInRing(p1[i][0], p1[i][1], r2)) return 0;
    for (let i = 0; i < p2.length; i++) if (pointInRing(p2[i][0], p2[i][1], r1)) return 0;
    let best = Infinity;
    for (let i = 0, j = p1.length - 1; i < p1.length; j = i++) {
      const ax = p1[j][0], ay = p1[j][1], bx = p1[i][0], by = p1[i][1];
      for (let k = 0, l = p2.length - 1; k < p2.length; l = k++) {
        const d = segSegDist(ax, ay, bx, by, p2[l][0], p2[l][1], p2[k][0], p2[k][1]);
        if (d === 0) return 0;
        if (d < best) best = d;
      }
    }
    return best;
  }

  function padPadDist(p1, p2) {
    const c1 = padCore(p1), c2 = padCore(p2);
    let d;
    if (c1.kind === 'point') {
      if (c2.kind === 'point') d = Math.hypot(c1.x - c2.x, c1.y - c2.y);
      else if (c2.kind === 'seg') d = pointToSegDist(c1.x, c1.y, c2.ax, c2.ay, c2.bx, c2.by);
      else d = pointToRingDist(c1.x, c1.y, c2.ring);
    } else if (c1.kind === 'seg') {
      if (c2.kind === 'point') d = pointToSegDist(c2.x, c2.y, c1.ax, c1.ay, c1.bx, c1.by);
      else if (c2.kind === 'seg') d = segSegDist(c1.ax, c1.ay, c1.bx, c1.by, c2.ax, c2.ay, c2.bx, c2.by);
      else d = segToRingDist(c1.ax, c1.ay, c1.bx, c1.by, c2.ring);
    } else {
      if (c2.kind === 'point') d = pointToRingDist(c2.x, c2.y, c1.ring);
      else if (c2.kind === 'seg') d = segToRingDist(c2.ax, c2.ay, c2.bx, c2.by, c1.ring);
      else d = ringToRingDist(c1.ring, c2.ring);
    }
    return Math.max(0, d - c1.r - c2.r);
  }

  function padNearIsland(pad, island, tol) {
    const c = padCore(pad);
    const effTol = Math.max(0, c.r + tol);
    if (c.kind === 'point') return pointNearIsland(c.x, c.y, island, effTol);
    if (c.kind === 'seg') return segNearIsland(c.ax, c.ay, c.bx, c.by, island, effTol);
    return regionsTouch({ subpaths: [c.ring], bbox: c.ring.bbox }, island, effTol);
  }

  function segHitsAABB(ax, ay, bx, by, hx, hy) {
    let t0 = 0, t1 = 1;
    const dx = bx - ax, dy = by - ay;
    const checks = [[-dx, ax + hx], [dx, hx - ax], [-dy, ay + hy], [dy, hy - ay]];
    for (let i = 0; i < 4; i++) {
      const p = checks[i][0], q = checks[i][1];
      if (Math.abs(p) <= 1e-12) {
        if (q < 0) return false;
      } else {
        const t = q / p;
        if (p < 0) {
          if (t > t1) return false;
          if (t > t0) t0 = t;
        } else {
          if (t < t0) return false;
          if (t < t1) t1 = t;
        }
      }
    }
    return t0 <= t1;
  }

  function segToAABBDist(ax, ay, bx, by, hx, hy) {
    if (hx <= 0 && hy <= 0) return pointToSegDist(0, 0, ax, ay, bx, by);
    if (segHitsAABB(ax, ay, bx, by, hx, hy)) return 0;
    const pDist = (x, y) => Math.hypot(Math.max(Math.abs(x) - hx, 0), Math.max(Math.abs(y) - hy, 0));
    let best = Math.min(pDist(ax, ay), pDist(bx, by));
    const corners = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]];
    for (let i = 0; i < 4; i++) {
      const d = pointToSegDist(corners[i][0], corners[i][1], ax, ay, bx, by);
      if (d < best) best = d;
    }
    return best;
  }

  function pointDistToPad(px, py, pad) {
    const sh = pad.shape;
    if (!sh) return Math.hypot(px - pad.x, py - pad.y);
    if (sh.padType === 'POLYGON' && sh.poly) {
      if (pointInRing(px, py, sh.poly)) return 0;
      const pts = sh.poly.pts;
      let bestSq = Infinity;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const dSq = pointToSegDistSq(px, py, pts[j][0], pts[j][1], pts[i][0], pts[i][1]);
        if (dSq < bestSq) bestSq = dSq;
      }
      return Math.sqrt(bestSq);
    }
    const dx = px - pad.x, dy = py - pad.y;
    const lx = dx * sh.cos + dy * sh.sin;
    const ly = -dx * sh.sin + dy * sh.cos;
    const hx = sh.hx, hy = sh.hy;
    if (sh.padType === 'ELLIPSE') {
      if (Math.abs(hx - hy) < 1e-4) return Math.max(0, Math.hypot(lx, ly) - hx);
      const nx = lx / hx, ny = ly / hy;
      const norm = Math.hypot(nx, ny);
      if (norm <= 1) return 0;
      const bx = (lx / norm), by = (ly / norm);
      return Math.hypot(lx - bx, ly - by);
    }
    const r = sh.padType === 'OVAL' ? Math.min(hx, hy) : Math.min(sh.radius || 0, hx, hy);
    const ix = Math.max(Math.abs(lx) - (hx - r), 0);
    const iy = Math.max(Math.abs(ly) - (hy - r), 0);
    return Math.max(0, Math.hypot(ix, iy) - r);
  }

  function segDistToPad(x1, y1, x2, y2, pad) {
    const sh = pad.shape;
    if (!sh) return pointToSegDist(pad.x, pad.y, x1, y1, x2, y2);
    if (sh.padType === 'POLYGON' && sh.poly) {
      if (pointInRing(x1, y1, sh.poly) || pointInRing(x2, y2, sh.poly)) return 0;
      const pts = sh.poly.pts;
      let best = Infinity;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const d = segSegDist(x1, y1, x2, y2, pts[j][0], pts[j][1], pts[i][0], pts[i][1]);
        if (d === 0) return 0;
        if (d < best) best = d;
      }
      return best;
    }
    const d1x = x1 - pad.x, d1y = y1 - pad.y;
    const d2x = x2 - pad.x, d2y = y2 - pad.y;
    const ax = d1x * sh.cos + d1y * sh.sin;
    const ay = -d1x * sh.sin + d1y * sh.cos;
    const bx = d2x * sh.cos + d2y * sh.sin;
    const by = -d2x * sh.sin + d2y * sh.cos;
    const hx = sh.hx, hy = sh.hy;
    if (sh.padType === 'ELLIPSE') {
      if (Math.abs(hx - hy) < 1e-4) return Math.max(0, pointToSegDist(0, 0, ax, ay, bx, by) - hx);
      const sx1 = ax / hx, sy1 = ay / hy, sx2 = bx / hx, sy2 = by / hy;
      if (pointToSegDist(0, 0, sx1, sy1, sx2, sy2) <= 1) return 0;
      const vx = sx2 - sx1, vy = sy2 - sy1, vSq = vx * vx + vy * vy;
      const t = vSq > 1e-12 ? Math.max(0, Math.min(1, -(sx1 * vx + sy1 * vy) / vSq)) : 0;
      const cx = ax + t * (bx - ax), cy = ay + t * (by - ay);
      const norm = Math.hypot(cx / hx, cy / hy);
      return Math.min(pointDistToPad(x1, y1, pad), pointDistToPad(x2, y2, pad),
        norm > 1 ? Math.hypot(cx - cx / norm, cy - cy / norm) : 0);
    }
    const r = sh.padType === 'OVAL' ? Math.min(hx, hy) : Math.min(sh.radius || 0, hx, hy);
    const chx = Math.max(0, hx - r), chy = Math.max(0, hy - r);
    const coreDist = (sh.padType === 'OVAL' && (chx > 0 || chy > 0))
      ? (chx > 0 ? segSegDist(ax, ay, bx, by, -chx, 0, chx, 0) : segSegDist(ax, ay, bx, by, 0, -chy, 0, chy))
      : segToAABBDist(ax, ay, bx, by, chx, chy);
    return Math.max(0, coreDist - r);
  }

  function padSamplePoints(pad) {
    const out = [[pad.x, pad.y]];
    const sh = pad.shape;
    if (!sh) return out;
    if (sh.padType === 'POLYGON' && sh.poly) {
      const pts = sh.poly.pts;
      for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 8))) out.push(pts[i]);
      return out;
    }
    const hx = sh.hx * 0.85, hy = sh.hy * 0.85;
    const cs = sh.cos, sn = sh.sin;
    for (const [lx, ly] of [[hx, 0], [-hx, 0], [0, hy], [0, -hy]]) {
      out.push([pad.x + lx * cs - ly * sn, pad.y + lx * sn + ly * cs]);
    }
    return out;
  }

  function makeDSU(n) {
    const parent = new Int32Array(n);
    const rank = new Uint8Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    function find(x) {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    }
    function unite(a, b) {
      let ra = find(a), rb = find(b);
      if (ra === rb) return;
      if (rank[ra] < rank[rb]) { const t = ra; ra = rb; rb = t; }
      parent[rb] = ra;
      if (rank[ra] === rank[rb]) rank[ra]++;
    }
    return { find, unite };
  }

  // Compare the whole floating component, not its first observed contact.
  // Keep the shape out of serialized reports, which already carry source rows.
  const bridgeShapes=new WeakMap();
  function bridgeShape(nodes,segs,vias,regions){
    const shapes=[],strokes=new Map(),seenArcs=new Set();
    for(const n of nodes){
      if(n.type==='via'){
        const v=vias[n.idx];
        shapes.push(['via',n.layers,v.x,v.y,v.diameter,v.holeDiameter]);
      }else if(n.type==='reg'){
        const rings=regions[n.idx].subpaths.map(p=>JSON.stringify(p.circle||p.pts)).sort();
        shapes.push([n.kind,n.layers,rings]);
      }else{
        const s=segs[n.idx],dx=s.x2-s.x1,dy=s.y2-s.y1;
        if(s.arc){
          // Compare the source circle and angular coverage, not individual chords.
          const t=s.arc;
          if(seenArcs.has(t))continue;
          seenArcs.add(t);
          const {cx,cy,r,a0,rad}=arcGeometry(t.x,t.y,t.ex,t.ey,t.angle);
          const key=JSON.stringify(['arc',s.layer,s.width,...[cx,cy,r].map(v=>Number(v.toFixed(7)))]);
          if(!strokes.has(key))strokes.set(key,[]);
          const ranges=strokes.get(key);
          const turn=360e9, unit=turn/(2*Math.PI);
          const low=Math.min(a0,a0+rad),high=Math.max(a0,a0+rad);
          const start=(Math.round(low*unit)%turn+turn)%turn;
          const end=start+Math.round(high*unit)-Math.round(low*unit);
          ranges.push([start,Math.min(turn,end)]);
          if(end>turn)ranges.push([0,end-turn]);
          continue;
        }
        // Project onto the dominant axis, grouping collinear equal-width segments.
        const vertical=Math.abs(dy)>Math.abs(dx);
        const [u,v,w,z]=vertical?[s.y1,s.y2,s.x1,s.x2]:[s.x1,s.x2,s.y1,s.y2];
        const m=u===v?0:(vertical?dx:dy)/(v-u);
        // Always evaluate the intercept at the same endpoint after reversal.
        const intercept=u<=v?w-m*u:z-m*v;
        const key=JSON.stringify([s.kind,s.layer,s.width,vertical,m,intercept]);
        if(!strokes.has(key))strokes.set(key,[]);
        strokes.get(key).push([Math.min(u,v),Math.max(u,v)]);
      }
    }
    for(const [key,ranges] of strokes){
      const merged=[];
      for(const next of ranges.sort((a,b)=>a[0]-b[0])){
        const tail=merged.at(-1);
        if(tail&&tail[1]>=next[0])tail[1]=Math.max(tail[1],next[1]);
        else merged.push(next);
      }
      shapes.push([key,merged]);
    }
    return JSON.stringify(shapes.map(x=>JSON.stringify(x)).sort());
  }

  function analyzeCopper(data) {
    const {
      points = [],
      tracks = [],
      vias = [],
      fills = [],
      pours = [],
      pouredIslands = [],
      pouredSpokes = [],
      copperLayers = [1, 2],
      nets = new Map(),
      padRecords = points.length
    } = data;

    const activeLayers = copperLayers.length ? [...new Set(copperLayers)].sort((a, b) => a - b) : [1, 2];

    // Flatten LINE + ARC + POURED spokes into segments
    const segs = [], unsupported = [...(data.unsupported || [])];
    for (const t of tracks) {
      const parts = t.angle
        ? arcToSegments(t.x, t.y, t.ex, t.ey, t.angle)
        : [[t.x, t.y, t.ex, t.ey]];
      if (!parts) {
        unsupported.push({reason:'unsupported_arc',type:'ARC',net:t.net,layer:t.layer,line:t.line});
        continue;
      }
      const circle=t.angle&&t.net?arcGeometry(t.x,t.y,t.ex,t.ey,t.angle):null;
      for (const [x1, y1, x2, y2] of parts) {
        const hw = (t.width || 0) / 2;
        segs.push({
          x1, y1, x2, y2, hw, width: t.width || 0,
          arc: t.angle && !t.net ? t : null, circle,
          layer: t.layer, net: t.net || '', line: t.line, kind: t.angle ? 'arc' : 'line',
          bbox: [Math.min(x1, x2) - hw, Math.min(y1, y2) - hw, Math.max(x1, x2) + hw, Math.max(y1, y2) + hw]
        });
      }
    }
    for (const sp of pouredSpokes) {
      const hw = (sp.width || 0) / 2;
      segs.push({
        x1: sp.x1, y1: sp.y1, x2: sp.x2, y2: sp.y2, hw, width: sp.width || 0,
        layer: sp.layer, net: sp.net || '', line: sp.line, kind: 'spoke',
        bbox: [Math.min(sp.x1, sp.x2) - hw, Math.min(sp.y1, sp.y2) - hw, Math.max(sp.x1, sp.x2) + hw, Math.max(sp.y1, sp.y2) + hw]
      });
    }

    // Regions = solid FILL + POURED fill:true islands
    const regions = [];
    for (const f of fills) regions.push(f);
    for (const isl of pouredIslands) regions.push(isl);

    const P = points.length, S = segs.length, V = vias.length, R = regions.length;
    const totalNodes = P + S + V + R;
    const dsu = makeDSU(totalNodes);

    const CELL = 100;
    const padGrid = new Map();
    const segGrid = new Map();
    const viaGrid = new Map();
    const regionGrid = new Map();
    const largeRegionsByLayer = new Map();

    const gridKey = (layer, cx, cy) => layer + ':' + cx + ':' + cy;
    function insertGrid(grid, layer, bbox, idx, maxCells = Infinity) {
      const x0 = Math.floor(bbox[0] / CELL), x1 = Math.floor(bbox[2] / CELL);
      const y0 = Math.floor(bbox[1] / CELL), y1 = Math.floor(bbox[3] / CELL);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      if (![x0,x1,y0,y1].every(Number.isSafeInteger) || (maxCells === Infinity && count > 1000000))
        throw Error('几何坐标超出可分析范围');
      if (count > maxCells) return false;
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const k = gridKey(layer, cx, cy);
          let arr = grid.get(k);
          if (!arr) { arr = []; grid.set(k, arr); }
          arr.push(idx);
        }
      }
      return true;
    }

    // Index pads (using their actual copper layers; through-hole pads span all active copper layers)
    for (let i = 0; i < P; i++) {
      const pad = points[i];
      const layers = pad.layers ?? [pad.layer];
      const padMargin = pad.shape ? Math.max(pad.shape.boundR || 0, 2) + 2 : 2;
      pad._bbox = [pad.x - padMargin, pad.y - padMargin, pad.x + padMargin, pad.y + padMargin];
      pad.copperNear = [];
      for (const l of layers) insertGrid(padGrid, l, pad._bbox, i);
    }

    // Index vias
    for (let i = 0; i < V; i++) {
      const via = vias[i];
      const vr = (via.diameter || via.holeDiameter || 12) / 2;
      via._r = vr;
      via._bbox = [via.x - vr - 1, via.y - vr - 1, via.x + vr + 1, via.y + vr + 1];
      const layers = via.layers && via.layers.length ? via.layers : activeLayers;
      for (const l of layers) insertGrid(viaGrid, l, via._bbox, i);
    }

    // Index segments
    for (let i = 0; i < S; i++) {
      const seg = segs[i];
      insertGrid(segGrid, seg.layer, seg.bbox, i);
    }

    // Index regions (small into grid, huge planes into per-layer and per-layer-net lists)
    const largeRegionsByLayerNet = new Map();
    const regionIsLarge = new Uint8Array(R);
    for (let i = 0; i < R; i++) {
      const reg = regions[i];
      const placed = insertGrid(regionGrid, reg.layer, reg.bbox, i, 48);
      if (!placed) {
        regionIsLarge[i] = 1;
        let arr = largeRegionsByLayer.get(reg.layer);
        if (!arr) { arr = []; largeRegionsByLayer.set(reg.layer, arr); }
        arr.push(i);
        if (reg.net) {
          const lnk = reg.layer + '|' + reg.net;
          let narr = largeRegionsByLayerNet.get(lnk);
          if (!narr) { narr = []; largeRegionsByLayerNet.set(lnk, narr); }
          narr.push(i);
        }
      }
    }

    const shorts = [];
    let shortsTruncated=false;
    const seenShorts = new Set();
    const addShort = (layer, netA, netB, kindA, kindB, lineA, lineB, x, y, extra = null) => {
      if (shortsTruncated) return;
      const pair = netA < netB ? netA + '|' + netB : netB + '|' + netA;
      const location = (kindA==='line' || kindB==='line') && ['line','arc'].includes(kindA) &&
        ['line','arc'].includes(kindB) && !extra?.floating
        ? ['cross',Number(x.toFixed(4)),Number(y.toFixed(4))]
        : [Math.round(x / 5),Math.round(y / 5)];
      const key = layer + '|' + pair + '|' + location.join('|')
        + (extra?.floating?'|bridge:'+extra.bridge.lines.join(','):'');
      if (seenShorts.has(key)) return;
      if (shorts.length >= 200) { shortsTruncated=true; return; }
      seenShorts.add(key);
      const item = {
        layer,
        nets: netA < netB ? [netA, netB] : [netB, netA],
        kinds: [kindA, kindB],
        lines: [lineA, lineB],
        x: Number(x.toFixed(4)),
        y: Number(y.toFixed(4))
      };
      if (extra) Object.assign(item, extra);
      shorts.push(item);
    };

    const bboxesOverlap = (a, b, pad = 0) =>
      !(a[2] + pad < b[0] || b[2] + pad < a[0] || a[3] + pad < b[1] || b[3] + pad < a[1]);

    // 1. Segment <-> Segment (same-net union + foreign-net short)
    const checkedSegPairs = new Set(),strokeHits=[];
    for (const arr of segGrid.values()) {
      const len = arr.length;
      if (len < 2) continue;
      for (let a = 0; a < len; a++) {
        const i = arr[a], s1 = segs[i];
        if (!s1.net) continue;
        for (let b = a + 1; b < len; b++) {
          const j = arr[b], s2 = segs[j];
          if (!s2.net) continue;
          if (s1.kind === 'spoke' && s2.kind === 'spoke' && s1.net === s2.net) {
            if (!bboxesOverlap(s1.bbox, s2.bbox, CONTACT_TOL)) continue;
          } else if (!bboxesOverlap(s1.bbox, s2.bbox, CONTACT_TOL)) continue;
          const lo = i < j ? i : j, hi = i < j ? j : i;
          const pk = lo * 1000003 + hi;
          if (checkedSegPairs.has(pk)) continue;
          checkedSegPairs.add(pk);
          const d = segSegDist(s1.x1, s1.y1, s1.x2, s1.y2, s2.x1, s2.y1, s2.x2, s2.y2);
          if (s1.net === s2.net) {
            if (d <= s1.hw + s2.hw + CONTACT_TOL) dsu.unite(P + i, P + j);
          } else if (s1.kind !== 'spoke' && s2.kind !== 'spoke' && d < s1.hw + s2.hw - SHORT_MARGIN) {
            if(s1.circle && s2.circle)
              addShort(s1.layer, s1.net, s2.net, s1.kind, s2.kind, s1.line, s2.line, ...segmentContact(s1,s2));
            else strokeHits.push({a:i,b:j,d});
          }
        }
      }
    }

    reportStrokeContacts(strokeHits,segs,addShort);

    // 2. Pad <-> Segment (same-net union + pad-copper conflict + foreign-net short)
    for (let i = 0; i < P; i++) {
      const pad = points[i];
      const layers = pad.layers ?? [pad.layer];
      const seenSeg = new Set();
      for (const layer of layers) {
        const x0 = Math.floor(pad._bbox[0] / CELL), x1 = Math.floor(pad._bbox[2] / CELL);
        const y0 = Math.floor(pad._bbox[1] / CELL), y1 = Math.floor(pad._bbox[3] / CELL);
        for (let cx = x0; cx <= x1; cx++) {
          for (let cy = y0; cy <= y1; cy++) {
            const arr = segGrid.get(gridKey(layer, cx, cy));
            if (!arr) continue;
            for (let k = 0; k < arr.length; k++) {
              const si = arr[k];
              if (seenSeg.has(si)) continue;
              seenSeg.add(si);
              const seg = segs[si];
              if (!seg.net) continue;
              if (!bboxesOverlap(pad._bbox, seg.bbox, CONTACT_TOL)) continue;
              let hitSame = false, hitConflict = false, hitShort = false;
              if (!pad.shape) {
                // Legacy point-only pad (synthetic fixtures without defaultPad): endpoint at centre <= 0.02
                const dEnd = Math.min(Math.hypot(seg.x1 - pad.x, seg.y1 - pad.y), Math.hypot(seg.x2 - pad.x, seg.y2 - pad.y));
                if (dEnd <= 0.02) {
                  hitSame = Boolean(pad.net && seg.net === pad.net);
                  hitConflict = Boolean(seg.net && seg.net !== pad.net);
                  if (hitConflict && seg.kind !== 'spoke') hitShort = true;
                }
              } else {
                const d = segDistToPad(seg.x1, seg.y1, seg.x2, seg.y2, pad);
                if (pad.net && seg.net === pad.net) {
                  if (d <= seg.hw + CONTACT_TOL) hitSame = true;
                } else {
                  // Physical intrusion into pad copper or trace center passing inside pad (incl. empty-net/NC pads)
                  if (d <= 0.02) {
                    hitConflict = true;
                    if (seg.kind !== 'spoke') hitShort = true;
                  } else if (seg.kind !== 'spoke' && d < seg.hw - SHORT_MARGIN) {
                    // Preserve the pad evidence for edge-only intrusions as well.
                    hitConflict = true;
                    hitShort = true;
                  }
                }
              }
              if (hitSame) {
                dsu.unite(i, P + si);
                pad.copperNear.push({ net: seg.net, line: seg.line, layer: seg.layer, kind: seg.kind });
              } else if (hitConflict) {
                pad.copperNear.push({ net: seg.net, line: seg.line, layer: seg.layer, kind: seg.kind });
              }
              if (hitShort && seg.net && seg.net !== pad.net) {
                addShort(seg.layer, pad.net || ('NC:' + pad.pin), seg.net, 'pad:' + pad.pin, seg.kind, pad.line, seg.line, pad.x, pad.y);
              }
            }
          }
        }
      }
    }

    // 3. Via <-> Segment & Via <-> Pad & Via <-> Via
    for (let i = 0; i < V; i++) {
      const via = vias[i];
      if (!via.net) continue;
      const layers = via.layers && via.layers.length ? via.layers : activeLayers;
      const seenSeg = new Set(), seenPad = new Set(), seenVia = new Set();
      for (const layer of layers) {
        const x0 = Math.floor(via._bbox[0] / CELL), x1 = Math.floor(via._bbox[2] / CELL);
        const y0 = Math.floor(via._bbox[1] / CELL), y1 = Math.floor(via._bbox[3] / CELL);
        for (let cx = x0; cx <= x1; cx++) {
          for (let cy = y0; cy <= y1; cy++) {
            const k = gridKey(layer, cx, cy);
            const sArr = segGrid.get(k);
            if (sArr) {
              for (let m = 0; m < sArr.length; m++) {
                const si = sArr[m];
                if (seenSeg.has(si)) continue;
                seenSeg.add(si);
                const seg = segs[si];
                if (!seg.net || !bboxesOverlap(via._bbox, seg.bbox, CONTACT_TOL)) continue;
                const d = pointToSegDist(via.x, via.y, seg.x1, seg.y1, seg.x2, seg.y2);
                if (seg.net === via.net) {
                  if (d <= via._r + seg.hw + CONTACT_TOL) dsu.unite(P + S + i, P + si);
                } else if (seg.kind !== 'spoke' && d < via._r + seg.hw - SHORT_MARGIN) {
                  addShort(seg.layer, via.net, seg.net, 'via', seg.kind, via.line, seg.line, via.x, via.y);
                }
              }
            }
            const pArr = padGrid.get(k);
            if (pArr) {
              for (let m = 0; m < pArr.length; m++) {
                const pi = pArr[m];
                if (seenPad.has(pi)) continue;
                seenPad.add(pi);
                const pad = points[pi];
                if (!pad.shape || !bboxesOverlap(via._bbox, pad._bbox, CONTACT_TOL)) continue;
                const d = pointDistToPad(via.x, via.y, pad);
                if (pad.net && pad.net === via.net) {
                  if (d <= via._r + CONTACT_TOL) {
                    dsu.unite(P + S + i, pi);
                    pad.copperNear.push({ net: via.net, line: via.line, layer, kind: 'via' });
                  }
                } else if (d <= 0.02 || d < via._r - SHORT_MARGIN) {
                  pad.copperNear.push({ net: via.net, line: via.line, layer, kind: 'via' });
                  addShort(layer, pad.net || ('NC:' + pad.pin), via.net, 'pad:' + pad.pin, 'via', pad.line, via.line, via.x, via.y);
                }
              }
            }
            const vArr = viaGrid.get(k);
            if (vArr) {
              for (let m = 0; m < vArr.length; m++) {
                const vj = vArr[m];
                if (vj <= i || seenVia.has(vj)) continue;
                seenVia.add(vj);
                const other = vias[vj];
                if (!other.net) continue;
                const d = Math.hypot(via.x - other.x, via.y - other.y);
                if (via.net === other.net) {
                  if (d <= via._r + other._r + CONTACT_TOL) dsu.unite(P + S + i, P + S + vj);
                } else if (d < via._r + other._r - SHORT_MARGIN) {
                  addShort(layer, via.net, other.net, 'via', 'via', via.line, other.line, (via.x + other.x) / 2, (via.y + other.y) / 2);
                }
              }
            }
          }
        }
      }
    }

    // 4. Regions (FILL + POURED fill:true islands) <-> Pads, Vias, and Segments (including thermal spokes!)
    const candidateRegions = (layer, bbox, onlyNet = null) => {
      const set = new Set();
      const large = onlyNet ? largeRegionsByLayerNet.get(layer + '|' + onlyNet) : largeRegionsByLayer.get(layer);
      if (large) for (let i = 0; i < large.length; i++) set.add(large[i]);
      const x0 = Math.floor(bbox[0] / CELL), x1 = Math.floor(bbox[2] / CELL);
      const y0 = Math.floor(bbox[1] / CELL), y1 = Math.floor(bbox[3] / CELL);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const arr = regionGrid.get(gridKey(layer, cx, cy));
          if (arr) for (let m = 0; m < arr.length; m++) {
            const ri = arr[m];
            if (!onlyNet || regions[ri].net === onlyNet) set.add(ri);
          }
        }
      }
      return set;
    };

    if (R > 0) {
      // Pads <-> Regions (same-net union + foreign/NC pad intrusion)
      for (let i = 0; i < P; i++) {
        const pad = points[i];
        if (!pad.shape) continue;
        const layers = pad.layers ?? [pad.layer];
        for (const layer of layers) {
          for (const ri of candidateRegions(layer, pad._bbox)) {
            const reg = regions[ri];
            if (!reg.net || !bboxesOverlap(pad._bbox, reg.bbox, CONTACT_TOL)) continue;
            if (pad.net && reg.net === pad.net) {
              if (padNearIsland(pad, reg, CONTACT_TOL)) {
                dsu.unite(i, P + S + V + ri);
                pad.copperNear.push({ net: reg.net, line: reg.line, layer, kind: reg.kind });
              }
            } else {
              if (padNearIsland(pad, reg, 0)) {
                pad.copperNear.push({ net: reg.net, line: reg.line, layer, kind: reg.kind });
                addShort(layer, pad.net || ('NC:' + pad.pin), reg.net, 'pad:' + pad.pin, reg.kind, pad.line, reg.line, pad.x, pad.y);
              }
            }
          }
        }
      }
      // Vias <-> Regions (same-net union + foreign-net short)
      for (let i = 0; i < V; i++) {
        const via = vias[i];
        if (!via.net) continue;
        const layers = via.layers && via.layers.length ? via.layers : activeLayers;
        const sameTol = via._r + CONTACT_TOL;
        const shortTol = Math.max(0, via._r - SHORT_MARGIN);
        for (const layer of layers) {
          for (const ri of candidateRegions(layer, via._bbox)) {
            const reg = regions[ri];
            if (!reg.net) continue;
            if (reg.net === via.net) {
              if (dsu.find(P + S + i) === dsu.find(P + S + V + ri)) continue;
              if (!bboxesOverlap(via._bbox, reg.bbox, CONTACT_TOL)) continue;
              if (pointNearIsland(via.x, via.y, reg, sameTol)) {
                dsu.unite(P + S + i, P + S + V + ri);
              }
            } else {
              if (!bboxesOverlap(via._bbox, reg.bbox, 0)) continue;
              if (pointNearIsland(via.x, via.y, reg, shortTol)) {
                addShort(layer, via.net, reg.net, 'via', reg.kind, via.line, reg.line, via.x, via.y);
              }
            }
          }
        }
      }
      // Segments (incl. thermal spokes) <-> Regions (same-net exact union + foreign-net short)
      for (let i = 0; i < S; i++) {
        const seg = segs[i];
        if (!seg.net) continue;
        const sameTol = seg.hw + CONTACT_TOL;
        const shortTol = Math.max(0, seg.hw - SHORT_MARGIN);
        const qBox = [seg.bbox[0] - CONTACT_TOL, seg.bbox[1] - CONTACT_TOL, seg.bbox[2] + CONTACT_TOL, seg.bbox[3] + CONTACT_TOL];
        const cands = seg.kind === 'spoke'
          ? candidateRegions(seg.layer, qBox, seg.net)
          : candidateRegions(seg.layer, qBox);
        for (const ri of cands) {
          const reg = regions[ri];
          if (!reg.net) continue;
          if (reg.net === seg.net) {
            if (dsu.find(P + i) === dsu.find(P + S + V + ri)) continue;
            if (!bboxesOverlap(seg.bbox, reg.bbox, CONTACT_TOL)) continue;
            if (segNearIsland(seg.x1, seg.y1, seg.x2, seg.y2, reg, sameTol)) {
              dsu.unite(P + i, P + S + V + ri);
            }
          } else if (seg.kind !== 'spoke') {
            if (!bboxesOverlap(seg.bbox, reg.bbox, 0)) continue;
            if (segNearIsland(seg.x1, seg.y1, seg.x2, seg.y2, reg, shortTol)) {
              const mx = (seg.x1 + seg.x2) / 2, my = (seg.y1 + seg.y2) / 2;
              const sx = pointInIsland(seg.x1, seg.y1, reg) ? seg.x1 : (pointInIsland(seg.x2, seg.y2, reg) ? seg.x2 : Math.max(reg.bbox[0], Math.min(reg.bbox[2], mx)));
              const sy = pointInIsland(seg.x1, seg.y1, reg) ? seg.y1 : (pointInIsland(seg.x2, seg.y2, reg) ? seg.y2 : Math.max(reg.bbox[1], Math.min(reg.bbox[3], my)));
              addShort(seg.layer, seg.net, reg.net, seg.kind, reg.kind, seg.line, reg.line, sx, sy);
            }
          }
        }
      }
      // Same-layer Region <-> Region: same-net exact union + foreign-net solid FILL overlap short
      const checkedRegPairs = new Set();
      for (let i = 0; i < R; i++) {
        if (regionIsLarge[i]) continue;
        const r1 = regions[i];
        if (!r1.net) continue;
        const qBox = [r1.bbox[0] - CONTACT_TOL, r1.bbox[1] - CONTACT_TOL, r1.bbox[2] + CONTACT_TOL, r1.bbox[3] + CONTACT_TOL];
        const cands = r1.kind === 'fill'
          ? candidateRegions(r1.layer, qBox)
          : candidateRegions(r1.layer, qBox, r1.net);
        for (const j of cands) {
          if (j === i) continue;
          const lo = i < j ? i : j, hi = i < j ? j : i;
          const pk = lo * 1000003 + hi;
          if (checkedRegPairs.has(pk)) continue;
          checkedRegPairs.add(pk);
          const r2 = regions[j];
          if (!r2.net) continue;
          if (r1.net === r2.net) {
            if (dsu.find(P + S + V + i) === dsu.find(P + S + V + j)) continue;
            if (regionsTouch(r1, r2, CONTACT_TOL)) {
              dsu.unite(P + S + V + i, P + S + V + j);
            }
          } else if (r1.kind === 'fill' || r2.kind === 'fill') {
            if (regionsTouch(r1, r2, 0)) {
              const cx = (Math.max(r1.bbox[0], r2.bbox[0]) + Math.min(r1.bbox[2], r2.bbox[2])) / 2;
              const cy = (Math.max(r1.bbox[1], r2.bbox[1]) + Math.min(r1.bbox[3], r2.bbox[3])) / 2;
              addShort(r1.layer, r1.net, r2.net, r1.kind, r2.kind, r1.line, r2.line, cx, cy);
            }
          }
        }
      }
      for (const arr of largeRegionsByLayer.values()) {
        for (let a = 0; a < arr.length; a++) {
          const i = arr[a], r1 = regions[i];
          if (!r1.net) continue;
          for (let b = a + 1; b < arr.length; b++) {
            const j = arr[b], r2 = regions[j];
            if (!r2.net) continue;
            if (r1.net === r2.net) {
              if (dsu.find(P + S + V + i) === dsu.find(P + S + V + j)) continue;
              if (regionsTouch(r1, r2, CONTACT_TOL)) {
                dsu.unite(P + S + V + i, P + S + V + j);
              }
            } else if (r1.kind === 'fill' || r2.kind === 'fill') {
              if (regionsTouch(r1, r2, 0)) {
                const cx = (Math.max(r1.bbox[0], r2.bbox[0]) + Math.min(r1.bbox[2], r2.bbox[2])) / 2;
                const cy = (Math.max(r1.bbox[1], r2.bbox[1]) + Math.min(r1.bbox[3], r2.bbox[3])) / 2;
                addShort(r1.layer, r1.net, r2.net, r1.kind, r2.kind, r1.line, r2.line, cx, cy);
              }
            }
          }
        }
      }
    }

    // 5. Pad-to-pad contact. Bounds only reject candidates. Compare the modelled shapes.
    const checkedPadPairs = new Set();
    for (const [cell,arr] of padGrid) {
      if (arr.length < 2) continue;
      for (let a = 0; a < arr.length; a++) {
        const i = arr[a], p1 = points[i];
        if (!p1.shape) continue;
        for (let b = a + 1; b < arr.length; b++) {
          const j = arr[b], p2 = points[j];
          if (!p2.shape || (!p1.net && !p2.net)) continue;
          const lo = i < j ? i : j, hi = i < j ? j : i;
          const pk = lo * P + hi;
          if (checkedPadPairs.has(pk)) continue;
          checkedPadPairs.add(pk);
          if (dsu.find(i) === dsu.find(j)) continue;
          if (!bboxesOverlap(p1._bbox, p2._bbox, CONTACT_TOL)) continue;
          if (Math.hypot(p1.x - p2.x, p1.y - p2.y) > (p1.shape.boundR || 0) + (p2.shape.boundR || 0) + CONTACT_TOL) continue;
          const distance = padPadDist(p1, p2);
          if (p1.net === p2.net) {
            if (distance <= CONTACT_TOL) dsu.unite(i, j);
          } else if (distance <= EPS) {
            const layer = Number(cell.split(':')[0]);
            if (p2.net) p1.copperNear.push({net:p2.net,line:p2.line,layer,kind:'pad',pin:p2.pin,ref:p2.ref});
            if (p1.net) p2.copperNear.push({net:p1.net,line:p1.line,layer,kind:'pad',pin:p1.pin,ref:p1.ref});
            addShort(layer, p1.net || 'NC:'+p1.pin, p2.net || 'NC:'+p2.pin, 'pad:'+p1.pin,
              'pad:'+p2.pin, p1.line, p2.line, (p1.x+p2.x)/2, (p1.y+p2.y)/2);
          }
        }
      }
    }

    // 6. Unnamed (floating) copper primitives: build physical floating islands without sharing empty net names,
    //    then report any floating island (single primitive or multi-hop bridge) that bridges >= 2 distinct named nets
    //    (or bridges a named net to an unconnected NC pad).
    const floatSegIdx = new Map();
    const floatViaIdx = new Map();
    const floatRegIdx = new Map();
    const floatNodes = []; // { type: 'seg'|'via'|'reg', idx, kind, line, layers }
    for (let i = 0; i < S; i++) {
      if (!segs[i].net && segs[i].kind !== 'spoke') {
        floatSegIdx.set(i, floatNodes.length);
        floatNodes.push({ type: 'seg', idx: i, kind: segs[i].kind, line: segs[i].line, layers: [segs[i].layer] });
      }
    }
    for (let i = 0; i < V; i++) {
      if (!vias[i].net) {
        const layers = vias[i].layers && vias[i].layers.length ? vias[i].layers : activeLayers;
        floatViaIdx.set(i, floatNodes.length);
        floatNodes.push({ type: 'via', idx: i, kind: 'via', line: vias[i].line, layers });
      }
    }
    for (let i = 0; i < R; i++) {
      if (!regions[i].net) {
        floatRegIdx.set(i, floatNodes.length);
        floatNodes.push({ type: 'reg', idx: i, kind: regions[i].kind, line: regions[i].line, layers: [regions[i].layer] });
      }
    }

    if (floatNodes.length > 0) {
      const F = floatNodes.length;
      const fDsu = makeDSU(F);
      const floatNamedHits = Array.from({ length: F }, () => []);
      const floatNcPadHits = Array.from({ length: F }, () => []);

      const queryGrid = (grid, layer, bbox) => {
        const out = new Set();
        const x0 = Math.floor(bbox[0] / CELL), x1 = Math.floor(bbox[2] / CELL);
        const y0 = Math.floor(bbox[1] / CELL), y1 = Math.floor(bbox[3] / CELL);
        for (let cx = x0; cx <= x1; cx++) {
          for (let cy = y0; cy <= y1; cy++) {
            const arr = grid.get(gridKey(layer, cx, cy));
            if (arr) for (let m = 0; m < arr.length; m++) out.add(arr[m]);
          }
        }
        return out;
      };

      const recordNamedHit = (fi, hit) => {
        floatNamedHits[fi].push(hit);
      };

      const segRegPoint = (seg, reg) => {
        const mx = (seg.x1 + seg.x2) / 2, my = (seg.y1 + seg.y2) / 2;
        return [
          pointInIsland(seg.x1, seg.y1, reg) ? seg.x1 : (pointInIsland(seg.x2, seg.y2, reg) ? seg.x2 : Math.max(reg.bbox[0], Math.min(reg.bbox[2], mx))),
          pointInIsland(seg.x1, seg.y1, reg) ? seg.y1 : (pointInIsland(seg.x2, seg.y2, reg) ? seg.y2 : Math.max(reg.bbox[1], Math.min(reg.bbox[3], my)))
        ];
      };

      for (let fi = 0; fi < F; fi++) {
        const fn = floatNodes[fi];
        if (fn.type === 'seg') {
          const s1 = segs[fn.idx];
          const qBox = [s1.bbox[0] - CONTACT_TOL, s1.bbox[1] - CONTACT_TOL, s1.bbox[2] + CONTACT_TOL, s1.bbox[3] + CONTACT_TOL];
          for (const si of queryGrid(segGrid, s1.layer, qBox)) {
            if (si === fn.idx) continue;
            const s2 = segs[si];
            if (s2.kind === 'spoke' || !bboxesOverlap(s1.bbox, s2.bbox, CONTACT_TOL)) continue;
            const d = segSegDist(s1.x1, s1.y1, s1.x2, s1.y2, s2.x1, s2.y1, s2.x2, s2.y2);
            if (!s2.net) {
              const fj = floatSegIdx.get(si);
              if (fj !== undefined && fj > fi && d <= s1.hw + s2.hw + CONTACT_TOL) fDsu.unite(fi, fj);
            } else {
              const thresh = s1.hw + s2.hw > SHORT_MARGIN ? s1.hw + s2.hw - SHORT_MARGIN : EPS;
              if (d < thresh || (thresh === EPS && d <= EPS)) {
                const [x,y]=segmentContact(s1,s2);
                recordNamedHit(fi, {net:s2.net,kind:s2.kind,line:s2.line,layer:s1.layer,x,y});
              }
            }
          }
          for (const vi of queryGrid(viaGrid, s1.layer, qBox)) {
            const via = vias[vi];
            if (!bboxesOverlap(s1.bbox, via._bbox, CONTACT_TOL)) continue;
            const d = pointToSegDist(via.x, via.y, s1.x1, s1.y1, s1.x2, s1.y2);
            if (!via.net) {
              const fj = floatViaIdx.get(vi);
              if (fj !== undefined && d <= via._r + s1.hw + CONTACT_TOL) fDsu.unite(fi, fj);
            } else if (d < via._r + s1.hw - SHORT_MARGIN) {
              recordNamedHit(fi, { net: via.net, kind: 'via', line: via.line, layer: s1.layer, x: via.x, y: via.y });
            }
          }
          for (const pi of queryGrid(padGrid, s1.layer, qBox)) {
            const pad = points[pi];
            if (!bboxesOverlap(s1.bbox, pad._bbox, CONTACT_TOL)) continue;
            const hit = !pad.shape
              ? Math.min(Math.hypot(s1.x1 - pad.x, s1.y1 - pad.y), Math.hypot(s1.x2 - pad.x, s1.y2 - pad.y)) <= 0.02
              : (() => { const d = segDistToPad(s1.x1, s1.y1, s1.x2, s1.y2, pad); return d <= 0.02 || d < s1.hw - SHORT_MARGIN; })();
            if (!hit) continue;
            if (pad.net) {
              recordNamedHit(fi, { net: pad.net, kind: 'pad:' + pad.pin, line: pad.line, layer: s1.layer, x: pad.x, y: pad.y });
            } else {
              floatNcPadHits[fi].push({ pad, layer: s1.layer });
            }
          }
          if (R > 0) {
            const shortTol = Math.max(0, s1.hw - SHORT_MARGIN);
            for (const ri of candidateRegions(s1.layer, qBox)) {
              const reg = regions[ri];
              if (!bboxesOverlap(s1.bbox, reg.bbox, CONTACT_TOL)) continue;
              if (!reg.net) {
                const fj = floatRegIdx.get(ri);
                if (fj !== undefined && segNearIsland(s1.x1, s1.y1, s1.x2, s1.y2, reg, s1.hw + CONTACT_TOL)) fDsu.unite(fi, fj);
              } else if (segNearIsland(s1.x1, s1.y1, s1.x2, s1.y2, reg, shortTol)) {
                const [sx, sy] = segRegPoint(s1, reg);
                recordNamedHit(fi, { net: reg.net, kind: reg.kind, line: reg.line, layer: s1.layer, x: sx, y: sy });
              }
            }
          }
        } else if (fn.type === 'via') {
          const v1 = vias[fn.idx];
          const seenS = new Set(), seenV = new Set(), seenP = new Set(), seenR = new Set();
          for (const layer of fn.layers) {
            for (const si of queryGrid(segGrid, layer, v1._bbox)) {
              const keyS = layer + ':' + si;
              if (seenS.has(keyS)) continue;
              seenS.add(keyS);
              const seg = segs[si];
              if (seg.kind === 'spoke' || !bboxesOverlap(v1._bbox, seg.bbox, CONTACT_TOL)) continue;
              const d = pointToSegDist(v1.x, v1.y, seg.x1, seg.y1, seg.x2, seg.y2);
              if (!seg.net) {
                const fj = floatSegIdx.get(si);
                if (fj !== undefined && d <= v1._r + seg.hw + CONTACT_TOL) fDsu.unite(fi, fj);
              } else if (d < v1._r + seg.hw - SHORT_MARGIN) {
                recordNamedHit(fi, { net: seg.net, kind: seg.kind, line: seg.line, layer, x: v1.x, y: v1.y });
              }
            }
            for (const vj of queryGrid(viaGrid, layer, v1._bbox)) {
              if (vj === fn.idx || seenV.has(vj)) continue;
              seenV.add(vj);
              const v2 = vias[vj];
              const d = Math.hypot(v1.x - v2.x, v1.y - v2.y);
              if (!v2.net) {
                const fj = floatViaIdx.get(vj);
                if (fj !== undefined && fj > fi && d <= v1._r + v2._r + CONTACT_TOL) fDsu.unite(fi, fj);
              } else if (d < v1._r + v2._r - SHORT_MARGIN) {
                recordNamedHit(fi, { net: v2.net, kind: 'via', line: v2.line, layer, x: (v1.x + v2.x) / 2, y: (v1.y + v2.y) / 2 });
              }
            }
            for (const pi of queryGrid(padGrid, layer, v1._bbox)) {
              const keyP = layer + ':' + pi;
              if (seenP.has(keyP)) continue;
              seenP.add(keyP);
              const pad = points[pi];
              if (!bboxesOverlap(v1._bbox, pad._bbox, CONTACT_TOL)) continue;
              const d = pad.shape ? pointDistToPad(v1.x, v1.y, pad) : Math.hypot(v1.x - pad.x, v1.y - pad.y);
              if (d <= 0.02 || d < v1._r - SHORT_MARGIN) {
                if (pad.net) {
                  recordNamedHit(fi, { net: pad.net, kind: 'pad:' + pad.pin, line: pad.line, layer, x: v1.x, y: v1.y });
                } else {
                  floatNcPadHits[fi].push({ pad, layer });
                }
              }
            }
            if (R > 0) {
              const shortTol = Math.max(0, v1._r - SHORT_MARGIN);
              for (const ri of candidateRegions(layer, v1._bbox)) {
                const keyR = layer + ':' + ri;
                if (seenR.has(keyR)) continue;
                seenR.add(keyR);
                const reg = regions[ri];
                if (!bboxesOverlap(v1._bbox, reg.bbox, CONTACT_TOL)) continue;
                if (!reg.net) {
                  const fj = floatRegIdx.get(ri);
                  if (fj !== undefined && pointNearIsland(v1.x, v1.y, reg, v1._r + CONTACT_TOL)) fDsu.unite(fi, fj);
                } else if (pointNearIsland(v1.x, v1.y, reg, shortTol)) {
                  recordNamedHit(fi, { net: reg.net, kind: reg.kind, line: reg.line, layer, x: v1.x, y: v1.y });
                }
              }
            }
          }
        } else {
          // Floating region (solid FILL or unnamed POURED island)
          const r1 = regions[fn.idx];
          const isLarge = regionIsLarge[fn.idx] === 1;
          const qBox = [r1.bbox[0] - CONTACT_TOL, r1.bbox[1] - CONTACT_TOL, r1.bbox[2] + CONTACT_TOL, r1.bbox[3] + CONTACT_TOL];
          const segCands = isLarge ? null : queryGrid(segGrid, r1.layer, qBox);
          const checkSeg = si => {
            const seg = segs[si];
            if (seg.layer !== r1.layer || seg.kind === 'spoke' || !bboxesOverlap(seg.bbox, r1.bbox, CONTACT_TOL)) return;
            if (!seg.net) {
              const fj = floatSegIdx.get(si);
              if (fj !== undefined && segNearIsland(seg.x1, seg.y1, seg.x2, seg.y2, r1, seg.hw + CONTACT_TOL)) fDsu.unite(fi, fj);
            } else if (segNearIsland(seg.x1, seg.y1, seg.x2, seg.y2, r1, Math.max(0, seg.hw - SHORT_MARGIN))) {
              const [sx, sy] = segRegPoint(seg, r1);
              recordNamedHit(fi, { net: seg.net, kind: seg.kind, line: seg.line, layer: r1.layer, x: sx, y: sy });
            }
          };
          if (segCands) { for (const si of segCands) checkSeg(si); }
          else { for (let si = 0; si < S; si++) checkSeg(si); }

          const viaCands = isLarge ? null : queryGrid(viaGrid, r1.layer, qBox);
          const checkVia = vi => {
            const via = vias[vi];
            const vLayers = via.layers && via.layers.length ? via.layers : activeLayers;
            if (!vLayers.includes(r1.layer) || !bboxesOverlap(via._bbox, r1.bbox, CONTACT_TOL)) return;
            if (!via.net) {
              const fj = floatViaIdx.get(vi);
              if (fj !== undefined && pointNearIsland(via.x, via.y, r1, via._r + CONTACT_TOL)) fDsu.unite(fi, fj);
            } else if (pointNearIsland(via.x, via.y, r1, Math.max(0, via._r - SHORT_MARGIN))) {
              recordNamedHit(fi, { net: via.net, kind: 'via', line: via.line, layer: r1.layer, x: via.x, y: via.y });
            }
          };
          if (viaCands) { for (const vi of viaCands) checkVia(vi); }
          else { for (let vi = 0; vi < V; vi++) checkVia(vi); }

          const padCands = isLarge ? null : queryGrid(padGrid, r1.layer, qBox);
          const checkPad = pi => {
            const pad = points[pi];
            const pLayers = pad.layers ?? [pad.layer];
            if (!pLayers.includes(r1.layer) || !bboxesOverlap(pad._bbox, r1.bbox, CONTACT_TOL)) return;
            const hit = pad.shape ? padNearIsland(pad, r1, 0) : pointInIsland(pad.x, pad.y, r1);
            if (!hit) return;
            if (pad.net) {
              recordNamedHit(fi, { net: pad.net, kind: 'pad:' + pad.pin, line: pad.line, layer: r1.layer, x: pad.x, y: pad.y });
            } else {
              floatNcPadHits[fi].push({ pad, layer: r1.layer });
            }
          };
          if (padCands) { for (const pi of padCands) checkPad(pi); }
          else { for (let pi = 0; pi < P; pi++) checkPad(pi); }

          const regCands = isLarge ? null : candidateRegions(r1.layer, qBox);
          const checkReg = rj => {
            if (rj === fn.idx) return;
            const r2 = regions[rj];
            if (r2.layer !== r1.layer || !bboxesOverlap(r1.bbox, r2.bbox, CONTACT_TOL)) return;
            if (!r2.net) {
              const fj = floatRegIdx.get(rj);
              if (fj !== undefined && fj > fi && regionsTouch(r1, r2, CONTACT_TOL)) fDsu.unite(fi, fj);
            } else if (regionsTouch(r1, r2, 0)) {
              const cx = (Math.max(r1.bbox[0], r2.bbox[0]) + Math.min(r1.bbox[2], r2.bbox[2])) / 2;
              const cy = (Math.max(r1.bbox[1], r2.bbox[1]) + Math.min(r1.bbox[3], r2.bbox[3])) / 2;
              recordNamedHit(fi, { net: r2.net, kind: r2.kind, line: r2.line, layer: r1.layer, x: cx, y: cy });
            }
          };
          if (regCands) { for (const rj of regCands) checkReg(rj); }
          else { for (let rj = 0; rj < R; rj++) checkReg(rj); }
        }
      }

      // Group floating primitives by connected component and emit shorts for cross-net bridges
      const compMap = new Map();
      for (let fi = 0; fi < F; fi++) {
        const root = fDsu.find(fi);
        let comp = compMap.get(root);
        if (!comp) {
          comp = { nodes: [], namedByNet: new Map(), ncPads: new Map(), contacts:new Set() };
          compMap.set(root, comp);
        }
        comp.nodes.push(floatNodes[fi]);
        for (const h of floatNamedHits[fi]) {
          comp.contacts.add(JSON.stringify([h.layer,h.kind]));
          if (!comp.namedByNet.has(h.net)) comp.namedByNet.set(h.net, h);
        }
        for (const nc of floatNcPadHits[fi]) {
          if (!comp.ncPads.has(nc.pad.pin)) comp.ncPads.set(nc.pad.pin, nc);
        }
      }

      for (const comp of compMap.values()) {
        const touchedNets = [...comp.namedByNet.keys()].sort();
        if (!touchedNets.length) continue;
        const bridgeLines = [...new Set(comp.nodes.map(n => n.line))].sort((a, b) => a - b);
        const bridgeKinds = [...new Set(comp.nodes.map(n => n.kind))].sort();
        const bridgeLayers = [...new Set(comp.nodes.flatMap(n => n.layers))].sort((a, b) => a - b);
        const bridgeInfo = { kinds: bridgeKinds, lines: bridgeLines, layers: bridgeLayers };
        if(touchedNets.length>1 || comp.ncPads.size)
          bridgeShapes.set(bridgeInfo,[bridgeShape(comp.nodes,segs,vias,regions),[...comp.contacts].sort()]);
        const floatKindTags = bridgeKinds.map(k => 'floating:' + k);

        // Cross-net bridge between >= 2 distinct named nets
        for (let a = 0; a < touchedNets.length; a++) {
          const netA = touchedNets[a], hA = comp.namedByNet.get(netA);
          for (let b = a + 1; b < touchedNets.length; b++) {
            const netB = touchedNets[b], hB = comp.namedByNet.get(netB);
            const layer = hA.layer === hB.layer ? hA.layer : Math.min(hA.layer, hB.layer);
            const sx = (hA.x + hB.x) / 2, sy = (hA.y + hB.y) / 2;
            addShort(layer, netA, netB, hA.kind, hB.kind, hA.line, hB.line, sx, sy, {
              kinds: [hA.kind, hB.kind, ...floatKindTags],
              lines: [hA.line, hB.line, ...bridgeLines],
              floating: true,
              bridge: bridgeInfo
            });
          }
        }

        // Named net bridged to an unconnected (NC) pad through floating copper
        for (const { pad, layer } of comp.ncPads.values()) {
          for (const netA of touchedNets) {
            const hA = comp.namedByNet.get(netA);
            pad.copperNear.push({ net: netA, line: bridgeLines[0], layer, kind: 'floating:' + bridgeKinds[0] });
            addShort(layer, netA, 'NC:' + pad.pin, hA.kind, 'pad:' + pad.pin, hA.line, pad.line, pad.x, pad.y, {
              kinds: [hA.kind, 'pad:' + pad.pin, ...floatKindTags],
              lines: [hA.line, pad.line, ...bridgeLines],
              floating: true,
              bridge: bridgeInfo
            });
          }
        }
      }
    }

    // Build unpoured POUR map (pours whose id did NOT have a POURED entry)
    const unpouredByNet = new Map();
    for (const pr of pours) {
      if (!pr.net || pr.hasPoured) continue;
      let arr = unpouredByNet.get(pr.net);
      if (!arr) { arr = []; unpouredByNet.set(pr.net, arr); }
      arr.push(pr);
    }

    // Index located pads by pin
    const padsByPin = new Map();
    for (let i = 0; i < P; i++) {
      const p = points[i];
      let arr = padsByPin.get(p.pin);
      if (!arr) { arr = []; padsByPin.set(p.pin, arr); }
      arr.push(i);
    }

    // Per-net Three-State Physical Connectivity Verdict: CONNECTED | OPEN | INDETERMINATE
    const hasRouting = tracks.length > 0 || vias.length > 0 || fills.length > 0 || pouredIslands.length > 0;
    const connectedNets = [];
    const openNets = [];
    const indeterminateNets = [];
    const singlePinNets = [];
    const uncertainPads=new Map((data.unsupported||[]).filter(x=>x.reason==='non_plated_pad'&&x.net).map(x=>[x.net,x]));
    const incompleteNets = new Set((data.incompleteTracks || []).map(t => t.net));

    for (const [netName, pinList] of [...nets.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
      if (pinList.length < 2) {
        singlePinNets.push(netName);
        continue;
      }
      if(uncertainPads.has(netName)){
        indeterminateNets.push({...uncertainPads.get(netName),pinCount:pinList.length});
        continue;
      }
      if (incompleteNets.has(netName)) {
        indeterminateNets.push({net:netName, reason:'incomplete_track', pinCount:pinList.length});
        continue;
      }
      if (!hasRouting) {
        indeterminateNets.push({net: netName, reason:'unrouted', pinCount:pinList.length});
        continue;
      }
      const unlocatedPins = [];
      for (const pin of pinList) {
        if (!padsByPin.has(pin)) unlocatedPins.push(pin);
      }
      if (unlocatedPins.length) {
        indeterminateNets.push({ net: netName, reason: 'unlocated_pads', unlocatedPins, pinCount: pinList.length });
        continue;
      }
      // Note: a logical pin with multiple physical pads (e.g. USB shield 4 tabs) counts as connected if
      // all distinct logical pins are in the same copper component, OR if one logical pin's duplicate pads are linked.
      // Check logical-pin connectivity: do all logical pins share at least one copper component?
      const pinRootSets = pinList.map(pin => {
        const s = new Set();
        for (const idx of padsByPin.get(pin)) s.add(dsu.find(idx));
        return { pin, roots: s };
      });
      // Build logical-pin graph where two logical pins are connected if they share a DSU root
      const lpDsu = makeDSU(pinList.length);
      const rootToFirstPin = new Map();
      for (let pi = 0; pi < pinRootSets.length; pi++) {
        for (const r of pinRootSets[pi].roots) {
          if (rootToFirstPin.has(r)) lpDsu.unite(rootToFirstPin.get(r), pi);
          else rootToFirstPin.set(r, pi);
        }
      }
      const pinIslands = new Map();
      for (let pi = 0; pi < pinList.length; pi++) {
        const r = lpDsu.find(pi);
        let g = pinIslands.get(r);
        if (!g) { g = []; pinIslands.set(r, g); }
        const firstPad = points[padsByPin.get(pinList[pi])[0]];
        g.push({ pin: pinList[pi], x: firstPad.x, y: firstPad.y, layer: firstPad.layer });
      }
      if (pinIslands.size === 1) {
        connectedNets.push(netName);
        continue;
      }
      // Check if an unpoured POUR outline covers pads across disconnected islands -> honest INDETERMINATE
      const unpoured = unpouredByNet.get(netName);
      if (unpoured && unpoured.length) {
        let coveredIslands = 0;
        for (const island of pinIslands.values()) {
          const hit = island.some(item => {
            const pIdx = padsByPin.get(item.pin)[0];
            const pad = points[pIdx];
            const layers = pad.layers ?? [pad.layer];
            return unpoured.some(pr => layers.includes(pr.layer) && pointInIsland(pad.x, pad.y, pr));
          });
          if (hit) coveredIslands++;
        }
        if (coveredIslands >= 2) {
          indeterminateNets.push({
            net: netName,
            reason: 'unpoured_pour',
            islandCount: pinIslands.size,
            pinCount: pinList.length
          });
          continue;
        }
      }
      openNets.push({
        net: netName,
        islandCount: pinIslands.size,
        pinCount: pinList.length,
        islands: [...pinIslands.values()]
      });
    }

    // Pad-to-copper conflicts (physical copper touching pad disagrees with pad's declared net, incl. empty-net/NC pads)
    const copperConflicts = [];
    for (const p of points) {
      const bad = p.copperNear.filter(c => c.net && c.net !== p.net);
      if (bad.length) {
        const siblings = bad.filter(c => c.kind==='pad' && p.ref && c.ref===p.ref);
        p.possibleNetTie = !p.net && new Set(siblings.map(c=>c.net)).size >= 2;
        copperConflicts.push({
          pin: p.pin, ref: p.ref, x: p.x, y: p.y, layer: p.layer,
          line: p.line, net: p.net,
          near: p.near,
          copperHits: bad, possibleNetTie:p.possibleNetTie
        });
      }
    }

    const copperTouchedPads = points.filter(p => p.copperNear.length > 0).length;
    const totalMultiPin = connectedNets.length + openNets.length + indeterminateNets.length;

    return {
      hasRouting,
      layersUsed: activeLayers,
      counts: {
        locatedPads: P,
        totalPadRecords: padRecords,
        copperTouchedPads,
        segments: S,
        vias: V,
        fills: fills.length,
        pours: pours.length,
        pouredIslands: pouredIslands.length,
        pouredSpokes: pouredSpokes.length
      },
      summary: {
        multiPinNets: totalMultiPin,
        connectedNets: connectedNets.length,
        openNets: openNets.length,
        indeterminateNets: indeterminateNets.length,
        singlePinNets: singlePinNets.length,
        copperConflicts: copperConflicts.length,
        foreignShorts: shorts.length,
        ...(shortsTruncated?{shortsTruncated:true}:{})
      },
      connectedNetNames: connectedNets,
      netMembers: nets,
      opens: openNets,
      indeterminate: indeterminateNets,
      unsupported,
      conflicts: copperConflicts,
      shorts
    };
  }

  function diffCopper(beforeCopper, afterCopper) {
    if (!beforeCopper || !afterCopper) return null;
    if (beforeCopper.summary?.shortsTruncated || afterCopper.summary?.shortsTruncated) {
      return { comparable:false, reason:'short_list_truncated', newlyOpened:[], resolvedOpens:[], newShorts:[] };
    }
    if (!beforeCopper.hasRouting || !afterCopper.hasRouting) {
      return { comparable: false, reason: 'one_or_both_unrouted', newlyOpened: [], resolvedOpens: [], newShorts: [] };
    }
    // Compare by the complete pin partition when it survives an exact rename.
    // A split or merge has no unique successor, even if one branch kept the name.
    const aliases=new Map(), incomparable=[], excluded=new Set();
    if (beforeCopper.netMembers instanceof Map && afterCopper.netMembers instanceof Map) {
      const oldByPin=new Map(), newByPin=new Map();
      for (const [name,pins] of beforeCopper.netMembers) for(const p of pins)oldByPin.set(p,name);
      for (const [name,pins] of afterCopper.netMembers) for(const p of pins)newByPin.set(p,name);
      const names=(pins,index)=>[...new Set(pins.map(p=>index.get(p)).filter(Boolean))].sort();
      const origins=new Map();
      for (const [name,pins] of afterCopper.netMembers) origins.set(name,names(pins,oldByPin));
      for (const [name,pins] of beforeCopper.netMembers) {
        const next=names(pins,newByPin);
        const current=next[0];
        if (next.length!==1 || origins.get(current).length!==1) {
          excluded.add(name);
          incomparable.push({before:name,after:next,reason:next.length>1?'split':current?'merge':'removed'});
        } else if (current!==name) aliases.set(name,current);
      }
    }
    const currentName=name=>aliases.get(name)??name;
    const beforeConn = new Map((beforeCopper.connectedNetNames || []).filter(n=>!excluded.has(n)).map(n=>[currentName(n),n]));
    const afterOpenMap = new Map((afterCopper.opens || []).map(o => [o.net, o]));
    const beforeOpenSet = new Set((beforeCopper.opens || []).map(o => o.net));
    const afterConn = new Set(afterCopper.connectedNetNames || []);

    const newlyOpened = [];
    for (const [net, info] of afterOpenMap) {
      if (beforeConn.has(net)) newlyOpened.push({...info,before:beforeConn.get(net)});
    }
    const resolvedOpens = [];
    for (const net of beforeOpenSet) {
      if (!excluded.has(net) && afterConn.has(currentName(net))) resolvedOpens.push(currentName(net));
    }
    // Match one contact at a time, independent of source line numbers.
    const shortKey=(s,names)=>{
      const shape=s.floating&&bridgeShapes.get(s.bridge);
      if(shape)return JSON.stringify(['bridge',names.slice().sort(),shape]);
      return JSON.stringify([s.layer,names.slice().sort(),s.x,s.y,s.kinds.slice().sort()]);
    };
    const unmatched=new Map(),newShorts=[],existingShorts=[];
    for(const s of beforeCopper.shorts||[]){
      const k=shortKey(s,s.nets.map(currentName));
      if(!unmatched.has(k))unmatched.set(k,[]);
      unmatched.get(k).push(s);
    }
    for(const s of afterCopper.shorts||[]){
      const prior=unmatched.get(shortKey(s,s.nets))?.pop();
      if(prior)existingShorts.push(s);
      else newShorts.push(s);
    }

    return {
      comparable: true,
      incomparable,
      alignedNames:[...aliases].map(([before,after])=>({before,after})),
      existingShorts,
      removedShorts:[...unmatched.values()].flat(),
      newlyOpened,
      resolvedOpens,
      newShorts
    };
  }

  return {
    decodeSubpath,
    decodePathList,
    arcToSegments,
    pointDistToPad,
    segDistToPad,
    padPadDist,
    padNearIsland,
    segSegDist,
    pointInIsland,
    pointNearIsland,
    segNearIsland,
    regionsTouch,
    analyzeCopper,
    diffCopper
  };
})();
if (typeof module !== 'undefined') module.exports = CopperEngine;
