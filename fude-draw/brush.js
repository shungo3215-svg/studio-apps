/* brush.js — 筆で描く（fude-draw）の計算部。DOM に触らない（Node でもブラウザでも動く UMD）。v0.5.0
 *
 * 入力: 線 = { points: [{x, y, t, pressure}, ...] }。x,y は世界座標（px）、t は ms、pressure は 0〜1（マウスは 1）。
 * 設定 S = { width, speed, enter, exit, kasure, seed }。
 *   width  太さ px（2〜120）
 *   speed  速さで細く（0〜100）。速く引くほど細い。0 で速さの影響なし
 *   enter  入り（0〜100）。始点側を細くする量。100 で点から始まる
 *   exit   抜き（0〜100）。終点側を細くする量
 *   kasure かすれ（0〜100）。輪郭を毛の筋に割り、終点側と速い所ほど筋の間が空く。0 で割らない
 *   seed   かすれの乱数の種。同じ点列・設定・種なら出力は完全に同じ
 *   （v0.3.0 で追加。無ければ従来と同じ値で読む＝古い JSON・SVG はそのまま同じ形になる）
 *   bristles 毛先の数（0〜60。0 は太さに合わせた本数）。かすれ > 0 の時の筋の数
 *   flat     平たさ（0〜100）。筆の傾き angle の向きに引く時だけ細く、直角に引く時に最も太い
 *   angle    筆の傾き（0〜180°）。平たさが 0 の時は効かない
 *   swell    太さのゆれ（0〜100）。線に沿って太さが自然にゆらぐ量
 *   smooth   なめらかさ（0〜100）。手ぶれを均す量（30 が従来）
 *   pressure 筆圧への反応（0〜100）。ペンの筆圧が太さに効く量（100 が従来。マウスは筆圧が一定なので変わらない）
 *   rough    輪郭のざらつき（0〜100）。外側の輪郭の細かい凹凸
 *   （v0.4.0: 線 stroke.s に筆の値を持たせると、その線だけそれで描く。種だけは全体の設定のまま）
 *   （v0.5.0: 線 stroke.cb に「自分の筆」を持たせると、輪郭の塗りではなく持ち込んだ図形を線に沿って置く／伸ばして曲げる。
 *     散布ブラシ = 図形を線に沿って、間隔 bspace・サイズ bsize・回転 brot で置く。アートブラシ = 図形を線の長さに合わせて伸ばし曲げる（幅 bwidth・向き bdir）。
 *     どちらも太さ・速さで細く・入り・抜き・筆圧・ゆれ・手ぶれの補正は組み込みの筆と同じ幅の計算を使う。図形は塗りだけ（SVG）か PNG（<image>））
 *
 * 形の作り方（prepare → outline）:
 *   1. 重複点を除き、[1,2,1]/4 の平滑化を3回かけ、弧長で等間隔に取り直す（時刻・筆圧・速さも補間）
 *   2. 幅 = 太さ × 筆圧 × 速さ係数（遅いと太く速いと細い）× 入り（打ち込みで膨らんでから落ち着く）× 抜き（尖った先まで細る）
 *   3. かすれ 0 は中心線の左右へ幅の半分ずつ出した閉じた輪郭 1 つ。
 *      かすれ > 0 は輪郭を、太さに比例した本数（太さ/2.5・8〜40）の筋（毛）に割り、尽きた筋の所だけを白くする。
 *      生きている筋の幅は「幅/本数」のまま（細くしない）。外側の 2 本は尽きないので、外形の幅は保たれる。
 *      尽きる順序は筋ごとの乱数（種）で決め、最初の分は隣り合わない内側の筋（白い筋が 1 本ずつ入る）。
 *      尽きた筋の本数は、弧長と速さに比例する消費 C と抜きの位置から、なめらかに（1 本ずつ）増える。一度尽きた筋は戻らない。
 *      書き始めの 15% はべた塗り。どのかすれでも線の終わりまで最低 3 本は残る。外側の輪郭は、かすれに比例して少し揺らす。
 *      出力は塗りだけの閉じた path（線なし）
 * 再生は、完成した形（prepare の結果）を時刻で切る。幅・墨の量は弧長で決まるので、伸びている途中でも割れ方が変わらない。
 */
