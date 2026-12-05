/* 筆で描く タブレット・スマホ用（指で触る端末だけ）。パソコンでは何も起きない。
   - 画面の向き・幅でクラスを付ける（html.tb / tb-drawer / tb-phone。見た目は tablet.css）
   - なぞる操作の振り分け: Apple Pencil・マウスは描く／指は、初めて Pencil が触れるまでは描く・触れた後は表示を動かすだけ。
     2 本指＝表示を動かす・拡大縮小、2 本指で軽く叩く＝取り消し
   - 画面の下の帯（取り消し・再生・筆・書き出し ほか）
   index.html の pointer ハンドラーが tabletHook.intercept(e) を先に呼び、true なら描く処理をしない */
var tabletHook = null;
(function () {
  'use strict';
  var H = document.documentElement;
  var Q = {
    coarse: matchMedia('(pointer:coarse)'), narrow: matchMedia('(max-width:1023px)'),
    portrait: matchMedia('(orientation:portrait)'), phone: matchMedia('(max-width:700px)')
  };
  var TOUCH_KEY = 'brush-draw/touch';
  var penOnly = false, manual = false;          // penOnly: 指は描かず表示を動かすだけ／manual: 持ち主が自分で切り替えた（Pencil が触れても自動で切り替えない）
  try { var o = JSON.parse(localStorage.getItem(TOUCH_KEY) || 'null'); if (o) { penOnly = !!o.penOnly; manual = !!o.manual; } } catch (e) { /* 保存先が使えなくても動く */ }
  function saveTouch() { try { localStorage.setItem(TOUCH_KEY, JSON.stringify({ penOnly: penOnly, manual: manual })); } catch (e) { /* 保存できなくても動く */ } }

  function applyMode() {
    var c = Q.coarse.matches, d = c && (Q.narrow.matches || Q.portrait.matches), p = c && Q.phone.matches;
    H.classList.toggle('tb', c); H.classList.toggle('tb-drawer', d); H.classList.toggle('tb-phone', p);
    if (!d) H.classList.remove('tb-drawer-open');
    syncStrip();
  }
  Object.keys(Q).forEach(function (k) { if (Q[k].addEventListener) Q[k].addEventListener('change', applyMode); else if (Q[k].addListener) Q[k].addListener(applyMode); });

  /* ---- 指の記録（iOS は離した指の記録が残る事があるので、pointercancel・touchend で消す） ---- */
  var fingers = {}, g = null, lock = false, pan = null, penDown = null;
  function nFingers() { return Object.keys(fingers).length; }
  function resetFingers() { fingers = {}; g = null; lock = false; pan = null; penDown = null; }
  window.addEventListener('touchend', function (e) { if (!e.touches || e.touches.length === 0) resetFingers(); }, { passive: true });
  window.addEventListener('touchcancel', function (e) { if (!e.touches || e.touches.length === 0) resetFingers(); }, { passive: true });
  window.addEventListener('blur', resetFingers);

  function ptXY(x, y) {
    var pt = drawing.createSVGPoint(), m = drawing.getScreenCTM(); pt.x = x; pt.y = y;
    if (!m) return [0, 0];
    var q = pt.matrixTransform(m.inverse()); return [q.x, q.y];
  }
  function startGesture() {
    var ids = Object.keys(fingers); if (ids.length < 2) return;
    var a = fingers[ids[0]], b = fingers[ids[1]];
    g = { a: ids[0], b: ids[1], t0: Date.now(), d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), z0: viewState.z, cx0: viewState.cx, cy0: viewState.cy, moved: false };
    g.w0 = ptXY((a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  function updateGesture() {
    var a = fingers[g.a], b = fingers[g.b]; if (!a || !b) return;
    var d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if (Math.hypot(a.x - a.x0, a.y - a.y0) > 12 || Math.hypot(b.x - b.x0, b.y - b.y0) > 12 || Math.abs(d - g.d0) > 12) g.moved = true;
    viewState.z = Math.max(0.5, Math.min(12, g.z0 * d / g.d0)); viewState.cx = g.cx0; viewState.cy = g.cy0; applyView();
    var w = ptXY(mx, my);   // 2 本の指の真ん中の下にある所が、動かさずについてくるようにする
    viewState.cx += g.w0[0] - w[0]; viewState.cy += g.w0[1] - w[1]; applyView();
  }
  function undoOnce() {
    var s = hist.undo();
    if (s != null) { applyState(s); return true; }
    Studio.toast('これ以上取り消せません'); return false;
  }
  function redoOnce() {
    var s = hist.redo();
    if (s != null) { applyState(s); return true; }
    Studio.toast('これ以上やり直せません'); return false;
  }

  function setPenOnly(v, byUser) {
    penOnly = v; if (byUser) manual = true; saveTouch(); syncStrip();
  }

  /* pointer ハンドラーから呼ぶ。true を返したら描く処理をしない */
  function intercept(e) {
    var ty = e.pointerType;
    if (ty !== 'pen' && ty !== 'touch') return false;     // マウスは今まで通り
    var id = String(e.pointerId), f = fingers[id];
    if (ty === 'pen') { if ((e.type === 'pointerup' || e.type === 'pointercancel') && penDown === e.pointerId) penDown = null; if (e.type !== 'pointerdown') return false; }
    if (e.type === 'pointerdown') {
      if (ty === 'pen') {
        if (g) g = null;
        penDown = e.pointerId;
        if (cur && curPid !== e.pointerId) { cur = null; curPid = null; downInfo = null; paintArt(); }   // 指で描きかけの線は捨てて、Pencil で描く
        if (!penOnly && !manual) { setPenOnly(true, false); Studio.toast('Apple Pencil で描きます。指は表示を動かすだけになります（「指でも描く」で戻せます）'); }
        return false;
      }
      if (penDown !== null) return true;                    // Pencil で描いている間に触れた手のひら
      fingers[id] = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, px: e.clientX, py: e.clientY, t0: Date.now() };
      if (nFingers() >= 2) {
        if (cur) { cur = null; curPid = null; downInfo = null; paintArt(); }   // 指で描きかけの線は捨てる
        pan = null;
        if (!g && !lock) startGesture();
        if (nFingers() > 2) lock = true;
        return true;
      }
      if (lock) return true;
      if (penOnly) { pan = { id: id }; return true; }       // 指 1 本＝表示を動かす
      return false;                                          // 指で描く
    }
    if (e.type === 'pointermove') {
      if (!f) return ty === 'touch' && penOnly;             // 記録に無い指（iOS の古い記録を消した後など）
      f.x = e.clientX; f.y = e.clientY;
      if (g) { updateGesture(); return true; }
      if (lock) return true;
      if (pan && pan.id === id) {
        var m = drawing.getScreenCTM(), sc = m ? m.a : 1;
        viewState.cx -= (e.clientX - f.px) / sc; viewState.cy -= (e.clientY - f.py) / sc;
        applyView(); f.px = e.clientX; f.py = e.clientY; return true;
      }
      f.px = e.clientX; f.py = e.clientY;
      return penOnly;
    }
    if (e.type === 'pointerup' || e.type === 'pointercancel') {
      if (!f) return ty === 'touch' && penOnly;
      var wasG = g && (g.a === id || g.b === id), tapUndo = false;
      if (wasG) {
        tapUndo = e.type === 'pointerup' && !g.moved && Date.now() - g.t0 < 350;
        g = null; lock = true;                              // 残った指は全部離れるまで何もしない
      }
      var tap = pan && pan.id === id && e.type === 'pointerup' && Math.hypot(e.clientX - f.x0, e.clientY - f.y0) < 6 && Date.now() - f.t0 < 400;
      if (pan && pan.id === id) pan = null;
      delete fingers[id];
      if (nFingers() === 0) { lock = false; g = null; pan = null; }
      if (tapUndo) { undoOnce(); return true; }
      if (tap) { clickSelect(e.clientX, e.clientY, false); paintArt(); return true; }   // 指で軽く叩く＝線を選ぶ
      return wasG || penOnly || lock;
    }
    return false;
  }

  /* ---- 画面の下の帯 ---- */
  var strip = null, tbSel = null, selSig = '';
  function mkBtn(id, text, cls, onClick, aria) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'btn' + (cls ? ' ' + cls : ''); b.id = id; b.textContent = text;
    if (aria) b.setAttribute('aria-label', aria);
    b.addEventListener('click', onClick);
    return b;
  }
  function closeDrawer() { H.classList.remove('tb-drawer-open'); syncStrip(); }
  function toggleDrawer() { H.classList.toggle('tb-drawer-open'); syncStrip(); }
  function deleteSelected() {
    if (!selIds().length) { Studio.toast('消す線を選んでください（線を軽く叩くか「すべて選ぶ」）', { kind: 'error' }); return; }
    delSelected();
  }
  function build() {
    strip = document.createElement('div'); strip.id = 'tb-strip'; strip.setAttribute('role', 'toolbar'); strip.setAttribute('aria-label', '操作');
    tbSel = document.createElement('select'); tbSel.id = 'tb-brush'; tbSel.setAttribute('aria-label', '筆を選ぶ'); tbSel.title = '筆を選ぶ';
    tbSel.addEventListener('change', function () { applyBrush(tbSel.value); tbSel.blur(); });
    strip.appendChild(tbSel);
    strip.appendChild(mkBtn('tb-play', '再生', '', function () { sb.togglePlay(); syncStrip(); }, '描いた順に再生'));
    strip.appendChild(mkBtn('tb-undo', '取り消し', '', undoOnce));
    strip.appendChild(mkBtn('tb-redo', 'やり直し', 'tb-wide', redoOnce));
    strip.appendChild(mkBtn('tb-all', 'すべて選ぶ', 'tb-wide', selectAll));
    strip.appendChild(mkBtn('tb-del', '選んだ線を消す', 'tb-wide', deleteSelected));
    strip.appendChild(mkBtn('tb-svg', '書き出し', 'primary', doSvg, 'SVGを書き出し'));
    strip.appendChild(mkBtn('tb-set', '設定', 'tb-set', toggleDrawer));
    var main = document.getElementById('main'); main.parentNode.insertBefore(strip, main.nextSibling);
    if (window.ResizeObserver) new ResizeObserver(function () { H.style.setProperty('--tb-strip-h', strip.offsetHeight + 'px'); }).observe(strip);
  }
  function syncStrip() {
    if (!strip) return;
    var src = mb && mb.brushSel;
    if (src) {
      var sig = src.innerHTML;
      if (sig !== selSig) { selSig = sig; tbSel.innerHTML = sig; }
      tbSel.value = src.value;
    }
    var pl = document.getElementById('tb-play'); pl.textContent = playing ? '停止' : '再生'; pl.classList.toggle('tb-on', !!playing);
    var st = document.getElementById('tb-set'); st.setAttribute('aria-expanded', H.classList.contains('tb-drawer-open') ? 'true' : 'false');
    st.classList.toggle('tb-on', H.classList.contains('tb-drawer-open'));
    var fb = document.getElementById('tb-finger'); if (fb) { fb.textContent = '指でも描く：' + (penOnly ? '切' : '入'); fb.setAttribute('aria-pressed', penOnly ? 'false' : 'true'); }
  }

  /* パネルの「タッチ操作」群のボタン（指でも描く・表示を戻す・スマホだけやり直し ほか）。index.html の panel に群と文字だけ置いてあり、ここで動かす */
  function wirePanel() {
    var grp = groupByTitle('タッチ操作'); if (!grp) return;
    grp.classList.add('tb-grp');
    function on(text, fn, cls, id) { var b = btnOf(grp, text); if (!b) return; if (id) b.id = id; if (cls) b.classList.add(cls); b.addEventListener('click', fn); }
    on('指でも描く：入', function () { setPenOnly(!penOnly, true); }, null, 'tb-finger');
    on('表示を全体に戻す', function () { resetView(); });
    on('やり直し', redoOnce, 'tb-ph');
    on('すべて選ぶ', selectAll, 'tb-ph');
    on('選んだ線を消す', deleteSelected, 'tb-ph');
  }

  tabletHook = {
    intercept: intercept, sync: syncStrip,
    state: function () { return { penOnly: penOnly, manual: manual, fingers: nFingers(), gesture: !!g, lock: lock }; }
  };
  window.tabletInit = function () { build(); wirePanel(); applyMode(); syncStrip(); };
  applyMode();
})();
