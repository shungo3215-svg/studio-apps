/* 正円接触パターンの「並べ方の計算」。画面（DOM）を触らない。ブラウザでは window.TangentGeom、node では module.exports。
   102_正円接触パターン の画面と、167_レイヤーグラフィックス の手順「正円接触」が同じ計算を使う。単位は mm。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TangentGeom = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var EPS = 1e-6;          // 接する・重なるの判定幅（mm）
  var MARGIN = 2;          // 自由に並べる時の版面の余白（mm）
  var MAX_CIRCLES = 4000;  // 一度に描く円の上限
  var MIN_R = 0.05;        // 隙間で小さくした結果この半径（mm）以下になる円は描かない
  var TWO_PI = Math.PI * 2;

  /* seed 付き乱数。000_kit/studio-kit.js の Studio.rng（mulberry32）と同じ数列。node には Studio が無いので写して持つ */
  function makeRng(seed) {
    var a = (seed >>> 0) || 1;
    var r = function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    r.range = function (lo, hi) { return lo + (hi - lo) * r(); };
    r.int = function (lo, hi) { return Math.floor(lo + (hi - lo + 1) * r()); };
    r.pick = function (arr) { return arr[Math.floor(r() * arr.length)]; };
    r.chance = function (p) { return r() < (p == null ? 0.5 : p); };
    r.shuffle = function (arr) {
      var a2 = arr.slice();
      for (var i = a2.length - 1; i > 0; i--) {
        var j = Math.floor(r() * (i + 1));
        var tmp = a2[i]; a2[i] = a2[j]; a2[j] = tmp;
      }
      return a2;
    };
    r.seed = a;
    return r;
  }

  var MODES = ['chain', 'orbit', 'apollonian', 'cluster', 'hex', 'square', 'rings', 'steiner', 'gasket', 'doyle'];
  var FREE_MODES = ['chain', 'orbit', 'apollonian', 'cluster'];
  var GSIZES = ['same', 'pow2'];
  var FORMS4 = ['circle', 'ring', 'half', 'quarter', 'rhalf', 'rquarter'];   // 混ぜる形の並び（mxC mxR mxH mxQ mxRH mxRQ の順。後ろに足すだけ＝今までの選び方は変わらない）
  var GSHAPES = ['smooth', 'step'];
  var GROTS = ['shape', 'r90', 'free'];
  var TCOLS = ['same', 'next'];
  var CORDERS = ['order', 'rand', 'dist', 'lr', 'tb', 'size'];
  var SWMODES = ['same', 'rel'];
  var BLENDS = ['normal', 'multiply'];
  var SPOSS = ['rand', 'in', 'out', 'lr', 'tb'];
  var PAGES = ['auto', 'a4p', 'a4l', 'a3p', 'a3l', 'free'];
  var FFITS = ['inside', 'cell'];
  var FRESTS = ['none', 'next', 'turn'];
  var ALIGNS = ['fit', 'tl', 'tr', 'bl', 'br'];   // 版面いっぱい×隙間マイナスの合わせる所: 四辺／左上／右上／左下／右下

  /* パラメータの既定値（= パネルの初期値）。最初の形（INIT-01）は hex・円・1段・基準の直径40 mm */
  var DEF = {
    mode: 'hex', seed: Math.floor(Math.random() * 1e9),
    n: 40, size: 'same', d0: 40, kmax: 3, v: 0.6, touch: 1, snap: 0, sym: 'none', symN: 6,
    shape: 'circle', rings: 1, thin: 0,
    m: 12, center: true,
    k: 8, shift: 0.3, rot: 0,
    gn: 3, dmin: 3,
    p: 8, q: 16,
    gsize: 'same', split: 50, gap: 0, align: 'fit',
    form: 'circle', mxC: true, mxR: true, mxH: true, mxQ: true, mxRH: false, mxRQ: false, ringW: 35, fAng: 0, fVar: 'same', fFit: 'inside', fRest: 'none',
    grad: 'none', gTo: 'next', gSteps: 72, gStops: 2, gShape: 'smooth', gBands: 5, gRot: 'shape', tCol: 'next',
    style: 'fill', pal: 'single', cOrder: 'order', cSeed: 0,
    sw: 0.5, swMode: 'same', op: 100, blend: 'normal', nest: 1, sPos: 'rand', page: 'auto', pw: 200, ph: 200
  };

  /* 近傍探索の格子（バケツ） */
  function Grid(cell) { this.cell = cell; this.map = new Map(); }
  Grid.prototype.add = function (c) {
    var key = Math.floor(c.x / this.cell) * 100003 + Math.floor(c.y / this.cell), b = this.map.get(key);
    if (b) b.push(c); else this.map.set(key, [c]);
  };
  Grid.prototype.near = function (x, y, rad, fn) {
    var cell = this.cell, x0 = Math.floor((x - rad) / cell), x1 = Math.floor((x + rad) / cell),
        y0 = Math.floor((y - rad) / cell), y1 = Math.floor((y + rad) / cell);
    for (var i = x0; i <= x1; i++) for (var j = y0; j <= y1; j++) {
      var b = this.map.get(i * 100003 + j);
      if (b) for (var k = 0; k < b.length; k++) fn(b[k]);
    }
  };

  function fitsPage(x, y, r, Wd, Hd, margin) {
    return x - r >= margin - 1e-9 && y - r >= margin - 1e-9 && x + r <= Wd - margin + 1e-9 && y + r <= Hd - margin + 1e-9;
  }

  /* 入れ物（外の円）から見た「中心までの距離」。入れ物の中に置く円は R − r、普通の円の外に置く円は R + r */
  function reach(c, r) { return c.container ? c.r - r : c.r + r; }
  /* 2円（p・q）の両方に接する半径 r の円の中心（最大2点） */
  function pairPts(p, q, r) {
    var d1 = reach(p, r), d2 = reach(q, r);
    if (d1 <= 0 || d2 <= 0) return null;
    var dx = q.x - p.x, dy = q.y - p.y, D = Math.hypot(dx, dy);
    if (D < 1e-9 || D > d1 + d2 + 1e-9 || D < Math.abs(d1 - d2) - 1e-9) return null;
    var a = (d1 * d1 - d2 * d2 + D * D) / (2 * D), h2 = d1 * d1 - a * a, h = h2 > 0 ? Math.sqrt(h2) : 0;
    var ux = dx / D, uy = dy / D, bx = p.x + a * ux, by = p.y + a * uy;
    return [[bx - h * uy, by + h * ux], [bx + h * uy, by - h * ux]];
  }

  /* --- 自由に並べる（Chain / Orbit / Apollonian / Cluster） -------------------------------- */
  function genFree(P, Wd, Hd) {
    /* 隙間: 基準の直径を d0 + 隙間 として並べ、どの円も 隙間/2 だけ小さく描く（並べた円どうしは接したまま・描く円どうしは隙間ぶん離れる） */
    var gp = P.gap; P = Object.assign({}, P, { d0: P.d0 + gp });
    var rng = makeRng(P.seed), cx = Wd / 2, cy = Hd / 2, short = Math.min(Wd, Hd);
    var d0 = P.d0, pick, maxR, mults = [];
    if (P.size === 'same') { pick = function () { return d0 / 2; }; maxR = d0 / 2; }
    else if (P.size === 'int' || P.size === 'pow2') {
      /* 倍率の候補: 整数倍は 1〜kmax、2倍・4倍は 1・2・4・…（kmax 以下）。選ぶ確率は 1/倍率 に比例 */
      if (P.size === 'int') for (var kk = 1; kk <= P.kmax; kk++) mults.push(kk);
      else for (var pk = 1; pk <= P.kmax; pk *= 2) mults.push(pk);
      var ws = mults.map(function (k) { return 1 / k; }), tot = ws.reduce(function (a, b) { return a + b; }, 0);
      pick = function () {
        var u = rng() * tot, acc = 0;
        for (var i = 0; i < ws.length; i++) { acc += ws[i]; if (u < acc) return mults[i] * d0 / 2; }
        return mults[mults.length - 1] * d0 / 2;
      };
      maxR = mults[mults.length - 1] * d0 / 2;
    } else {
      var lo = d0 * (1 - 0.7 * P.v), hi = d0 * (1 + 3 * P.v);
      pick = function () { return (lo + (hi - lo) * rng()) / 2; };
      maxR = hi / 2;
    }
    var cont = P.mode === 'apollonian' ? { x: cx, y: cy, r: short * 0.45, container: true } : null;
    var cs = [], grid = new Grid(2 * maxR);
    var symN = P.sym === 'rot' || P.sym === 'dihedral' ? P.symN : 1;
    var order = P.sym === 'none' ? 1 : P.sym === 'mirror' ? 2 : P.sym === 'rot' ? symN : 2 * symN;

    /* 位置で大きさを変える（大きさの並び sPos が ばらばら 以外）: 置く場所の t（0〜1）から円の大きさを決める。
       整数倍＝round(1+t×(最大の倍率−1))倍・2倍4倍＝2^round(t×log2 K) 倍・ばらばら＝直径の範囲の 小さい端＋t×幅 */
    var posSize = P.sPos && P.sPos !== 'rand' && P.size !== 'same';
    var KP = 1; while (KP * 2 <= P.kmax) KP *= 2;
    function tAt(x, y) {
      var t;
      if (P.sPos === 'lr') t = x / Wd;
      else if (P.sPos === 'tb') t = y / Hd;
      else { var dn = Math.min(1, Math.hypot(x - cx, y - cy) / (short / 2)); t = P.sPos === 'in' ? 1 - dn : dn; }
      return Math.max(0, Math.min(1, t));
    }
    function wantAt(x, y) {
      var t = tAt(x, y);
      if (P.size === 'int') return Math.round(1 + t * (P.kmax - 1)) * d0 / 2;
      if (P.size === 'pow2') return Math.pow(2, Math.round(t * Math.log(KP) / Math.LN2)) * d0 / 2;
      return (lo + t * (hi - lo)) / 2;
    }
    /* 置けない時に下げる、ひとつ小さい大きさ（倍数の決まりは守る）。もう無ければ null */
    function lower(r) {
      if (mults.length) {
        for (var i = mults.length - 1; i >= 0; i--) { var rr = mults[i] * d0 / 2; if (rr < r - 1e-9) return rr; }
        return null;
      }
      var mn = lo / 2;
      return r > mn + 1e-9 ? Math.max(mn, r * 0.8) : null;
    }
    /* 場所は大きさで変わる（接する相手から離す距離が r で決まる）ので、大きさ→場所→大きさ を数回くり返して合わせる。合わない時は小さいほう。
       posPts(r) はその大きさでの置き場所の候補（無ければ null） */
    function settle(r0, posPts) {
      var r = r0, p = posPts(r), nr;
      if (!p) return null;
      for (var it = 0; it < 6; it++) {
        nr = wantAt(p[0][0], p[0][1]);
        if (Math.abs(nr - r) < 1e-9) return r;
        var np = posPts(nr);
        if (!np) break;
        r = nr; p = np;
      }
      nr = wantAt(p[0][0], p[0][1]);
      return Math.min(r, nr);
    }

    /* 対称の像（最初の要素が元の円）。同じ位置の像は1つにまとめる */
    function images(x, y, r) {
      var out = [{ x: x, y: y, r: r }], dx = x - cx, dy = y - cy;
      function add(px, py) {
        for (var i = 0; i < out.length; i++) if (Math.abs(out[i].x - px) < 1e-7 && Math.abs(out[i].y - py) < 1e-7) return;
        out.push({ x: px, y: py, r: r });
      }
      if (P.sym === 'none') return out;
      for (var k = 0; k < symN; k++) {
        var a = TWO_PI * k / symN, c = Math.cos(a), s = Math.sin(a);
        var rx = cx + dx * c - dy * s, ry = cy + dx * s + dy * c;
        add(rx, ry);
        if (P.sym === 'mirror' || P.sym === 'dihedral') add(2 * cx - rx, ry);
      }
      return out;
    }
    /* 置けるか調べる。置ける時は { imgs, touches }（touches は元の円が接する円の数） */
    function tryPlace(x, y, r) {
      var imgs = images(x, y, r), touches = 0, i, j;
      for (i = 0; i < imgs.length; i++) {
        var m = imgs[i];
        if (!fitsPage(m.x, m.y, m.r, Wd, Hd, MARGIN)) return null;
        if (cont) {
          var dc = Math.hypot(m.x - cont.x, m.y - cont.y);
          if (dc + m.r > cont.r + EPS) return null;
          if (i === 0 && Math.abs(dc + m.r - cont.r) <= EPS) touches++;
        }
        var bad = false;
        grid.near(m.x, m.y, m.r + maxR, function (c) {
          var d = Math.hypot(m.x - c.x, m.y - c.y), s = m.r + c.r;
          if (d < s - EPS) bad = true; else if (i === 0 && d - s <= EPS) touches++;
        });
        if (bad) return null;
      }
      for (i = 0; i < imgs.length; i++) for (j = i + 1; j < imgs.length; j++) {
        var d = Math.hypot(imgs[i].x - imgs[j].x, imgs[i].y - imgs[j].y), s = imgs[i].r + imgs[j].r;
        if (d < s - EPS) return null;
        if (i === 0 && d - s <= EPS) touches++;
      }
      return { imgs: imgs, touches: touches };
    }
    function commit(res) {
      res.imgs.forEach(function (c) { cs.push(c); grid.add(c); });
      return res.imgs[0];
    }
    function snapAngle(a) {
      if (!(P.snap > 0)) return a;
      var step = P.snap * Math.PI / 180;
      return Math.round(a / step) * step;
    }
    function fitLimit() { return (cont ? cont.r * 0.9 : short / 2 - MARGIN); }
    function pickFit() {
      for (var i = 0; i < 60; i++) { var r = pick(); if (r <= fitLimit()) return r; }
      return Math.min(d0 / 2, fitLimit());
    }
    /* 最初の円: 版面の中心の t で大きさを決める。置けない時（対称の像が重なる等）は、試すたびに小さい大きさへ下げる */
    function pickFitPos(k) {
      var r = wantAt(cx, cy), j, l;
      for (j = 0; j < Math.floor(k / 6); j++) { l = lower(r); if (l == null) break; r = l; }
      while (r > fitLimit()) { l = lower(r); if (l == null) { r = Math.min(r, fitLimit()); break; } r = l; }
      return r;
    }

    /* 最初の円: 入れ物が無ければ版面の中央。Apollonian は入れ物の内側に接して置く（大きさの規則に従う） */
    var first = null, tries = 0;
    while (!first && tries++ < 80) {
      var r0 = posSize ? pickFitPos(tries - 1) : pickFit(), res;
      if (cont) {
        var th = snapAngle(rng() * TWO_PI);
        res = tryPlace(cx + (cont.r - r0) * Math.cos(th), cy + (cont.r - r0) * Math.sin(th), r0);
      } else res = tryPlace(cx, cy, r0);
      if (res) first = commit(res);
    }
    if (!first) return { circles: cont ? [{ x: cont.x, y: cont.y, r: cont.r, outer: true }] : [], W: Wd, H: Hd, stalled: true };

    /* 位置で大きさを決める時の、1つ置く試み（接する相手が1つ以上の置き方）。置けた時は doCommit・置けない時は stepFails を増やす */
    function singlePos(parent, need) {
      var r0 = wantAt(parent.x, parent.y), posPts = null;
      var wantPair = (P.touch >= 2 && need >= 2) || (!(P.snap > 0) && rng() < 0.5);
      if (wantPair) {
        var partners = [];
        if (parent.container) {
          for (var t = 0; t < 8 && !partners.length; t++) {
            var q0 = cs[Math.floor(rng() * cs.length)];
            if (pairPts(parent, q0, r0)) partners.push(q0);
          }
        } else {
          grid.near(parent.x, parent.y, parent.r + maxR + 2 * r0, function (c) {
            if (c !== parent && pairPts(parent, c, r0)) partners.push(c);
          });
          if (cont && pairPts(parent, cont, r0)) partners.push(cont);
        }
        if (partners.length) {
          var q = partners[Math.floor(rng() * partners.length)];
          if (pairPts(parent, q, r0)) {
            var swap = rng() < 0.5;
            posPts = function (rr) { var pp = pairPts(parent, q, rr); return pp ? (swap ? [pp[1], pp[0]] : pp) : null; };
          }
        }
      }
      if (!posPts) {
        if (wantPair && need >= 2) { stepFails++; return; }
        var th2 = snapAngle(rng() * TWO_PI), mir = (P.sym === 'mirror' || P.sym === 'dihedral') && rng() < 0.35, phi = 0, flip = false;
        if (mir) { var nm = P.sym === 'dihedral' ? P.symN : 1; phi = Math.PI / 2 + Math.floor(rng() * nm) * Math.PI / nm; flip = rng() < 0.5; }
        posPts = function (rr) {
          var dd = reach(parent, rr);
          if (dd <= 0) return null;
          var pp = [[parent.x + dd * Math.cos(th2), parent.y + dd * Math.sin(th2)]];
          if (mir) {
            var ux = Math.cos(phi), uy = Math.sin(phi), wx = cx - parent.x, wy = cy - parent.y;
            var bb = wx * ux + wy * uy, disc = bb * bb - (wx * wx + wy * wy - dd * dd);
            if (disc >= 0) {
              var sq = Math.sqrt(disc), ta = -bb + sq, tb = -bb - sq;
              pp = flip ? [[cx + ta * ux, cy + ta * uy], [cx + tb * ux, cy + tb * uy]] : [[cx + tb * ux, cy + tb * uy], [cx + ta * ux, cy + ta * uy]];
            }
          }
          return pp;
        };
      }
      var tr = settle(r0, posPts), done = false, down = Math.floor(stepFails / 100);   // 置けない試みが続いた分だけ、小さい大きさへ下げる
      for (var dn = 0; dn < down && tr != null; dn++) { var lw = lower(tr); if (lw == null) break; tr = lw; }
      for (var li = 0; li < 1 && tr != null && !done; li++) {
        var pp2 = posPts(tr);
        if (pp2) for (var pi = 0; pi < pp2.length && !done; pi++) {
          var res2 = tryPlace(pp2[pi][0], pp2[pi][1], tr);
          if (!res2 || cs.length + res2.imgs.length > P.n) continue;
          if (res2.touches < need) { if (!best || res2.touches > best.touches) best = res2; continue; }
          doCommit(res2); done = true;
        }
        if (!done) tr = lower(tr);
      }
      if (!done) stepFails++;
    }
    var budget = P.n * 400, attempts = 0, stepFails = 0, last = first, restarts = 0;
    var anchors = [first], placed = 1, best = null, RELAX = P.touch >= 2 ? 25 : 400;
    var ints = mults.map(function (k) { return k * d0 / 2; });
    function doCommit(res) {
      var m = commit(res); last = m; placed++;
      if (placed % 3 === 0) anchors.push(m);
      best = null; stepFails = 0;
    }
    while (cs.length < P.n && attempts < budget) {
      attempts++;
      /* 最初の円のまわりに1つも置けない（対称の像が重なる等）時は、最初の円を選び直す */
      if (cs.length === 1 && stepFails >= 300 && restarts < 30) {
        restarts++;
        cs = []; grid = new Grid(2 * maxR); first = null; best = null;
        for (var rt = 0; rt < 40 && !first; rt++) {
          var rr0 = posSize ? pickFitPos(rt) : pickFit(), resR;
          if (cont) {
            var thr = snapAngle(rng() * TWO_PI);
            resR = tryPlace(cx + (cont.r - rr0) * Math.cos(thr), cy + (cont.r - rr0) * Math.sin(thr), rr0);
          } else resR = tryPlace(cx, cy, rr0);
          if (resR) first = commit(resR);
        }
        if (!first) break;
        last = first; anchors = [first]; placed = 1; stepFails = 0;
        continue;
      }
      var baseNeed = Math.min(P.touch, cs.length + (cont ? 1 : 0));
      var need = Math.max(1, baseNeed - Math.floor(stepFails / RELAX));
      /* 条件を緩めた時は、ここまでに見つけた中で一番多く接する候補を使う */
      if (best && best.touches >= need) {
        doCommit(best);
        continue;
      }
      /* 親 */
      var parent;
      if (P.mode === 'chain') parent = stepFails < 25 ? last : cs[Math.floor(rng() * cs.length)];
      else if (P.mode === 'orbit') parent = stepFails < 40 ? anchors[Math.floor(rng() * anchors.length)] : cs[Math.floor(rng() * cs.length)];
      else if (P.mode === 'apollonian') parent = (cont && rng() < 0.3) ? cont : cs[Math.floor(rng() * cs.length)];
      else parent = cs[Math.floor(rng() * cs.length)];
      /* 2つ以上に接する置き方: 親のまわりの「親と別の1円に接する」候補を全部調べて選ぶ */
      if (need >= 2 && cs.length + (cont ? 1 : 0) >= 2) {
        var radii = P.size === 'same' ? [d0 / 2] : mults.length ? ints : posSize ? [0, 1, 2, 3, 4].map(function (u) { return (lo + (hi - lo) * u / 4) / 2; }) : [pick(), pick(), pick()];
        var rBig = radii.reduce(function (a, b) { return Math.max(a, b); }, 0), plist = [];
        if (parent.container) {
          for (var t2 = 0; t2 < 10; t2++) plist.push(cs[Math.floor(rng() * cs.length)]);
        } else {
          grid.near(parent.x, parent.y, parent.r + maxR + 2 * rBig, function (c) { if (c !== parent) plist.push(c); });
          if (cont) plist.push(cont);
          for (var sh = plist.length - 1; sh > 0; sh--) { var sj = Math.floor(rng() * (sh + 1)), stmp = plist[sh]; plist[sh] = plist[sj]; plist[sj] = stmp; }
          if (plist.length > 14) plist.length = 14;
        }
        var okc = [], evals = 0;
        for (var qi = 0; qi < plist.length; qi++) for (var ri = 0; ri < radii.length; ri++) {
          var ptsX = pairPts(parent, plist[qi], radii[ri]);
          if (!ptsX) continue;
          for (var xi = 0; xi < ptsX.length; xi++) {
            evals++;
            var rx = tryPlace(ptsX[xi][0], ptsX[xi][1], radii[ri]);
            if (!rx || cs.length + rx.imgs.length > P.n) continue;
            if (rx.touches >= need) okc.push(rx);
            else if (!best || rx.touches > best.touches) best = rx;
          }
        }
        attempts += evals / 6;
        if (posSize && okc.length) {
          /* 置き場所の大きさ（t から決まる）に一番近い大きさ（それ以下）の候補だけを残す */
          var bestDef = Infinity, sel = [];
          okc.forEach(function (rx) {
            var m0 = rx.imgs[0], def = wantAt(m0.x, m0.y) - m0.r;
            if (def < -1e-9) return;
            if (def < bestDef - 1e-9) { bestDef = def; sel = [rx]; } else if (Math.abs(def - bestDef) <= 1e-9) sel.push(rx);
          });
          if (!sel.length) {
            var bestAbs = Infinity;
            okc.forEach(function (rx) {
              var m1 = rx.imgs[0], dd2 = Math.abs(wantAt(m1.x, m1.y) - m1.r);
              if (dd2 < bestAbs - 1e-9) { bestAbs = dd2; sel = [rx]; } else if (Math.abs(dd2 - bestAbs) <= 1e-9) sel.push(rx);
            });
          }
          okc = sel;
        }
        if (okc.length) {
          var pickRes;
          if (P.touch >= 3) {
            var mx = 0; okc.forEach(function (c) { if (c.touches > mx) mx = c.touches; });
            var top = okc.filter(function (c) { return c.touches === mx; });
            pickRes = top[Math.floor(rng() * top.length)];
          } else pickRes = okc[Math.floor(rng() * okc.length)];
          doCommit(pickRes);
        } else stepFails++;
        continue;
      }
      if (posSize) { singlePos(parent, need); continue; }
      var r = pick(), pts = null;
      var wantPair = (P.touch >= 2 && need >= 2) || (!(P.snap > 0) && rng() < 0.5);
      if (wantPair) {
        /* 親ともう1つの円の両方に接する中心（2円の交点） */
        var partners = [];
        if (parent.container) {
          for (var t = 0; t < 8 && !partners.length; t++) {
            var q0 = cs[Math.floor(rng() * cs.length)];
            if (pairPts(parent, q0, r)) partners.push(q0);
          }
        } else {
          grid.near(parent.x, parent.y, parent.r + maxR + 2 * r, function (c) {
            if (c !== parent && pairPts(parent, c, r)) partners.push(c);
          });
          if (cont && pairPts(parent, cont, r)) partners.push(cont);
        }
        if (partners.length) {
          var q = partners[Math.floor(rng() * partners.length)];
          pts = pairPts(parent, q, r);
          if (pts && rng() < 0.5) pts = [pts[1], pts[0]];
        }
      }
      if (!pts) {
        if (wantPair && need >= 2) { stepFails++; continue; }
        var th2 = snapAngle(rng() * TWO_PI), dd = reach(parent, r);
        if (dd <= 0) { stepFails++; continue; }
        pts = [[parent.x + dd * Math.cos(th2), parent.y + dd * Math.sin(th2)]];
        /* 左右反転のある対称では、鏡の線の上に置く候補も試す（同じ大きさの円どうしが像と重ならずに並べる） */
        if ((P.sym === 'mirror' || P.sym === 'dihedral') && rng() < 0.35) {
          var nm = P.sym === 'dihedral' ? P.symN : 1, phi = Math.PI / 2 + Math.floor(rng() * nm) * Math.PI / nm;
          var ux = Math.cos(phi), uy = Math.sin(phi), wx = cx - parent.x, wy = cy - parent.y;
          var bb = wx * ux + wy * uy, disc = bb * bb - (wx * wx + wy * wy - dd * dd);
          if (disc >= 0) {
            var sq = Math.sqrt(disc), ta = -bb + sq, tb = -bb - sq;
            pts = rng() < 0.5 ? [[cx + ta * ux, cy + ta * uy], [cx + tb * ux, cy + tb * uy]] : [[cx + tb * ux, cy + tb * uy], [cx + ta * ux, cy + ta * uy]];
          }
        }
      }
      var done = false;
      for (var pi = 0; pi < pts.length && !done; pi++) {
        var res2 = tryPlace(pts[pi][0], pts[pi][1], r);
        if (!res2 || cs.length + res2.imgs.length > P.n) continue;
        if (res2.touches < need) {
          if (!best || res2.touches > best.touches) best = res2;
          continue;
        }
        doCommit(res2);
        done = true;
      }
      if (!done) stepFails++;
    }
    var out = cont ? [{ x: cont.x, y: cont.y, r: cont.r, outer: true }] : [];
    cs.forEach(function (c) { if (c.r - gp / 2 > MIN_R) out.push({ x: c.x, y: c.y, r: c.r - gp / 2 }); });
    return { circles: out, W: Wd, H: Hd, stalled: cs.length < P.n - (order - 1) };
  }

  /* --- 格子（六角・正方）。同じ大きさの円。正方格子は「2倍・4倍」で升目を分けて詰められる --------------- */
  function genLattice(P, Wd, Hd) {
    var gp = P.gap; P = Object.assign({}, P, { d0: P.d0 + gp });   // 隙間: 基準の直径を d0 + 隙間 として並べ、描く円は 隙間/2 だけ小さくする
    var rng = makeRng(P.seed), cx = Wd / 2, cy = Hd / 2, hex = P.mode === 'hex';
    var pow = !hex && P.gsize === 'pow2', K = 1;
    if (pow) while (K * 2 <= P.kmax) K *= 2;
    var d = pow ? P.d0 * K : P.d0, r = d / 2;   // 2倍・4倍の時 d は一番大きい升目の一辺
    var nbr = hex ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
    var span = Math.ceil(Math.max(Wd, Hd) / d) + 2, sites = [], index = {};
    /* 正方格子: 版面に入る升目の数が偶数の向きは、半升目ずらして並べる（中央に1升目を置く並べ方だと1列減る。
       2倍・4倍で升目が大きい時に1升目しか入らない事故の対策・2026-11-27） */
    var sx = !hex && Math.floor(Wd / d + 1e-9) % 2 === 0 ? 0.5 : 0, sy = !hex && Math.floor(Hd / d + 1e-9) % 2 === 0 ? 0.5 : 0;
    for (var i = -span; i <= span; i++) for (var j = -span; j <= span; j++) {
      var u = i + sx, v = j + sy;
      var x = hex ? cx + d * (i + j / 2) : cx + d * u, y = hex ? cy + d * (Math.sqrt(3) / 2) * j : cy + d * v;
      var inShape;
      if (P.shape === 'frame') inShape = true;
      else if (P.shape === 'circle') inShape = Math.hypot(x - cx, y - cy) <= P.rings * d + 1e-6;
      else inShape = hex ? Math.max(Math.abs(i), Math.abs(j), Math.abs(i + j)) <= P.rings : Math.max(Math.abs(u), Math.abs(v)) <= P.rings + 1e-9;
      if (!inShape || !fitsPage(x, y, r, Wd, Hd, 0)) continue;
      sites.push({ i: i, j: j, x: x, y: y, r: r, alive: true });
    }
    if (sites.length > 6000) {
      sites.sort(function (a, b) { return Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy); });
      sites = sites.slice(0, 6000);
    }
    if (pow) sites = splitCells(sites, P, rng, cx - d / 2 + sx * d, cy - d / 2 + sy * d, d, Wd, Hd);
    function key(s, di, dj) { return (s.lv || 0) + '|' + (s.i + di) + ',' + (s.j + dj); }
    sites.forEach(function (s) { index[key(s, 0, 0)] = s; });
    function neighbors(s) {
      var out = [];
      nbr.forEach(function (o) { var t = index[key(s, o[0], o[1])]; if (t && t.alive) out.push(t); });
      return out;
    }
    if (P.thin > 0 && sites.length > 2) {
      var order = sites.slice();
      for (var a = order.length - 1; a > 0; a--) { var b = Math.floor(rng() * (a + 1)), tmp = order[a]; order[a] = order[b]; order[b] = tmp; }
      var target = Math.floor(sites.length * P.thin / 100), removed = 0;
      for (var oi = 0; oi < order.length && removed < target; oi++) {
        var s = order[oi], ok = true;
        s.alive = false;
        var ns = neighbors(s);
        for (var ni = 0; ni < ns.length; ni++) if (neighbors(ns[ni]).length < 1) { ok = false; break; }
        if (ok) removed++; else s.alive = true;
      }
    }
    var circles = sites.filter(function (s) { return s.alive && s.r - gp / 2 > MIN_R; }).map(function (s) { return { x: s.x, y: s.y, r: s.r - gp / 2 }; });
    return { circles: circles, W: Wd, H: Hd, stalled: false };
  }

  /* 一番大きい升目（一辺 S、左上が (ox, oy) を起点とする格子）を、分ける割合の確率で4つに分けて d0 まで繰り返す。
     葉の升目に内接する円を置く。接する相手は「となりの同じ大きさの升目」だけなので、
     そういう相手がいない大きい升目は分けて直す（4つの子は互いに接する）。返す値は格子の点（i・j は同じ大きさの升目の番号・lv は大きさの段） */
  function splitCells(sites, P, rng, ox, oy, S, Wd, Hd) {
    var d0 = P.d0, cap = 6000, count = sites.length, leaves = [];
    /* 大きさの並び（sPos）が ばらばら 以外の時: 升目の中心の t から決めた大きさ d0×2^round(t×log2 K) より升目が大きい間は4つに分ける（分ける割合は使わない） */
    var posS = P.sPos && P.sPos !== 'rand', KS = 1; while (KS * 2 <= P.kmax) KS *= 2;
    function targetS(x, y) {
      var t;
      if (P.sPos === 'lr') t = x / Wd;
      else if (P.sPos === 'tb') t = y / Hd;
      else { var dn = Math.min(1, Math.hypot(x - Wd / 2, y - Hd / 2) / (Math.min(Wd, Hd) / 2)); t = P.sPos === 'in' ? 1 - dn : dn; }
      t = Math.max(0, Math.min(1, t));
      return d0 * Math.pow(2, Math.round(t * Math.log(KS) / Math.LN2));
    }
    function put(x0, y0, s, lv) {
      var h = s / 2;
      if (s > d0 * 1.5 && (posS ? s > targetS(x0 + h, y0 + h) * (1 + 1e-9) : rng() < P.split / 100) && count + 3 <= cap) {
        count += 3;
        put(x0, y0, h, lv + 1); put(x0 + h, y0, h, lv + 1); put(x0, y0 + h, h, lv + 1); put(x0 + h, y0 + h, h, lv + 1);
      } else leaves.push({ x0: x0, y0: y0, s: s, lv: lv });
    }
    sites.forEach(function (st) { put(st.x - S / 2, st.y - S / 2, S, 0); });
    function ident(l) { return { x: l.x0 + l.s / 2, y: l.y0 + l.s / 2, r: l.s / 2, lv: l.lv, i: Math.round((l.x0 - ox) / l.s), j: Math.round((l.y0 - oy) / l.s), alive: true, s: l.s, x0: l.x0, y0: l.y0 }; }
    var cells = leaves.map(ident);
    for (var pass = 0; pass < 12; pass++) {
      var idx = {}, changed = false, next = [];
      cells.forEach(function (c) { idx[c.lv + '|' + c.i + ',' + c.j] = true; });
      cells.forEach(function (c) {
        var has = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(function (o) { return idx[c.lv + '|' + (c.i + o[0]) + ',' + (c.j + o[1])]; });
        if (has || c.s <= d0 * 1.5) { next.push(c); return; }
        var h = c.s / 2;
        [[0, 0], [h, 0], [0, h], [h, h]].forEach(function (o) { next.push(ident({ x0: c.x0 + o[0], y0: c.y0 + o[1], s: h, lv: c.lv + 1 })); });
        changed = true;
      });
      cells = next;
      if (!changed) break;
    }
    return cells;
  }

  /* 他のどの円にも接していない円を取り除く（版面に入る円だけを残した時の後始末） */
  function dropLonely(list) {
    var changed = true;
    while (changed) {
      changed = false;
      var keep = [];
      for (var i = 0; i < list.length; i++) {
        var has = false;
        for (var j = 0; j < list.length && !has; j++) {
          if (i === j) continue;
          var d = Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y);
          if (Math.abs(d - list[i].r - list[j].r) <= 1e-6) has = true;
        }
        if (has) keep.push(list[i]); else changed = true;
      }
      list = keep;
    }
    return list;
  }

  /* --- 輪を重ねる --------------------------------------------------------------------- */
  function genRings(P, Wd, Hd) {
    var cx = Wd / 2, cy = Hd / 2, m = P.m, s = Math.sin(Math.PI / m), c = Math.cos(Math.PI / m);
    var R0 = P.d0 / (2 * s);
    var qa = c * c, qb = -2 * (c + s * s), q = (-qb + Math.sqrt(qb * qb - 4 * qa * c * c)) / (2 * qa);
    var list = [];
    if (P.center) {
      var rc = R0 * (1 - s);
      if (fitsPage(cx, cy, rc, Wd, Hd, 0)) list.push({ x: cx, y: cy, r: rc });
    }
    var prev = null;
    for (var j = 0; j < P.rings; j++) {
      var Rj = R0 * Math.pow(q, j), rj = Rj * s, off = (j % 2) * Math.PI / m, now = [], any = false;
      for (var i = 0; i < m; i++) {
        var ang = TWO_PI * i / m + off, x = cx + Rj * Math.cos(ang), y = cy + Rj * Math.sin(ang);
        var parentOk = j === 0 || (j % 2 === 1 ? (prev[i] || prev[(i + 1) % m]) : (prev[(i + m - 1) % m] || prev[i]));
        var put = parentOk && fitsPage(x, y, rj, Wd, Hd, 0);
        now.push(put);
        if (put) { list.push({ x: x, y: y, r: rj }); any = true; }
      }
      prev = now;
      if (!any) break;
    }
    return { circles: dropLonely(list), W: Wd, H: Hd, stalled: false };
  }

  /* --- シュタイナーの鎖 -------------------------------------------------------------- */
  /* 円周上の3点から外接円（単位円盤の自己写像の像を求めるのに使う） */
  function circleFrom3(a, b, c) {
    var ax = a[0], ay = a[1], bx = b[0], by = b[1], cx = c[0], cy = c[1];
    var dd = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    var a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
    var ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / dd;
    var uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / dd;
    return { x: ux, y: uy, r: Math.hypot(ax - ux, ay - uy) };
  }
  function genSteiner(P, Wd, Hd) {
    var cx = Wd / 2, cy = Hd / 2, R = Math.min(Wd, Hd) * 0.45, k = P.k, levels = Math.max(1, Math.min(6, P.rings));
    var s = Math.sin(Math.PI / k), rho = (1 - s) / (1 + s), rot = P.rot * Math.PI / 180;
    var unit = [{ x: 0, y: 0, r: 1, outer: true, exact: true }], Rc = 1;
    for (var l = 0; l < levels; l++) {
      var rc = (1 - rho) / 2 * Rc, dist = (1 + rho) / 2 * Rc;
      for (var i = 0; i < k; i++) {
        var a = rot + TWO_PI * i / k;
        unit.push({ x: dist * Math.cos(a), y: dist * Math.sin(a), r: rc });
      }
      var inner = rho * Rc;
      unit.push({ x: 0, y: 0, r: inner, outer: l < levels - 1 });
      Rc = inner;
    }
    /* ずらし: 単位円盤の自己写像 z → (z − a)/(1 − a z)、a = −shift（実数）。円は円に写る */
    var sh = P.shift;
    function mob(px, py) {
      var nr = px + sh, ni = py, dr = 1 + sh * px, di = sh * py, den = dr * dr + di * di;
      return [(nr * dr + ni * di) / den, (ni * dr - nr * di) / den];
    }
    var circles = unit.map(function (u) {
      var c;
      if (u.exact || sh === 0) c = { x: u.x, y: u.y, r: u.r };
      else {
        var p3 = [0, 1, 2].map(function (t) { var th = TWO_PI * t / 3 + 0.4; return mob(u.x + u.r * Math.cos(th), u.y + u.r * Math.sin(th)); });
        c = circleFrom3(p3[0], p3[1], p3[2]);
      }
      var o = { x: cx + R * c.x, y: cy + R * c.y, r: R * c.r };
      if (u.outer) o.outer = true;
      return o;
    });
    return { circles: circles, W: Wd, H: Hd, stalled: false };
  }

  /* --- アポロニウスのギャスケット ---------------------------------------------------------- */
  function genGasket(P, Wd, Hd) {
    var cx = Wd / 2, cy = Hd / 2, R = Math.min(Wd, Hd) * 0.45, gn = P.gn, dmin = P.dmin;
    var s = Math.sin(Math.PI / gn), r = R * s / (1 + s), dist = R - r;
    function D(c, signedK) { var k = signedK != null ? signedK : 1 / c.r; return { k: k, kx: k * c.x, ky: k * c.y, x: c.x, y: c.y, r: c.r }; }
    var outerC = { x: cx, y: cy, r: R };
    var out = [{ x: cx, y: cy, r: R, outer: true }], inner = [];
    var A0 = D(outerC, -1 / R), ring = [];
    for (var i = 0; i < gn; i++) {
      var a = TWO_PI * i / gn;
      var c = { x: cx + dist * Math.cos(a), y: cy + dist * Math.sin(a), r: r };
      ring.push(D(c)); out.push(c); inner.push(c);
    }
    var centerD = null;
    if (gn >= 3) {
      var cc = { x: cx, y: cy, r: R - 2 * r };
      centerD = D(cc); out.push(cc); inner.push(cc);
    }
    function valid(c) {
      if (!(c.r > 0) || 2 * c.r < dmin - 1e-9) return false;
      if (Math.hypot(c.x - cx, c.y - cy) + c.r > R + 1e-6) return false;
      for (var i = 0; i < inner.length; i++) {
        if (Math.hypot(c.x - inner[i].x, c.y - inner[i].y) < c.r + inner[i].r - 1e-6) return false;
      }
      return true;
    }
    /* 互いに接する3円 A B C の隙間に入る円（デカルトの円定理の曲率＋2円の交点） */
    function soddy(A, B, C) {
      var sum = A.k + B.k + C.k, qq = A.k * B.k + B.k * C.k + C.k * A.k, sq = Math.sqrt(Math.max(qq, 0)), res = [];
      [1, -1].forEach(function (sg) {
        var k4 = sum + sg * 2 * sq;
        if (!(k4 > 1e-12)) return;
        var r4 = 1 / k4, da = Math.abs(1 / A.k + r4), db = Math.abs(1 / B.k + r4), dc = Math.abs(1 / C.k + r4);
        var pts = pairPts({ x: A.x, y: A.y, r: da, container: false, raw: true }, { x: B.x, y: B.y, r: db, raw: true }, 0);
        if (!pts) return;
        pts.forEach(function (p) {
          if (Math.abs(Math.hypot(p[0] - C.x, p[1] - C.y) - dc) > 1e-6 * R) return;
          res.push({ x: p[0], y: p[1], r: r4 });
        });
      });
      return res;
    }
    var queue = [], head = 0;
    function seed3(A, B, C) {
      soddy(A, B, C).forEach(function (e) {
        if (!valid(e)) return;
        out.push(e); inner.push(e);
        var E = D(e);
        queue.push([A, B, E, C], [B, C, E, A], [A, C, E, B]);
      });
    }
    var nTri = gn === 2 ? 1 : gn;
    for (var t = 0; t < nTri; t++) {
      seed3(A0, ring[t], ring[(t + 1) % gn]);
      if (centerD) seed3(centerD, ring[t], ring[(t + 1) % gn]);
    }
    while (head < queue.length && out.length < MAX_CIRCLES + 1) {
      var qd = queue[head++], X = qd[0], Y = qd[1], Z = qd[2], Wq = qd[3];
      var k = 2 * (X.k + Y.k + Z.k) - Wq.k;
      if (!(k > 1e-12)) continue;
      var rr = 1 / k;
      if (2 * rr < dmin - 1e-9) continue;
      var kx = 2 * (X.kx + Y.kx + Z.kx) - Wq.kx, ky = 2 * (X.ky + Y.ky + Z.ky) - Wq.ky;
      var F = { k: k, kx: kx, ky: ky, x: kx / k, y: ky / k, r: rr };
      out.push({ x: F.x, y: F.y, r: F.r });
      queue.push([X, Y, F, Z], [Y, Z, F, X], [X, Z, F, Y]);
    }
    return { circles: out, W: Wd, H: Hd, stalled: false };
  }

  /* --- ドイルの螺旋 ----------------------------------------------------------------- */
  /* 中心 a^m b^n、半径 |中心|·t の円が各円の周りの6円に接する（Robin Houston の doyle-spiral と同じ式）。
     閉じる条件 B = A^(p/q)、β = (pα + 2π)/q と、接する条件 |a−1| = t(1+A)、|b−1| = t(1+B)、|a−b| = t(A+B) を Newton 法で解く */
  var doyleCache = {};
  function solve3x3(M, b) {
    var n = 3, i, j, k;
    M = M.map(function (row, ri) { return row.concat([b[ri]]); });
    for (i = 0; i < n; i++) {
      var piv = i;
      for (j = i + 1; j < n; j++) if (Math.abs(M[j][i]) > Math.abs(M[piv][i])) piv = j;
      if (Math.abs(M[piv][i]) < 1e-300) return null;
      var tmp = M[i]; M[i] = M[piv]; M[piv] = tmp;
      for (j = i + 1; j < n; j++) { var f = M[j][i] / M[i][i]; for (k = i; k <= n; k++) M[j][k] -= f * M[i][k]; }
    }
    var x = [0, 0, 0];
    for (i = n - 1; i >= 0; i--) { var sum = M[i][n]; for (j = i + 1; j < n; j++) sum -= M[i][j] * x[j]; x[i] = sum / M[i][i]; }
    return x;
  }
  function doyleSolve(p, q) {
    var key = p + ',' + q;
    if (key in doyleCache) return doyleCache[key];
    function cexp(re, im) { var e = Math.exp(re); return [e * Math.cos(im), e * Math.sin(im)]; }
    function F(x) {
      var lnA = x[0], al = x[1], t = x[2], A = Math.exp(lnA), B = Math.exp(p / q * lnA), be = (p * al + TWO_PI) / q;
      var a = cexp(lnA, al), b = cexp(p / q * lnA, be);
      var da = Math.hypot(a[0] - 1, a[1]), db = Math.hypot(b[0] - 1, b[1]), dab = Math.hypot(a[0] - b[0], a[1] - b[1]);
      return [da * da - t * t * (1 + A) * (1 + A), db * db - t * t * (1 + B) * (1 + B), dab * dab - t * t * (A + B) * (A + B)];
    }
    var sol = null;
    [Math.PI / 3, -Math.PI / 3].forEach(function (sg) {
      if (sol) return;
      /* 初期値: 小さい円では隣の6円が正六角形に並ぶ近似から、log a と log b = log a · e^(iσ) を求める */
      var wr = Math.cos(sg), wi = Math.sin(sg), dr = p - q * wr, di = -q * wi, den = dr * dr + di * di;
      var ur = (-TWO_PI * di) / den, ui = (-TWO_PI * dr) / den;
      var x = [ur, ui, Math.hypot(ur, ui) / 2], ok = false;
      for (var it = 0; it < 200; it++) {
        var f = F(x), nf = Math.hypot(f[0], f[1], f[2]);
        if (nf < 1e-13) { ok = true; break; }
        var J = [[], [], []];
        for (var c = 0; c < 3; c++) {
          var h = 1e-7 * Math.max(1, Math.abs(x[c])), xp = x.slice(); xp[c] += h;
          var fp = F(xp); for (var r = 0; r < 3; r++) J[r][c] = (fp[r] - f[r]) / h;
        }
        var dx = solve3x3(J, f); if (!dx) break;
        var lam = 1;
        for (var ls = 0; ls < 30; ls++) {
          var xn = [x[0] - lam * dx[0], x[1] - lam * dx[1], x[2] - lam * dx[2]], fn = F(xn);
          if (Math.hypot(fn[0], fn[1], fn[2]) < nf || lam < 1e-6) { x = xn; break; }
          lam /= 2;
        }
      }
      if (!ok || !(x[2] > 0) || !(x[0] > 1e-6)) return;
      var cand = { lnA: x[0], lnB: p / q * x[0], al: x[1], be: (p * x[1] + TWO_PI) / q, t: x[2] };
      /* 近くの円どうしが重ならないことを確かめる */
      var zs = [];
      for (var m = -3; m <= 3; m++) for (var n = -3; n <= 3; n++) {
        var mag = Math.exp(m * cand.lnA + n * cand.lnB), ang = m * cand.al + n * cand.be;
        zs.push({ x: mag * Math.cos(ang), y: mag * Math.sin(ang), r: cand.t * mag });
      }
      for (var i = 0; i < zs.length; i++) for (var j = i + 1; j < zs.length; j++) {
        var dd = Math.hypot(zs[i].x - zs[j].x, zs[i].y - zs[j].y);
        if (dd < 1e-9) continue;
        if (dd < (zs[i].r + zs[j].r) * (1 - 1e-7)) return;
      }
      sol = cand;
    });
    doyleCache[key] = sol;
    return sol;
  }
  function genDoyle(P, Wd, Hd) {
    var sol = doyleSolve(P.p, P.q);
    if (!sol) return { circles: [], W: Wd, H: Hd, stalled: true, error: 'doyle' };
    var cx = Wd / 2, cy = Hd / 2, half = Math.min(Wd, Hd) / 2, rot = P.rot * Math.PI / 180;
    var lam = half / (1 + sol.t), nq = P.q;   // (m, n) と (m + p, n − q) は同じ円なので n は 0〜q−1 だけ回す
    var lnLo = Math.log(P.dmin / 2 / (sol.t * lam)) - 1e-9, lnHi = Math.log(Math.hypot(Wd, Hd) / 2 / lam) + 1e-9;
    var list = [];
    for (var n = 0; n < nq; n++) {
      var base = n * sol.lnB, mLo = Math.ceil((lnLo - base) / sol.lnA), mHi = Math.floor((lnHi - base) / sol.lnA);
      for (var m = mLo; m <= mHi; m++) {
        var mag = Math.exp(m * sol.lnA + base), ang = m * sol.al + n * sol.be + rot;
        var x = cx + lam * mag * Math.cos(ang), y = cy + lam * mag * Math.sin(ang), r = lam * mag * sol.t;
        if (2 * r < P.dmin - 1e-9 || !fitsPage(x, y, r, Wd, Hd, 0)) continue;
        list.push({ x: x, y: y, r: r });
      }
    }
    list.sort(function (a, b) { return b.r - a.r; });
    if (list.length > MAX_CIRCLES) list = list.slice(0, MAX_CIRCLES);
    return { circles: list, W: Wd, H: Hd, stalled: false };
  }

  /* --- 入口 -------------------------------------------------------------------- */
  function normParams(p) {
    var P = {}, k;
    for (k in DEF) P[k] = p && p[k] !== undefined ? p[k] : DEF[k];
    function clampInt(v, lo, hi) { v = Math.round(+v); return Math.max(lo, Math.min(hi, isFinite(v) ? v : lo)); }
    function clamp(v, lo, hi) { v = +v; return Math.max(lo, Math.min(hi, isFinite(v) ? v : lo)); }
    P.seed = clampInt(P.seed, 0, 4294967295);
    P.n = clampInt(P.n, 3, 400); P.d0 = clampInt(P.d0, 2, 100); P.kmax = clampInt(P.kmax, 2, 8);
    P.v = clamp(P.v, 0, 1); P.touch = clampInt(P.touch, 1, 3); P.snap = +P.snap || 0; P.symN = clampInt(P.symN, 2, 12);
    P.rings = clampInt(P.rings, 1, 20); P.thin = clampInt(P.thin, 0, 80);
    P.m = clampInt(P.m, 3, 36); P.center = !!P.center;
    P.k = clampInt(P.k, 3, 30); P.shift = clamp(P.shift, 0, 0.9); P.rot = clamp(P.rot, 0, 360);
    P.gn = clampInt(P.gn, 2, 12); P.dmin = clamp(P.dmin, 0.5, 20);
    P.p = clampInt(P.p, 2, 20); P.q = clampInt(P.q, 2, 40);
    P.gsize = GSIZES.indexOf(P.gsize) >= 0 ? P.gsize : 'same'; P.split = clampInt(P.split, 0, 100);
    P.gap = clamp(P.gap, -20, 20); P.align = ALIGNS.indexOf(P.align) >= 0 ? P.align : 'fit';
    /* 並べる時の基準の直径 d0 + 隙間 は 1 mm 以上に保つ（格子・自由に並べる） */
    if (FREE_MODES.indexOf(P.mode) >= 0 || P.mode === 'hex' || P.mode === 'square') P.gap = Math.max(P.gap, 1 - P.d0);
    P.mxC = !!P.mxC; P.mxR = !!P.mxR; P.mxH = !!P.mxH; P.mxQ = !!P.mxQ; P.mxRH = !!P.mxRH; P.mxRQ = !!P.mxRQ;
    P.fFit = FFITS.indexOf(P.fFit) >= 0 ? P.fFit : 'inside'; P.fRest = FRESTS.indexOf(P.fRest) >= 0 ? P.fRest : 'none';
    P.cSeed = clampInt(P.cSeed, 0, 4294967295);
    P.gStops = clampInt(P.gStops, 2, 6); P.gBands = clampInt(P.gBands, 2, 12);
    P.gShape = GSHAPES.indexOf(P.gShape) >= 0 ? P.gShape : 'smooth'; P.gRot = GROTS.indexOf(P.gRot) >= 0 ? P.gRot : 'shape'; P.tCol = TCOLS.indexOf(P.tCol) >= 0 ? P.tCol : 'next';
    P.cOrder = CORDERS.indexOf(P.cOrder) >= 0 ? P.cOrder : 'order';
    P.sw = clamp(P.sw, 0.1, 10); P.swMode = SWMODES.indexOf(P.swMode) >= 0 ? P.swMode : 'same';
    P.op = clampInt(P.op, 10, 100); P.blend = BLENDS.indexOf(P.blend) >= 0 ? P.blend : 'normal'; P.nest = clampInt(P.nest, 1, 5);
    P.sPos = SPOSS.indexOf(P.sPos) >= 0 ? P.sPos : 'rand';
    P.page = PAGES.indexOf(P.page) >= 0 ? P.page : 'auto'; P.pw = clampInt(P.pw, 50, 1000); P.ph = clampInt(P.ph, 50, 1000);
    return P;
  }
  /* 並びは変えずに、どの円も 隙間/2 だけ小さく（マイナスなら大きく）する。入れ物の円（outer）は線の位置のまま */
  function shrinkAll(res, gap) {
    if (!gap || !res.circles) return res;
    res.circles = res.circles.filter(function (c) { return c.outer || c.r - gap / 2 > MIN_R; })
      .map(function (c) { return c.outer ? c : { x: c.x, y: c.y, r: c.r - gap / 2 }; });
    return res;
  }
  /* 円の並びを軸ごとに一次の写し（x' = a + s·x）で広げ、外側の円の端を 0 と W（H）に合わせる。s ≥ 1 なので重なりは増えない */
  function fitFrame(cs, Wd, Hd) {
    ['x', 'y'].forEach(function (k) {
      /* 大きさの違う円（2倍・4倍）では、広げると一番外の円が入れ替わることがあるので、入れ替わらなくなるまで解き直す */
      var side = k === 'x' ? Wd : Hd, s = 1, a = 0, prev = '';
      for (var it = 0; it < 12; it++) {
        var lo = null, hi = null;
        cs.forEach(function (c) {
          if (!lo || a + s * c[k] - c.r < a + s * lo[k] - lo.r - 1e-12) lo = c;
          if (!hi || a + s * c[k] + c.r > a + s * hi[k] + hi.r + 1e-12) hi = c;
        });
        if (hi[k] - lo[k] < 1e-9) return;
        var key = cs.indexOf(lo) + '|' + cs.indexOf(hi);
        s = (side - hi.r - lo.r) / (hi[k] - lo[k]); a = lo.r - s * lo[k];
        if (key === prev) break;
        prev = key;
      }
      if (s < 1) return;
      cs.forEach(function (c) { c[k] = a + s * c[k]; });
    });
  }
  function alignCorner(cs, Wd, Hd, al) {
    var L = Infinity, T = Infinity, R = -Infinity, B = -Infinity;
    cs.forEach(function (c) { L = Math.min(L, c.x - c.r); T = Math.min(T, c.y - c.r); R = Math.max(R, c.x + c.r); B = Math.max(B, c.y + c.r); });
    var dx = al === 'tl' || al === 'bl' ? -L : Wd - R, dy = al === 'tl' || al === 'tr' ? -T : Hd - B;
    cs.forEach(function (c) { c.x += dx; c.y += dy; });
  }
  /* 並べ方の入口。Wf・Hf は版面（mm）。画面を触らない純関数 */
  function generate(p, Wf, Hf) {
    /* 隙間がマイナスの時は、描く円が 隙間/2 だけ大きくなるぶん、版面を内側に縮めて並べてから戻す（版面からはみ出さない・2026-11-28） */
    var P = normParams(p), inset = Math.max(0, -P.gap / 2), Wd = Wf - 2 * inset, Hd = Hf - 2 * inset, res;
    switch (P.mode) {
      case 'hex': case 'square': res = genLattice(P, Wd, Hd); break;
      case 'rings': res = shrinkAll(genRings(P, Wd, Hd), P.gap); break;
      case 'steiner': res = shrinkAll(genSteiner(P, Wd, Hd), P.gap); break;
      case 'gasket': res = shrinkAll(genGasket(P, Wd, Hd), P.gap); break;
      case 'doyle': res = shrinkAll(genDoyle(P, Wd, Hd), P.gap); break;
      default: res = genFree(P, Wd, Hd);
    }
    if (inset) {
      res.circles = res.circles.map(function (c) { var o = Object.assign({}, c); o.x += inset; o.y += inset; return o; });
      res.W = Wf; res.H = Hf;
    }
    /* 版面いっぱいの格子で隙間がマイナスの時は、四辺にぴったり合わせる（中心の間を縦横それぞれ少し広げる。直径は変えない）。
       持ち主「間の数値を - にした時になんか中途半端な位置にきちゃう　四角のどこかに合わせてほしい」→「いつも四辺にぴったり」2026-11-28 */
    if (P.gap < 0 && (P.mode === 'hex' || P.mode === 'square') && P.shape === 'frame' && res.circles.length > 1) {
      if (P.align === 'fit') fitFrame(res.circles, Wf, Hf);
      else alignCorner(res.circles, Wf, Hf, P.align);   // 4すみ: 広げずに（隙間はそのまま）その角へ寄せる
    }
    return res;
  }

  /* 描く順（入れ物を除き、大きい円から）に、その円の向き・色の番号・形を決める。
     i = res.circles の番号／a = 向き（度）／ci = 色の番号（配色の長さで割る前）／form = 形。
     ki = 同じ像に同じ色を当てる時の番号（線と塗りを交互にする時も使う）、kind・to・gr = グラデの種類・終わりの色・回転グラデの継ぎ目（ラジアン4つ）。
     nColors = 配色の色数（単色は 0）。W・H = 版面（mm） */
  function assign(res, P, nColors, W, H) {
    var items = [], placeN = 0;
    res.circles.forEach(function (c, idx) { items.push({ c: c, idx: idx, place: c.outer ? -1 : placeN++ }); });
    var sorted = items.sort(function (a, b) { return b.c.r - a.c.r; });
    var symColor = FREE_MODES.indexOf(P.mode) >= 0 && P.sym !== 'none', orbitIdx = {}, orbitN = 0;
    var mixList = FORMS4.filter(function (f, ix) { return [P.mxC, P.mxR, P.mxH, P.mxQ, P.mxRH, P.mxRQ][ix]; });
    if (!mixList.length) mixList = ['circle'];   // 全部切った時は円で描く
    var cs7 = P.cSeed * 7919;   // 色の種（0 の時は今までと同じ絵）
    var rForm = makeRng(P.seed + 1301), rAng = makeRng(P.seed + 2503), rCol = makeRng(P.seed + 3571 + cs7), grp = {};
    var rKind = makeRng(P.seed + 4801), rTo = makeRng(P.seed + 5003 + cs7), rGr = makeRng(P.seed + 6007 + cs7);
    var fitEff = P.fRest === 'turn' ? 'inside' : P.fFit;   // 回した形で埋める時は、形の大きさを使わず常に円の中
    var pal = nColors > 0;
    function infoFor(i, place) {
      if (grp[i]) return grp[i];
      var form = P.form === 'mix' ? mixList[Math.floor(rForm() * mixList.length)] : P.form, a = P.fAng;
      /* 升目いっぱいの 45°ずつばらばらは 90°ずつばらばらと同じに扱う（丸めて4方向に偏るのを避ける） */
      if (P.fVar === 'rand90' || (P.fVar === 'rand45' && fitEff === 'cell')) a += 90 * Math.floor(rAng() * 4);
      else if (P.fVar === 'rand45') a += 45 * Math.floor(rAng() * 8);
      else if (P.fVar === 'alt') a += (place % 2) * 180;
      if (fitEff === 'cell') a = Math.round(a / 90) * 90;   // 升目いっぱいは升目を傾けない（傾くと隣の升目と重ならない・2026-11-28）
      var ci = P.cOrder === 'rand' && pal ? Math.floor(rCol() * nColors) : i;
      var kind = P.grad === 'mix' ? ['linear', 'radial', 'conic'][Math.floor(rKind() * 3)] : P.grad;
      var to = P.gTo === 'rand' ? ['next', 'white', 'clear'][Math.floor(rTo() * 3)] : P.gTo, gr = [0, 0, 0, 0];
      if (P.gRot !== 'shape') for (var q = 0; q < 4; q++) gr[q] = (P.gRot === 'r90' ? 90 * Math.floor(rGr() * 4) : 360 * rGr()) * Math.PI / 180;
      return (grp[i] = { form: form, a: a, ci: ci, kind: kind, to: to, gr: gr });
    }
    /* 位置で色を決める: 値（中心から・左から右・上から下・大きさ）を 0〜1 にして、配色の色の数で等分した番号 */
    var posOrder = pal && (P.cOrder === 'dist' || P.cOrder === 'lr' || P.cOrder === 'tb' || P.cOrder === 'size');
    if (posOrder) {
      var Wc = res.W || W, Hc = res.H || H, vmin = Infinity, vmax = -Infinity;
      sorted.forEach(function (it) {
        if (it.c.outer) return;
        var c = it.c;
        it.v = P.cOrder === 'dist' ? Math.hypot(c.x - Wc / 2, c.y - Hc / 2) : P.cOrder === 'lr' ? c.x : P.cOrder === 'tb' ? c.y : c.r;
        vmin = Math.min(vmin, it.v); vmax = Math.max(vmax, it.v);
      });
      sorted.forEach(function (it) {
        if (it.c.outer) return;
        var t = vmax > vmin ? (it.v - vmin) / (vmax - vmin) : 0;
        it.pci = Math.min(nColors - 1, Math.floor(t * nColors + 1e-7));   // 1e-7: 同じ値の円が計算の誤差で別の色にならないように
      });
    }
    var out = [];
    sorted.forEach(function (it, i0) {
      var c = it.c, i = i0;
      if (symColor && !c.outer && (P.cOrder === 'order' || P.cOrder === 'rand')) {
        /* 対称のある時は、同じ円の像（同じ半径・中心からの距離が同じ）に同じ色と描き方を当てる */
        var ok = c.r.toFixed(3) + '|' + Math.hypot(c.x - W / 2, c.y - H / 2).toFixed(2);
        if (orbitIdx[ok] == null) orbitIdx[ok] = orbitN++;
        i = orbitIdx[ok];
      }
      if (c.outer) return;
      var info = infoFor(i, it.place);
      out.push({ i: it.idx, a: info.a, ci: pal ? (it.pci != null ? it.pci : info.ci) : 0, form: info.form, ki: i, kind: info.kind, to: info.to, gr: info.gr });
    });
    return out;
  }

  return {
    DEF: DEF, MODES: MODES, FREE_MODES: FREE_MODES, FORMS4: FORMS4,
    GSIZES: GSIZES, GSHAPES: GSHAPES, GROTS: GROTS, TCOLS: TCOLS, CORDERS: CORDERS, SWMODES: SWMODES, BLENDS: BLENDS,
    SPOSS: SPOSS, PAGES: PAGES, FFITS: FFITS, FRESTS: FRESTS, ALIGNS: ALIGNS,
    MIN_R: MIN_R, MAX_CIRCLES: MAX_CIRCLES,
    makeRng: makeRng, normParams: normParams, generate: generate, assign: assign
  };
});