(function (root) {
  'use strict';

  var STEP_MIN = 2.5, STEP_MAX = 8;
  var SPEED_FULL = 1.2;          // 世界座標 px/ms。これ以上は「いちばん速い」
  var MIN_DT = 4;                // 速さを出す時の時間の下限 ms
  var MIN_STROKE_MS = 50;        // 点だけの線の再生時間 ms
  var GAP_MAX = 400;             // 筆と筆の間の待ち時間の上限 ms
  var K = 0.5523;                // 円弧を3次ベジェで近似する定数

  var RANGES = { width: [2, 120], speed: [0, 100], enter: [0, 100], exit: [0, 100], kasure: [0, 100], seed: [0, 4294967295] };
  var OPT_RANGES = { bristles: [0, 60], flat: [0, 100], angle: [0, 180], swell: [0, 100], smooth: [0, 100], pressure: [0, 100], rough: [0, 100],
    bsize: [10, 400], bspace: [10, 500], brot: [-180, 180], bref: [0, 1], bwidth: [10, 400], bdir: [0, 3] };
  var OPT_DEFAULTS = { bristles: 0, flat: 0, angle: 0, swell: 0, smooth: 30, pressure: 100, rough: 0,
    bsize: 100, bspace: 100, brot: 0, bref: 0, bwidth: 100, bdir: 0 };
  /* 自分の筆（v0.5.0）の数値。bsize/bspace/brot/bref は散布ブラシ、bwidth/bdir はアートブラシ。組み込みの筆には効かない */
  var CUSTOM_KEYS = ['bsize', 'bspace', 'brot', 'bref', 'bwidth', 'bdir'];

  function defaults() { return Object.assign({ width: 32, speed: 60, enter: 50, exit: 60, kasure: 40, seed: 1 }, OPT_DEFAULTS); }
  /* 古い設定（v0.2.x 以前）に無い項目を従来と同じ値で補う */
  function norm(S) {
    var o = {}, k;
    for (k in S) o[k] = S[k];
    for (k in OPT_DEFAULTS) if (!fin(o[k])) o[k] = OPT_DEFAULTS[k];
    return o;
  }
  function bandsOf(S) { return S.bristles > 0 ? clamp(Math.round(S.bristles), 4, 60) : nBands(S.width); }
  function fin(v) { return typeof v === 'number' && isFinite(v); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v) { return String(Math.round(v * 100) / 100 + 0); }

  /* ---------- 乱数（種つき・決定的） ---------- */
  function mix(h, v) {
    h = Math.imul(h ^ (v | 0), 0x9E3779B1);
    h ^= h >>> 15;
    h = Math.imul(h, 0x85EBCA77);
    h ^= h >>> 13;
    return h | 0;
  }
  function hash01(a, b, c, d) {
    var h = mix(mix(mix(mix(0x1234567, a), b), c), d);
    h = mix(h, 0x5bd1e995);
    return (h >>> 0) / 4294967296;
  }
  /* 線の上の位置 s（px）での 0〜1 の値（平均 0.5）。波長 wl の波と、その 0.35 倍の細かい波の合成 */
  function noise(seed, idx, band, s, wl) {
    function oct(cell, salt) {
      var x = s / cell, i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
      var a = hash01(seed, idx * 64 + band, salt, i), b = hash01(seed, idx * 64 + band, salt, i + 1);
      return a + (b - a) * u;
    }
    return 0.8 * oct(wl, 1) + 0.2 * oct(wl * 0.35, 2);
  }
  function nBands(W) { return clamp(Math.round(W / 2.5), 8, 40); }

  /* ---------- 点列の整理 ---------- */
  function clean(points) {
    var out = [], i, p;
    for (i = 0; i < (points || []).length; i++) {
      p = points[i];
      if (!p || !fin(p.x) || !fin(p.y)) continue;
      out.push({ x: p.x, y: p.y, t: fin(p.t) ? p.t : 0, pr: clamp(fin(p.pressure) ? p.pressure : 1, 0.1, 1) });
    }
    return out;
  }
  function dedupe(pts, eps) {
    var out = [], i, last;
    for (i = 0; i < pts.length; i++) {
      last = out[out.length - 1];
      if (!last || Math.hypot(pts[i].x - last.x, pts[i].y - last.y) > eps) out.push({ x: pts[i].x, y: pts[i].y, t: pts[i].t, pr: pts[i].pr });
    }
    if (out.length && pts.length) out[out.length - 1].t = Math.max(out[out.length - 1].t, pts[pts.length - 1].t);
    return out;
  }
  function smooth(pts, passes) {
    var n = pts.length, p, i, a, b, c;
    if (n < 3) return pts;
    for (p = 0; p < passes; p++) {
      a = pts.map(function (q) { return { x: q.x, y: q.y, t: q.t, pr: q.pr }; });
      for (i = 1; i < n - 1; i++) {
        b = pts[i - 1]; c = pts[i + 1];
        a[i].x = (b.x + 2 * pts[i].x + c.x) / 4; a[i].y = (b.y + 2 * pts[i].y + c.y) / 4;
        a[i].pr = (b.pr + 2 * pts[i].pr + c.pr) / 4;
      }
      pts = a;
    }
    return pts;
  }
  function smoothArr(arr, passes) {
    var p, i, n = arr.length, a;
    for (p = 0; p < passes; p++) {
      a = arr.slice();
      for (i = 1; i < n - 1; i++) a[i] = (arr[i - 1] + 2 * arr[i] + arr[i + 1]) / 4;
      arr = a;
    }
    return arr;
  }

  /* 完成した形。samples = 弧長で等間隔の点 {x,y,t,w,nx,ny,s,sp,pos}（t は線の始まりからの ms） */
  function prepare(points, S) {
    S = norm(S);
    var raw = clean(points), W = S.width, ks = clamp(S.speed, 0, 100) / 100;
    if (!raw.length) return null;
    var t0 = raw[0].t;
    raw.forEach(function (p) { p.t -= t0; });
    var pts = smooth(dedupe(raw, 0.4), Math.round(clamp(S.smooth, 0, 100) / 10)), n = pts.length, i;
    var cum = [0];
    for (i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    var total = cum[n - 1];
    var duration = raw[raw.length - 1].t;
    if (n === 1 || total < 0.5) {
      var r = Math.max(0.5, W * pts[0].pr * 0.5 * 0.7);
      return { dot: true, x: pts[0].x, y: pts[0].y, r: r, total: 0, duration: duration, samples: [{ x: pts[0].x, y: pts[0].y, t: 0, w: r * 2, nx: 0, ny: -1, s: 0, sp: 0, pos: 0, C: 0, xz: 0 }] };
    }
    var vel = [];
    for (i = 0; i < n; i++) {
      var a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      var dt = Math.max(MIN_DT, b.t - a.t);
      vel.push(clamp((Math.hypot(b.x - a.x, b.y - a.y) / dt) / SPEED_FULL, 0, 1));
    }
    vel = smoothArr(vel, 4);
    var step = clamp(W * 0.3, STEP_MIN, STEP_MAX);
    var cnt = Math.max(2, Math.ceil(total / step) + 1), samples = [], k, s, j = 0, f;
    for (k = 0; k < cnt; k++) {
      s = total * k / (cnt - 1);
      while (j < n - 2 && cum[j + 1] < s) j++;
      var seg = cum[j + 1] - cum[j];
      f = seg > 0 ? clamp((s - cum[j]) / seg, 0, 1) : 0;
      var p0 = pts[j], p1 = pts[j + 1];
      samples.push({
        x: p0.x + (p1.x - p0.x) * f, y: p0.y + (p1.y - p0.y) * f,
        t: p0.t + (p1.t - p0.t) * f, pr: p0.pr + (p1.pr - p0.pr) * f,
        sp: vel[j] + (vel[j + 1] - vel[j]) * f, s: s, pos: s / total
      });
    }
    samples[0].t = 0; samples[cnt - 1].t = Math.max(samples[cnt - 1].t, duration);
    var taperIn = Math.min(total * 0.3, W * 3), taperOut = Math.min(total * 0.4, W * 6);
    var en = clamp(S.enter, 0, 100) / 100, ex = clamp(S.exit, 0, 100) / 100, C = 0;
    var fl = clamp(S.flat, 0, 100) / 100, ang = clamp(S.angle, 0, 180) * Math.PI / 180, sw = clamp(S.swell, 0, 100) / 100, pw = clamp(S.pressure, 0, 100) / 100, sd0 = S.seed | 0;
    samples.forEach(function (q, idx) {
      var A = samples[Math.max(0, idx - 1)], B = samples[Math.min(cnt - 1, idx + 1)];
      var tx = B.x - A.x, ty = B.y - A.y, tl = Math.hypot(tx, ty) || 1;
      q.nx = ty / tl; q.ny = -tx / tl;      // 進行方向の左（画面上の向きで一貫していればよい）
      if (idx > 0) C += (q.s - samples[idx - 1].s) * (1 + 3 * q.sp) / (W * 34);   // 墨の消費: 弧長と速さに比例
      q.C = C;
      var xe = clamp(q.s / taperIn, 0, 1), xx = clamp((total - q.s) / taperOut, 0, 1);
      q.xz = 1 - xx;                         // 抜きの区間の中の位置（0 = 区間の外、1 = 先端）
      var ramp = 1 - en * (1 - Math.sin(Math.min(1, xe / 0.4) * Math.PI / 2));
      var bulge = 0.3 * en * Math.pow(Math.sin(Math.PI * xe), 2);   // 打ち込みで膨らんでから落ち着く（入り 0 なら 0）
      var fe = Math.max(0.04, ramp + bulge);
      var fx = Math.max(0.02, 1 - ex * (1 - Math.sin(xx * Math.PI / 2)));
      var wf = 1 + ks * (0.4 * (1 - q.sp) - 0.75 * q.sp);          // 遅い所は太く、速い所は細く
      var prr = 1 - pw * (1 - q.pr);                                 // 筆圧への反応（100 で筆圧どおり・0 で筆圧を無視）
      var ff = fl > 0 ? (1 - fl) + fl * (0.1 + 0.9 * Math.abs(Math.sin(Math.atan2(ty, tx) - ang))) : 1;   // 平筆: 傾きの向きに引くと細い
      var sf = sw > 0 ? Math.max(0.3, 1 + sw * 0.7 * (noise(sd0, 3, 9, q.s, W * 2.5) - 0.5) * 2) : 1;     // 太さのゆれ
      q.w = Math.max(0, W * prr * wf * fe * fx * ff * sf);
    });
    return { dot: false, total: total, duration: duration, samples: samples };
  }

  /* 時刻 tl（線の始まりから ms）までに切る。最後の点は前後から補間する */
  function cut(samples, tl) {
    var n = samples.length, i;
    if (tl >= samples[n - 1].t) return samples;
    if (tl <= samples[0].t) return [samples[0]];
    for (i = 1; i < n; i++) if (samples[i].t > tl) break;
    var a = samples[i - 1], b = samples[i], f = b.t > a.t ? (tl - a.t) / (b.t - a.t) : 0;
    function L(u, v) { return u + (v - u) * f; }
    var nx = L(a.nx, b.nx), ny = L(a.ny, b.ny), nl = Math.hypot(nx, ny) || 1;
    return samples.slice(0, i).concat([{ x: L(a.x, b.x), y: L(a.y, b.y), t: tl, w: L(a.w, b.w), nx: nx / nl, ny: ny / nl, s: L(a.s, b.s), sp: L(a.sp, b.sp), pos: L(a.pos, b.pos), C: L(a.C, b.C), xz: L(a.xz, b.xz) }]);
  }

  /* ---------- path の文字列 ---------- */
  function pt(p) { return num(p[0]) + ' ' + num(p[1]); }
  /* アンカーを減らす（Illustrator で重くしない）。先頭・末尾と THIN 点ごとだけ残す。幅や筋の有無は間引く前の点で決めてある */
  var THIN = 3;
  function thin(P) {
    var out = [], i;
    for (i = 0; i < P.length; i++) if (i % THIN === 0 || i < 3 || i === P.length - 1) out.push(P[i]);   // 始めの 3 点は残す（筆の入り口の丸み）
    return out;
  }
  /* 点列を通る Catmull-Rom を3次ベジェにして 'C…' の連なりで返す（先頭点は含めない） */
  function curve(P) {
    var n = P.length, i, out = '';
    if (n < 2) return '';
    if (n === 2) return 'L' + pt(P[1]);
    for (i = 0; i < n - 1; i++) {
      var p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(n - 1, i + 2)];
      out += 'C' + pt([p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]) + ' ' + pt([p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]) + ' ' + pt(p2);
    }
    return out;
  }
  /* 端の丸め。A から B へ、中心 c・外向き dir（単位）・半径 r の半円 */
  function cap(A, B, c, dir, r) {
    var ux = (A[0] - c[0]) / r, uy = (A[1] - c[1]) / r, M = [c[0] + dir[0] * r, c[1] + dir[1] * r], k = K * r;
    return 'C' + pt([A[0] + dir[0] * k, A[1] + dir[1] * k]) + ' ' + pt([M[0] + ux * k, M[1] + uy * k]) + ' ' + pt(M) +
      'C' + pt([M[0] - ux * k, M[1] - uy * k]) + ' ' + pt([B[0] + dir[0] * k, B[1] + dir[1] * k]) + ' ' + pt(B);
  }
  function dotPath(x, y, r) {
    var k = K * r;
    return 'M' + pt([x + r, y]) + 'C' + pt([x + r, y + k]) + ' ' + pt([x + k, y + r]) + ' ' + pt([x, y + r]) +
      'C' + pt([x - k, y + r]) + ' ' + pt([x - r, y + k]) + ' ' + pt([x - r, y]) +
      'C' + pt([x - r, y - k]) + ' ' + pt([x - k, y - r]) + ' ' + pt([x, y - r]) +
      'C' + pt([x + k, y - r]) + ' ' + pt([x + r, y - k]) + ' ' + pt([x + r, y]) + 'Z';
  }
  function edge(q, frac) { return [q.x + q.nx * q.w * frac, q.y + q.ny * q.w * frac]; }

  /* 切った点列から塗りの path（'M…Z' を並べた d）を作る。作れなければ '' */
  function outline(prep, samples, S, idx) {
    S = norm(S);
    var n = samples.length, i, d = '';
    if (!n) return '';
    if (prep.dot) return dotPath(prep.x, prep.y, prep.r);
    if (n < 2) return '';
    var kk = clamp(S.kasure, 0, 100) / 100;
    var ro = clamp(S.rough, 0, 100) / 100, rseed = S.seed | 0, RW = Math.max(6, S.width * 0.5);
    function rj(q, sd) { return ro * S.width * 0.07 * Math.min(1, q.w / S.width) * (noise(rseed, idx, 110 + sd, q.s, RW) - 0.5) * 2; }   // 輪郭のざらつき（外へ出る量）
    function edgeR(q, frac) {
      var o = q.w * frac + (ro > 0 ? (frac < 0 ? -rj(q, 0) : rj(q, 1)) : 0);
      return [q.x + q.nx * o, q.y + q.ny * o];
    }
    if (kk === 0) {
      var L = [], R = [];
      for (i = 0; i < n; i++) { L.push(edgeR(samples[i], 0.5)); R.push(edgeR(samples[i], -0.5)); }
      L = thin(L); R = thin(R); R.reverse(); n = L.length;
      var e = samples[samples.length - 1], s0 = samples[0];
      // 端は半径 w/2 の半円（外向き = 進行方向 (-ny, nx) と、その逆）。幅がほぼ 0 なら直線で閉じる
      var dirEnd = [-e.ny, e.nx], dirStart = [s0.ny, -s0.nx];
      d = 'M' + pt(L[0]) + curve(L);
      d += e.w > 0.6 ? cap(L[n - 1], R[0], [e.x, e.y], dirEnd, e.w / 2) : 'L' + pt(R[0]);
      d += curve(R);
      d += s0.w > 0.6 ? cap(R[R.length - 1], L[0], [s0.x, s0.y], dirStart, s0.w / 2) : '';
      return d + 'Z';
    }
    var W = S.width, N = bandsOf(S), seed = S.seed | 0, ex = clamp(S.exit, 0, 100) / 100, b, runLo, runHi;
    var ord = deathOrder(seed, idx, N), nose = 0.45 * W, OV = 0.12;      // OV: 隣の筋との重なり（継ぎ目の白線を出さない）
    function edgeJ(q, frac) {
      var a = 2 * Math.abs(frac), sd = frac < 0 ? 0 : 1;
      var rc = Math.sqrt(1 - Math.pow(1 - clamp(q.s / nose, 0, 1), 2));
      var w = q.w * rc, j = kk * W * 0.05 * a * a * Math.min(1, q.w / W) * (noise(seed, idx, 100 + sd, q.s, W * 1.2) - 0.5) * 2;
      var o = w * frac + (frac < 0 ? -j : j) + (ro > 0 && a > 0.99 ? (frac < 0 ? -rj(q, 0) : rj(q, 1)) : 0);          // 外側の輪郭だけ揺らす
      return [q.x + q.nx * o, q.y + q.ny * o];
    }
    var K = samples.map(function (q) { return deadCount(q, kk, ex, N, ord.Kb); });
    for (b = 0; b < N; b++) {
      var fl = clamp(-0.5 + (b - OV) / N, -0.5, 0.5), fh = clamp(-0.5 + (b + 1 + OV) / N, -0.5, 0.5);
      runLo = []; runHi = [];
      for (i = 0; i <= n; i++) {
        var on = i < n && ord.rank[b] >= K[i];
        if (on) { runLo.push(edgeJ(samples[i], fl)); runHi.push(edgeJ(samples[i], fh)); }
        else {
          if (runLo.length >= 3) {
            runLo = thin(runLo); runHi = thin(runHi); runHi.reverse();
            d += 'M' + pt(runLo[0]) + curve(runLo) + 'L' + pt(runHi[0]) + curve(runHi) + 'Z';
          }
          runLo = []; runHi = [];
        }
      }
    }
    return d;
  }
  function smoothstep(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }
  /* 筋が尽きる順序。内側の筋（1..N-2）だけが尽きる（外側の 2 本は外形として残る）。
     先頭の Kb 本は隣り合わない筋（白い筋が 1 本ずつ入る）、その後に残りの内側の筋。rank[b] = 順番（外側は Infinity） */
  function deathOrder(seed, idx, N) {
    var rank = [], chosen = [], b, step = 0, cand, best, bv, k;
    for (b = 0; b < N; b++) rank.push(Infinity);
    var taken = {};
    for (;;) {
      cand = [];
      for (b = 1; b < N - 1; b++) if (!taken[b] && !taken[b - 1] && !taken[b + 1]) cand.push(b);
      if (!cand.length) break;
      best = cand[0]; bv = -1;
      for (k = 0; k < cand.length; k++) { var v = hash01(seed, idx, cand[k], 31 + step); if (v > bv) { bv = v; best = cand[k]; } }
      taken[best] = true; chosen.push(best); step++;
    }
    var Kb = chosen.length, rest = [];
    for (b = 1; b < N - 1; b++) if (!taken[b]) rest.push(b);
    rest.sort(function (a, c) { return hash01(seed, idx, a, 57) - hash01(seed, idx, c, 57); });
    chosen.concat(rest).forEach(function (bb, r) { rank[bb] = r; });
    return { rank: rank, Kb: Kb };
  }
  /* 点 q で尽きている筋の本数。消費 C（弧長と速さに比例）と抜きの位置から、1 本ずつなめらかに増える（弧長で単調）。
     書き始めの 15% は 0。どのかすれでも N-3 を超えない（最低 3 本残る） */
  function deadCount(q, kk, ex, N, Kb) {
    var d = clamp(kk * 1.8 * q.C * smoothstep((q.pos - 0.15) / 0.25), 0, 1);
    var e = ex * Math.min(1, 0.4 + kk) * Math.pow(clamp((q.xz - 0.35) / 0.65, 0, 1), 1.3);
    return Math.min(N - 3, Math.floor(d * Kb + 1e-9) + Math.floor(e * (N - 3 - Kb) + 1e-9));
  }
  /* 検査・確認用: 筋ごとの有無。on[b][i] は samples[i] で筋 b が描かれるか */
  function presence(prep, S, idx) {
    S = norm(S);
    var W = S.width, N = bandsOf(S), kk = clamp(S.kasure, 0, 100) / 100, ex = clamp(S.exit, 0, 100) / 100, seed = S.seed | 0, on = [], b;
    var ord = deathOrder(seed, idx, N), K = prep.samples.map(function (q) { return kk === 0 ? 0 : deadCount(q, kk, ex, N, ord.Kb); });
    for (b = 0; b < N; b++) on.push(K.map(function (k) { return ord.rank[b] >= k; }));
    return { N: N, on: on, samples: prep.samples, total: prep.total };
  }


  /* ---------- 筆の一覧。選ぶと設定の数値がこの値になる（そのあと数値を直接変えてよい） ---------- */
  var BRUSHES = [
    { id: 'standard', name: '標準の筆', v: { width: 32, speed: 60, enter: 50, exit: 60, kasure: 40, bristles: 13, flat: 0, angle: 0, swell: 0, smooth: 30, pressure: 100, rough: 0 } },
    { id: 'menso', name: '細い面相筆', v: { width: 6, speed: 25, enter: 30, exit: 90, kasure: 0, bristles: 8, flat: 0, angle: 0, swell: 15, smooth: 60, pressure: 100, rough: 0 } },
    { id: 'hake', name: '太い刷毛', v: { width: 96, speed: 20, enter: 10, exit: 25, kasure: 60, bristles: 44, flat: 0, angle: 0, swell: 0, smooth: 50, pressure: 100, rough: 35 } },
    { id: 'kasure', name: 'かすれた筆', v: { width: 64, speed: 35, enter: 10, exit: 70, kasure: 100, bristles: 18, flat: 0, angle: 0, swell: 10, smooth: 30, pressure: 100, rough: 25 } },
    { id: 'hira', name: '平筆', v: { width: 46, speed: 0, enter: 0, exit: 0, kasure: 0, bristles: 13, flat: 92, angle: 40, swell: 0, smooth: 50, pressure: 100, rough: 0 } },
    { id: 'futo', name: '入りと抜きの強い太筆', v: { width: 72, speed: 90, enter: 90, exit: 95, kasure: 20, bristles: 22, flat: 0, angle: 0, swell: 30, smooth: 30, pressure: 100, rough: 10 } },
    { id: 'pen', name: '太さが一定のペン', v: { width: 10, speed: 0, enter: 0, exit: 0, kasure: 0, bristles: 8, flat: 0, angle: 0, swell: 0, smooth: 70, pressure: 0, rough: 0 } },
    { id: 'zarazara', name: '輪郭がざらついた筆', v: { width: 30, speed: 40, enter: 40, exit: 50, kasure: 15, bristles: 14, flat: 0, angle: 0, swell: 45, smooth: 20, pressure: 100, rough: 85 } },
    { id: 'yure', name: '太さが大きくゆれる筆', v: { width: 36, speed: 0, enter: 20, exit: 45, kasure: 0, bristles: 13, flat: 0, angle: 0, swell: 100, smooth: 50, pressure: 100, rough: 0 } }
  ];
  function brushValues(id) {
    for (var i = 0; i < BRUSHES.length; i++) if (BRUSHES[i].id === id) return Object.assign({}, BRUSHES[i].v);
    return null;
  }

  /* ---------- 時間 ---------- */
  /* 筆と筆の間の待ち時間を GAP_MAX に詰めた時間割。items[i] = {start, end}（再生時間 ms） */
  function timeline(strokes) {
    var items = [], cursor = 0, prevEnd = null, i;
    for (i = 0; i < (strokes || []).length; i++) {
      var pts = clean(strokes[i] && strokes[i].points);
      if (!pts.length) { items.push({ start: cursor, end: cursor, dur: 0, empty: true }); continue; }
      var a = pts[0].t, b = pts[pts.length - 1].t, dur = Math.max(b - a, MIN_STROKE_MS), start = cursor;
      if (prevEnd !== null) start = cursor + Math.min(Math.max(0, a - prevEnd), GAP_MAX);
      items.push({ start: start, end: start + dur, dur: dur, empty: false });
      cursor = start + dur; prevEnd = b;
    }
    return { items: items, total: cursor };
  }

  /* 線が自分の筆の値（stroke.s）を持つ時は、全体の設定 S（種はここから）にそれを重ねる。持たなければ S のまま */
  function eff(stroke, S) { return stroke && stroke.s ? Object.assign({}, S, stroke.s, { seed: S.seed }) : S; }

  /* 設定 S の prepare の結果を線ごとにとっておく（再生の1コマごとに作り直さない） */
  var prepCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function getPrep(stroke, S) {
    var sig = [S.width, S.speed, S.enter, S.exit, S.smooth, S.flat, S.angle, S.swell, S.pressure, S.seed].join('|'), hit = prepCache && prepCache.get(stroke);
    if (hit && hit.sig === sig && hit.n === stroke.points.length) return hit.prep;
    var prep = prepare(stroke.points, S);
    if (prepCache) prepCache.set(stroke, { sig: sig, n: stroke.points.length, prep: prep });
    return prep;
  }
  var fullCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function fullPath(stroke, S, idx, prep) {
    var sig = [S.width, S.speed, S.enter, S.exit, S.kasure, S.seed, idx, S.smooth, S.flat, S.angle, S.swell, S.pressure, S.bristles, S.rough].join('|'), hit = fullCache && fullCache.get(stroke);
    if (hit && hit.sig === sig && hit.n === stroke.points.length) return hit.d;
    var d = outline(prep, prep.samples, S, idx);
    if (fullCache) fullCache.set(stroke, { sig: sig, n: stroke.points.length, d: d });
    return d;
  }

  /* ==========================================================================
     自分の筆（v0.5.0）。持ち込んだ図形（SVG の塗り・または PNG）を筆にする
       図形 g（保存形）
         vector: { type:'vector', w, h, shapes:[{ f:'#rrggbb', o:不透明度 0〜1, r:0|1(evenodd), subs:[{ z:0|1, p:[x,y], s:[[x,y] | [x1,y1,x2,y2,x,y], ...] }] }] }
                 座標は図形の外接の中心が原点（y は下向き）
         image : { type:'image', w, h, href:'data:image/png;base64,...' }（w,h は px。中心が原点）
       筆 { id, name, kind:'scatter'|'art', color:'ink'|'orig', g, v:{ 太さなど全部の数値 } }
     ========================================================================== */
  var MAX_SHAPES = 300, MAX_SEGS = 8000, MAX_HREF = 400000;
  var INST_CAP = 1200, INST_CAP_IMG = 400, SLICE_CAP = 150;

  function r2(v) { return Math.round(v * 100) / 100 + 0; }

  /* svg-in.js の parse の shapes → 保存形。塗りの無い図形（線だけ）は使えないので数えて返す */
  function graphicFromShapes(shapes) {
    var out = { type: 'vector', w: 0, h: 0, shapes: [] }, skipped = 0, segN = 0, i, j, k;
    var bb = [Infinity, Infinity, -Infinity, -Infinity];
    function grow(x, y) { if (x < bb[0]) bb[0] = x; if (y < bb[1]) bb[1] = y; if (x > bb[2]) bb[2] = x; if (y > bb[3]) bb[3] = y; }
    var work = [];
    for (i = 0; i < (shapes || []).length; i++) {
      var sh = shapes[i];
      if (!sh || !/^#[0-9a-fA-F]{6}$/.test(sh.fill || '')) { skipped++; continue; }
      var subs = [];
      for (j = 0; j < sh.subpaths.length; j++) {
        var sp = sh.subpaths[j], segs = sp.segs;
        if (!segs || !segs.length) continue;
        var st = segs[0].type === 'L' ? segs[0].a : segs[0].p0, s = [];
        grow(st[0], st[1]);
        for (k = 0; k < segs.length; k++) {
          var g = segs[k];
          if (g.type === 'L') { s.push([g.b[0], g.b[1]]); grow(g.b[0], g.b[1]); }
          else {
            s.push([g.p1[0], g.p1[1], g.p2[0], g.p2[1], g.p3[0], g.p3[1]]);
            for (var t = 1; t <= 8; t++) {   // 曲線の外接は 8 点の標本で見る
              var u = t / 8, m = 1 - u;
              grow(m * m * m * g.p0[0] + 3 * m * m * u * g.p1[0] + 3 * m * u * u * g.p2[0] + u * u * u * g.p3[0],
                m * m * m * g.p0[1] + 3 * m * m * u * g.p1[1] + 3 * m * u * u * g.p2[1] + u * u * u * g.p3[1]);
            }
          }
          segN++;
        }
        subs.push({ z: sp.closed ? 1 : 0, p: [st[0], st[1]], s: s });
      }
      if (!subs.length) { skipped++; continue; }
      work.push({ f: sh.fill.toUpperCase(), o: Math.max(0, Math.min(1, (sh.fillOpacity == null ? 1 : sh.fillOpacity) * (sh.opacity == null ? 1 : sh.opacity))), r: sh.fillRule === 'evenodd' ? 1 : 0, subs: subs });
    }
    if (!work.length) return { error: skipped ? '塗りのある図形がありません（線だけの図形は筆にできません。アウトライン化してください）' : '図形が見つかりませんでした', skipped: skipped };
    if (work.length > MAX_SHAPES) return { error: '図形が多すぎます（' + MAX_SHAPES + '個まで）', skipped: skipped };
    if (segN > MAX_SEGS) return { error: 'パスが細かすぎます（' + MAX_SEGS + '区間まで）', skipped: skipped };
    var cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
    out.w = r2(bb[2] - bb[0]); out.h = r2(bb[3] - bb[1]);
    if (!(out.w > 0) || !(out.h > 0)) return { error: '図形の大きさが 0 です', skipped: skipped };
    work.forEach(function (sh) {
      sh.subs.forEach(function (sb) {
        sb.p = [r2(sb.p[0] - cx), r2(sb.p[1] - cy)];
        sb.s = sb.s.map(function (a) { return a.length === 2 ? [r2(a[0] - cx), r2(a[1] - cy)] : [r2(a[0] - cx), r2(a[1] - cy), r2(a[2] - cx), r2(a[3] - cy), r2(a[4] - cx), r2(a[5] - cy)]; });
      });
      sh.o = Math.round(sh.o * 1000) / 1000;
    });
    out.shapes = work;
    return { g: out, skipped: skipped };
  }

  function validateGraphic(g) {
    var i, j, k, a, segN = 0;
    if (!g || typeof g !== 'object') return '図形がありません';
    if (!fin(g.w) || !fin(g.h) || g.w <= 0 || g.h <= 0 || g.w > 100000 || g.h > 100000) return '図形の大きさが不正です';
    if (g.type === 'image') {
      if (typeof g.href !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+\/=]+$/.test(g.href)) return 'PNG の形式が不正です';
      if (g.href.length > MAX_HREF) return 'PNG が大きすぎます';
      return true;
    }
    if (g.type !== 'vector') return '図形の種類が不正です';
    if (!Array.isArray(g.shapes) || !g.shapes.length || g.shapes.length > MAX_SHAPES) return '図形の数が不正です';
    for (i = 0; i < g.shapes.length; i++) {
      var sh = g.shapes[i];
      if (!sh || typeof sh.f !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(sh.f) || !fin(sh.o) || sh.o < 0 || sh.o > 1 || (sh.r !== 0 && sh.r !== 1) || !Array.isArray(sh.subs)) return '図形の塗りが不正です';
      for (j = 0; j < sh.subs.length; j++) {
        var sb = sh.subs[j];
        if (!sb || (sb.z !== 0 && sb.z !== 1) || !Array.isArray(sb.p) || sb.p.length !== 2 || !sb.p.every(fin) || !Array.isArray(sb.s)) return '図形のパスが不正です';
        segN += sb.s.length;
        if (segN > MAX_SEGS) return 'パスが細かすぎます';
        for (k = 0; k < sb.s.length; k++) {
          a = sb.s[k];
          if (!Array.isArray(a) || (a.length !== 2 && a.length !== 6) || !a.every(fin) || a.some(function (v) { return Math.abs(v) > 200000; })) return '図形のパスが不正です';
        }
      }
    }
    return true;
  }
  var KINDS = { scatter: 1, art: 1 };
  function validateCustomBrush(def) {
    if (!def || typeof def !== 'object') return '筆の形式が不正です';
    if (typeof def.id !== 'string' || !/^[a-z0-9]{3,12}$/.test(def.id)) return '筆の番号が不正です';
    if (typeof def.name !== 'string' || !def.name.length || def.name.length > 40) return '筆の名前が不正です';
    if (!KINDS[def.kind]) return '筆の種類が不正です';
    if (def.color !== 'ink' && def.color !== 'orig') return '筆の着色が不正です';
    var v = validateGraphic(def.g);
    if (v !== true) return '筆の図形: ' + v;
    if (!def.v || typeof def.v !== 'object') return '筆の数値がありません';
    v = validateSettings(Object.assign(defaults(), def.v));
    if (v !== true) return '筆の数値: ' + v;
    return true;
  }
  /* 筆の定義を新しく作る。数値 v は、その時点の太さなど全部の数値（SETTING_KEYS＋CUSTOM_KEYS） */
  function makeCustomBrush(id, name, kind, color, g, v) {
    return { id: id, name: name, kind: kind, color: color, g: g, v: Object.assign({}, v) };
  }
  /* 新しく作る筆の初期の数値（組み込みの筆と同じ項目。入り・抜き・速さは 0＝図形をそのまま見せる） */
  function customStartValues(kind) {
    var v = Object.assign(defaults(), { width: kind === 'art' ? 40 : 32, speed: 0, enter: 0, exit: 0, kasure: 0, smooth: 40, bspace: kind === 'art' ? 100 : 120, bristles: 13 });
    delete v.seed;
    return v;
  }

  /* ---------- 図形の描画 ---------- */
  function afPt(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
  /* 保存形の図形を行列 m で変換した path（曲線は曲線のまま） */
  function subD(sb, m) {
    var P = afPt(m, sb.p[0], sb.p[1]), d = 'M' + pt(P), i, a, q1, q2, q3;
    for (i = 0; i < sb.s.length; i++) {
      a = sb.s[i];
      if (a.length === 2) d += 'L' + pt(afPt(m, a[0], a[1]));
      else { q1 = afPt(m, a[0], a[1]); q2 = afPt(m, a[2], a[3]); q3 = afPt(m, a[4], a[5]); d += 'C' + pt(q1) + ' ' + pt(q2) + ' ' + pt(q3); }
    }
    return d + 'Z';   // 塗りは閉じる
  }
  function pushPath(parts, fill, op, rule, d, merge) {
    var last = parts[parts.length - 1];
    if (merge && last && last.kind === 'path' && last.merge && last.fill === fill && last.op === op && last.rule === rule) { last.d += d; return; }
    parts.push({ kind: 'path', d: d, fill: fill, op: op, rule: rule, merge: merge });
  }
  function shapeStyle(sh, colorMode) { return colorMode === 'orig' ? { fill: sh.f, op: sh.o < 0.999 ? sh.o : 1 } : { fill: null, op: 1 }; }
  function rectD(m, w, h) {
    var c = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(function (p) { return pt(afPt(m, p[0], p[1])); });
    return 'M' + c.join('L') + 'Z';
  }

  /* 太さの計算を済ませた点列 all（prepare の samples）から、線の上の位置 s の点を返す */
  function sampler(all, total) {
    var n = all.length, step = total / (n - 1);
    return function (s) {
      var f = clamp(s / step, 0, n - 1), i = Math.min(n - 2, Math.floor(f)), t = f - i, a = all[i], b = all[i + 1];
      var nx = a.nx + (b.nx - a.nx) * t, ny = a.ny + (b.ny - a.ny) * t, nl = Math.hypot(nx, ny) || 1;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, nx: nx / nl, ny: ny / nl };
    };
  }

  /* 散布ブラシ: 図形を線に沿って、間隔・サイズ・回転を付けて置く */
  function scatterParts(prep, samples, S, cb, revealS, dotMode) {
    var g = cb.g, parts = [], ref = Math.max(g.w, g.h), kS = S.bsize / 100, sp = S.bspace / 100, rot = S.brot * Math.PI / 180, follow = S.bref < 0.5;
    var cap = g.type === 'image' ? INST_CAP_IMG : INST_CAP, list = [], at, mult, tries;
    if (dotMode) {
      var q0 = samples[0];
      list.push({ x: q0.x, y: q0.y, D: q0.w * kS, th: rot });
    } else {
      at = sampler(prep.samples, prep.total);
      mult = 1;
      for (tries = 0; tries < 8; tries++) {
        list = [];
        var s = 0, over = false;
        while (s <= revealS + 1e-6) {
          var q = at(s), D = q.w * kS;
          if (D >= 0.5) {
            if (list.length >= cap) { over = true; break; }
            list.push({ x: q.x, y: q.y, D: D, th: (follow ? Math.atan2(q.nx, -q.ny) : 0) + rot });
          }
          s += Math.max(1.5, D * sp * mult);
        }
        if (!over) break;
        mult *= 2;
      }
    }
    list.forEach(function (it) {
      if (it.D < 0.5) return;
      var k = it.D / ref, c = Math.cos(it.th) * k, sn = Math.sin(it.th) * k, m = [c, sn, -sn, c, it.x, it.y];
      if (g.type === 'image') { parts.push({ kind: 'image', m: r6(m), hit: rectD(m, g.w, g.h) }); return; }
      g.shapes.forEach(function (sh) {
        var st = shapeStyle(sh, cb.color), d = '';
        sh.subs.forEach(function (sb) { d += subD(sb, m); });
        pushPath(parts, st.fill, st.op, sh.r ? 'evenodd' : 'nonzero', d, !sh.r);
      });
    });
    return parts;
  }
  function r6(m) { return m.map(function (v) { return Math.round(v * 10000) / 10000 + 0; }); }

  /* アートブラシで、図形の座標 (gx,gy) を（線に沿う a・線の左へ c）に分ける。向きは図形のどの辺が線の進む向きか */
  function acOf(dir, gx, gy) {
    return dir === 0 ? [gx, -gy] : dir === 1 ? [-gx, gy] : dir === 2 ? [-gy, -gx] : [gy, gx];
  }
  function invAc(dir, a, c) {
    return dir === 0 ? [a, -c] : dir === 1 ? [-a, c] : dir === 2 ? [-c, -a] : [c, a];
  }
  function affineFrom3(src, dst) {   // 3 点 → 3 点のアフィン行列 [a,b,c,d,e,f]
    var x0 = src[0][0], y0 = src[0][1], ux = src[1][0] - x0, uy = src[1][1] - y0, vx = src[2][0] - x0, vy = src[2][1] - y0;
    var det = ux * vy - uy * vx;
    if (Math.abs(det) < 1e-12) return null;
    var du = [dst[1][0] - dst[0][0], dst[1][1] - dst[0][1]], dv = [dst[2][0] - dst[0][0], dst[2][1] - dst[0][1]];
    var a = (du[0] * vy - dv[0] * uy) / det, c = (dv[0] * ux - du[0] * vx) / det;
    var b = (du[1] * vy - dv[1] * uy) / det, d = (dv[1] * ux - du[1] * vx) / det;
    return [a, b, c, d, dst[0][0] - a * x0 - c * y0, dst[0][1] - b * x0 - d * y0];
  }

  /* アートブラシ: 図形を線の長さに合わせて伸ばし、線に沿って曲げる。revealS までを見せる（伸びる途中でも図形の位置は変わらない） */
  function artParts(prep, samples, S, cb, revealS) {
    var g = cb.g, parts = [], dir = Math.round(S.bdir) | 0, kW = S.bwidth / 100, total = prep.total, at = sampler(prep.samples, total);
    var aExt = dir < 2 ? g.w : g.h, cExt = dir < 2 ? g.h : g.w, uMax = clamp(revealS / total, 0, 1), full = uMax >= 0.9999;
    var wMax = 0;
    prep.samples.forEach(function (q) { if (q.w > wMax) wMax = q.w; });
    function world(u, v) { var q = at(u * total), W = q.w * kW; return [q.x + q.nx * v * W, q.y + q.ny * v * W]; }
    if (g.type === 'image') {
      var n = clamp(Math.ceil(revealS / 4), 1, SLICE_CAP), i, uA, uB, srcA, hitD = '';
      for (i = 0; i < n; i++) {
        uA = uMax * i / n; uB = uMax * (i + 1) / n;
        var P00 = world(uA, -0.5), P10 = world(uB, -0.5), P01 = world(uA, 0.5), P11 = world(uB, 0.5);
        var a0 = (uA - 0.5) * aExt, a1 = (uB - 0.5) * aExt, ov = (a1 - a0) * 0.1, hc = cExt / 2;
        var I00 = invAc(dir, a0, -hc), I10 = invAc(dir, a1, -hc), I01 = invAc(dir, a0, hc);
        var m = affineFrom3([I00, I10, I01], [P00, P10, P01]);
        if (!m) continue;
        var cs = [invAc(dir, a0, -hc), invAc(dir, a1 + (i < n - 1 ? ov : 0), -hc), invAc(dir, a1 + (i < n - 1 ? ov : 0), hc), invAc(dir, a0, hc)];
        var x0 = Math.min.apply(null, cs.map(function (p) { return p[0]; })), x1 = Math.max.apply(null, cs.map(function (p) { return p[0]; }));
        var y0 = Math.min.apply(null, cs.map(function (p) { return p[1]; })), y1 = Math.max.apply(null, cs.map(function (p) { return p[1]; }));
        parts.push({ kind: 'image', m: r6(m), clip: [r2(x0), r2(y0), r2(x1 - x0), r2(y1 - y0)], hit: 'M' + [P00, P10, P11, P01].map(pt).join('L') + 'Z' });
      }
      return parts;
    }
    var budget = 14000, stepPx = 3, tries, pxA = total / aExt, pxC = wMax * kW / cExt;
    for (tries = 0; tries < 5; tries++) {
      var count = 0, shapesOut = [];
      g.shapes.forEach(function (sh) {
        var d = '';
        sh.subs.forEach(function (sb) {
          var poly = [], cur = [sb.p[0], sb.p[1]];
          poly.push(cur);
          sb.s.forEach(function (a) {
            var end = a.length === 2 ? [a[0], a[1]] : [a[4], a[5]], n1;
            var pa = acOf(dir, cur[0], cur[1]);
            if (a.length === 2) {
              var ea = acOf(dir, end[0], end[1]);
              n1 = Math.abs(ea[0] - pa[0]) * pxA < 0.5 ? 1 : clamp(Math.ceil(Math.abs(ea[0] - pa[0]) * pxA / stepPx), 1, 80);
              for (var t = 1; t < n1; t++) poly.push([cur[0] + (end[0] - cur[0]) * t / n1, cur[1] + (end[1] - cur[1]) * t / n1]);
            } else {
              var c1 = acOf(dir, a[0], a[1]), c2 = acOf(dir, a[2], a[3]), c3 = acOf(dir, a[4], a[5]);
              var la = Math.abs(c1[0] - pa[0]) + Math.abs(c2[0] - c1[0]) + Math.abs(c3[0] - c2[0]), lc = Math.abs(c1[1] - pa[1]) + Math.abs(c2[1] - c1[1]) + Math.abs(c3[1] - c2[1]);
              n1 = clamp(Math.ceil(Math.max(la * pxA / stepPx, lc * pxC / (2 * stepPx))), 2, 64);
              for (var t2 = 1; t2 < n1; t2++) {
                var u = t2 / n1, mu = 1 - u, b0 = mu * mu * mu, b1 = 3 * mu * mu * u, b2 = 3 * mu * u * u, b3 = u * u * u;
                poly.push([b0 * cur[0] + b1 * a[0] + b2 * a[2] + b3 * a[4], b0 * cur[1] + b1 * a[1] + b2 * a[3] + b3 * a[5]]);
              }
            }
            poly.push(end); cur = end;
          });
          if (!full) poly = clipByA(poly, dir, (uMax - 0.5) * aExt);
          if (poly.length < 3) return;
          var pts = [], last = null;
          poly.forEach(function (p) {
            var ac = acOf(dir, p[0], p[1]), P = world(clamp(ac[0] / aExt + 0.5, 0, 1), ac[1] / cExt), key = pt(P);
            if (key !== last) { pts.push(key); last = key; }
          });
          if (pts.length < 3) return;
          count += pts.length;
          d += 'M' + pts.join('L') + 'Z';
        });
        if (d) shapesOut.push({ sh: sh, d: d });
      });
      if (count <= budget || tries === 4) {
        shapesOut.forEach(function (o) {
          var st = shapeStyle(o.sh, cb.color);
          pushPath(parts, st.fill, st.op, o.sh.r ? 'evenodd' : 'nonzero', o.d, !o.sh.r);
        });
        return parts;
      }
      stepPx *= 2;
    }
    return parts;
  }
  /* 多角形を「線に沿う座標 a が aMax 以下」の側だけに切る（伸びる途中の図形） */
  function clipByA(poly, dir, aMax) {
    var out = [], n = poly.length, i;
    function aOf(p) { return acOf(dir, p[0], p[1])[0]; }
    for (i = 0; i < n; i++) {
      var P = poly[i], Q = poly[(i + 1) % n], ap = aOf(P), aq = aOf(Q), inP = ap <= aMax, inQ = aq <= aMax;
      if (inP) out.push(P);
      if (inP !== inQ) { var f = (aMax - ap) / (aq - ap); out.push([P[0] + (Q[0] - P[0]) * f, P[1] + (Q[1] - P[1]) * f]); }
    }
    return out;
  }

  /* 自分の筆の線 1 本を、始まりから localT ms まで描いた部品の並び（path と image）。全部なら省略 */
  var customCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function customKey(S, cb) {
    return [S.width, S.speed, S.enter, S.exit, S.smooth, S.flat, S.angle, S.swell, S.pressure, S.seed, S.bsize, S.bspace, S.brot, S.bref, S.bwidth, S.bdir, cb.id, cb.kind, cb.color].join('|');
  }
  function customParts(stroke, S, localT) {
    var cb = stroke.cb, prep = getPrep(stroke, S), whole = localT == null || (prep && localT >= prep.duration), sig, hit;
    if (!prep) return [];
    if (whole && customCache) {
      sig = customKey(S, cb); hit = customCache.get(stroke);
      if (hit && hit.sig === sig && hit.n === stroke.points.length) return hit.parts;
    }
    var parts;
    if (prep.dot) {
      if (!whole && !(localT > 0)) return [];
      parts = scatterParts(prep, prep.samples, S, cb, 0, true);
    } else {
      var samples = whole ? prep.samples : cut(prep.samples, localT), revealS = samples[samples.length - 1].s;
      parts = cb.kind === 'art' ? artParts(prep, samples, S, cb, revealS) : scatterParts(prep, samples, S, cb, revealS, false);
    }
    if (whole && customCache) customCache.set(stroke, { sig: sig, n: stroke.points.length, parts: parts });
    return parts;
  }
  function partsD(parts) { return parts.map(function (p) { return p.kind === 'path' ? p.d : (p.hit || ''); }).join(''); }

  /* 画面・書き出し用の SVG 要素列。items = pathsAt の結果。画像は 1 本の線につき 1 回だけ定義し、<use> で置く */
  function markup(items, inkFill, opts) {
    opts = opts || {};
    var out = '';
    items.forEach(function (it) {
      var di = opts.dataI ? ' data-i="' + it.index + '"' : '';
      if (!it.parts) { out += '<path' + di + ' d="' + it.d + '" fill="' + inkFill + '"/>'; return; }
      var defined = false, g = it.g;
      it.parts.forEach(function (p, j) {
        if (p.kind === 'path') {
          var f = p.fill == null ? inkFill : p.fill;
          out += '<path' + di + ' d="' + p.d + '" fill="' + f + '"' + (p.rule === 'evenodd' ? ' fill-rule="evenodd"' : '') + (p.op < 1 ? ' fill-opacity="' + p.op + '"' : '') + '/>';
          return;
        }
        if (!defined) {
          out += '<defs><image id="bi' + it.index + '" x="' + num(-g.w / 2) + '" y="' + num(-g.h / 2) + '" width="' + g.w + '" height="' + g.h + '" xlink:href="' + g.href + '"/></defs>';
          defined = true;
        }
        var clipAttr = '';
        if (p.clip) {
          out += '<clipPath id="bc' + it.index + '-' + j + '"><rect x="' + p.clip[0] + '" y="' + p.clip[1] + '" width="' + p.clip[2] + '" height="' + p.clip[3] + '"/></clipPath>';
          clipAttr = ' clip-path="url(#bc' + it.index + '-' + j + ')"';
        }
        out += '<use xlink:href="#bi' + it.index + '" transform="matrix(' + p.m.join(' ') + ')"' + clipAttr + '/>';
        if (opts.hit && p.hit) out += '<path' + di + ' d="' + p.hit + '" fill="none"/>';
      });
    });
    return out;
  }
  /* 図形そのものの SVG 要素列（作る画面の見本用。中心が原点） */
  function graphicMarkup(g, inkFill, colorMode) {
    if (g.type === 'image') return '<image x="' + num(-g.w / 2) + '" y="' + num(-g.h / 2) + '" width="' + g.w + '" height="' + g.h + '" xlink:href="' + g.href + '"/>';
    var out = '', id = [1, 0, 0, 1, 0, 0];
    g.shapes.forEach(function (sh) {
      var d = '';
      sh.subs.forEach(function (sb) { d += subD(sb, id); });
      out += '<path d="' + d + '" fill="' + (colorMode === 'orig' ? sh.f : inkFill) + '"' + (sh.r ? ' fill-rule="evenodd"' : '') + (colorMode === 'orig' && sh.o < 1 ? ' fill-opacity="' + sh.o + '"' : '') + '/>';
    });
    return out;
  }

  /* 1本の線を、線の始まりから localT ms まで描いた path d。localT を省くと全部。無ければ '' */
  function strokePath(stroke, S, idx, localT) {
    S = eff(stroke, S);
    if (stroke.cb) return partsD(customParts(stroke, S, localT));
    var prep = getPrep(stroke, S);
    if (!prep) return '';
    if (localT == null || localT >= prep.duration) return fullPath(stroke, S, idx, prep);
    if (prep.dot) return localT > 0 ? outline(prep, prep.samples, S, idx) : '';
    return outline(prep, cut(prep.samples, localT), S, idx);
  }

  /* 再生時間 playT ms 時点で見える path。playT <= 開始 の線は出さない（t=0 で空） */
  function pathsAt(strokes, S, playT) {
    var tl = timeline(strokes), out = [], i;
    for (i = 0; i < tl.items.length; i++) {
      var it = tl.items[i];
      if (it.empty || playT <= it.start) continue;
      if (strokes[i].cb) {   // 自分の筆: path と image の部品の並び。d は塗りの path と画像の当たり判定を足したもの
        var ps = customParts(strokes[i], eff(strokes[i], S), Math.min(playT - it.start, it.dur));
        if (ps.length) out.push({ index: i, d: partsD(ps), parts: ps, g: strokes[i].cb.g });
        continue;
      }
      var d = strokePath(strokes[i], S, i, Math.min(playT - it.start, it.dur));
      if (d) out.push({ index: i, d: d });
    }
    return out;
  }

  /* 塗りだけの path 要素の並び（SVG 文字列） */
  function svgPaths(list, fill) {
    return list.map(function (p) { return '<path d="' + p.d + '" fill="' + fill + '"/>'; }).join('');
  }

  /* 最初の形: 中心 (cx,cy)・半径 r の、閉じない一筆の円（円相）。左下から時計回りに約 330° 回し、始点の手前で開けて終える。
     ゆっくり重く始まり、上で速く、右で少し落ち着き、終わりは速く抜ける時刻にする */
  function circleStroke(cx, cy, r, opt) {
    opt = opt || {};
    var sweep = (opt.sweep != null ? opt.sweep : 330) * Math.PI / 180, a0 = opt.startAngle != null ? opt.startAngle : 135 * Math.PI / 180;
    var ms = opt.ms || 2400, n = opt.n || 120, pts = [], i, j;
    var KN = [[0, 0.3], [0.1, 0.45], [0.4, 1.7], [0.68, 0.8], [0.85, 1.3], [1, 2.0]];   // 角速度の相対値（u = 回った割合）
    function om(u) {
      for (var k = 1; k < KN.length; k++) if (u <= KN[k][0]) { var f = (u - KN[k - 1][0]) / (KN[k][0] - KN[k - 1][0]); return KN[k - 1][1] + (KN[k][1] - KN[k - 1][1]) * f; }
      return KN[KN.length - 1][1];
    }
    var T = [0], acc = 0;
    for (i = 1; i <= n; i++) { acc += (1 / n) / om((i - 0.5) / n); T.push(acc); }
    for (i = 0; i <= n; i++) {
      var u = i / n, ang = a0 + u * sweep, rr = r * (1 + 0.03 * (1 - 2 * u));
      pts.push({ x: Math.round((cx + rr * Math.cos(ang)) * 100) / 100, y: Math.round((cy + rr * Math.sin(ang)) * 100) / 100, t: Math.round(T[i] / acc * ms * 10) / 10, pressure: 1 });
    }
    return { points: pts };
  }

  /* ---------- 設定・保存データの検証 ---------- */
  function validateSettings(S) {
    if (!S || typeof S !== 'object') return '設定がありません';
    for (var k in RANGES) {
      if (!fin(S[k]) || S[k] < RANGES[k][0] || S[k] > RANGES[k][1]) return k + 'の値が範囲外です';
    }
    if (!Number.isInteger(S.seed)) return '種は整数が必要です';
    for (var k2 in OPT_RANGES) {
      if (S[k2] === undefined) continue;   // 古い形式には無い
      if (!fin(S[k2]) || S[k2] < OPT_RANGES[k2][0] || S[k2] > OPT_RANGES[k2][1]) return k2 + 'の値が範囲外です';
    }
    return true;
  }
  var MAX_STROKES = 2000, MAX_POINTS = 20000;
  /* 保存用の形: strokes = [[[x,y,t,pressure], ...], ...] */
  function packStrokes(strokes) {
    return strokes.map(function (st) {
      return st.points.map(function (p) { return [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10, Math.round(p.t), Math.round(p.pressure * 100) / 100]; });
    });
  }
  function unpackStrokes(packed) {
    return packed.map(function (arr) { return { points: arr.map(function (a) { return { x: a[0], y: a[1], t: a[2], pressure: a[3] }; }) }; });
  }
  function validateStrokes(packed) {
    if (!Array.isArray(packed)) return '線の形式が不正です';
    if (packed.length > MAX_STROKES) return '線が多すぎます';
    var total = 0, i, j;
    for (i = 0; i < packed.length; i++) {
      if (!Array.isArray(packed[i]) || !packed[i].length) return '線の点が空です';
      total += packed[i].length;
      if (total > MAX_POINTS * 5) return '点が多すぎます';
      for (j = 0; j < packed[i].length; j++) {
        var a = packed[i][j];
        if (!Array.isArray(a) || a.length !== 4 || !a.every(fin)) return '点の値が不正です';
        if (Math.abs(a[0]) > 20000 || Math.abs(a[1]) > 20000) return '点の位置が範囲外です';
        if (a[3] < 0 || a[3] > 1) return '筆圧が範囲外です';
      }
    }
    return true;
  }

  var api = {
    nBands: nBands, eff: eff, BRUSHES: BRUSHES, brushValues: brushValues, OPT_RANGES: OPT_RANGES, norm: norm, bandsOf: bandsOf, presence: presence, GAP_MAX: GAP_MAX, RANGES: RANGES,
    defaults: defaults, prepare: prepare, cut: cut, outline: outline, strokePath: strokePath,
    timeline: timeline, pathsAt: pathsAt, svgPaths: svgPaths, circleStroke: circleStroke,
    CUSTOM_KEYS: CUSTOM_KEYS, graphicFromShapes: graphicFromShapes, validateGraphic: validateGraphic, validateCustomBrush: validateCustomBrush,
    makeCustomBrush: makeCustomBrush, customStartValues: customStartValues, markup: markup, graphicMarkup: graphicMarkup,
    validateSettings: validateSettings, validateStrokes: validateStrokes, packStrokes: packStrokes, unpackStrokes: unpackStrokes
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Brush = api;
})(typeof self !== 'undefined' ? self : this);
