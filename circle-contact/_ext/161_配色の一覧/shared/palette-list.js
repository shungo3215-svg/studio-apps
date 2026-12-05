/* palette-list.js — 配色の一覧の部品（window.PaletteList）。
   shared/palettes-for-tools.js の後に <script> で読む。DOM に触るのは enhance だけ（node でも読める）。 */
(function (root) {
  'use strict';
  var DATA = (root && root.STUDIO_PALETTE_DATA) || (typeof require === 'function' ? require('./palettes-for-tools.js') : null) || { palettes: [], aliases: [], pools: {} };
  var PALETTES = DATA.palettes || [], ALIASES = DATA.aliases || [], POOLS = DATA.pools || {};
  var BY_ID = {}, BY_NAME = {};
  var BY_COLORS = {}, RANK = {};
  function colorKey(cs) { return cs.map(function (c) { return String(c).toUpperCase(); }).join(','); }
  PALETTES.forEach(function (p, i) { BY_ID[p.id] = p; RANK[p.id] = i; if (!(p.name in BY_NAME)) BY_NAME[p.name] = p; BY_COLORS[colorKey(p.colors)] = p; });

  function copy(p) {
    return { id: p.id, name: p.name, colors: p.colors.slice(), group: p.group, listed: !!p.listed, source: p.source ? JSON.parse(JSON.stringify(p.source)) : null };
  }
  function all() { return PALETTES.map(copy); }
  function listed() { return PALETTES.filter(function (p) { return p.listed; }).map(copy); }
  function groups() {
    var out = [], idx = {};
    PALETTES.forEach(function (p) {
      if (!p.listed) return;
      if (!(p.group in idx)) { idx[p.group] = out.length; out.push({ title: p.group, palettes: [] }); }
      out[idx[p.group]].palettes.push(copy(p));
    });
    return out;
  }
  function get(id) { return Object.prototype.hasOwnProperty.call(BY_ID, id) ? copy(BY_ID[id]) : null; }
  function pool(name) {
    if (!Object.prototype.hasOwnProperty.call(POOLS, name)) return null;
    return POOLS[name].map(function (id) { return get(id); }).filter(Boolean);
  }
  function viaAlias(scope, value) {
    for (var i = 0; i < ALIASES.length; i++) {
      var a = ALIASES[i];
      if (a.scope === scope && a.value === value && BY_ID[a.id]) return BY_ID[a.id];
    }
    return null;
  }
  function resolve(value, scope) {
    if (value === null || value === undefined) return null;
    var v = String(value);
    if (v === '' || v === 'single') return null;
    var stripped = v.replace(/^(kit|p2|p3):/, '');
    var p = null;
    if (Object.prototype.hasOwnProperty.call(BY_ID, v)) p = BY_ID[v];
    else if (Object.prototype.hasOwnProperty.call(BY_ID, stripped)) p = BY_ID[stripped];
    else if (scope && (p = viaAlias(scope, v))) { /* ③ */ }
    else if ((p = viaAlias('*', v)) || (p = viaAlias('*', stripped))) { /* ④ */ }
    else if (Object.prototype.hasOwnProperty.call(BY_NAME, v)) p = BY_NAME[v];
    return p ? copy(p) : null;
  }

  /* ---- 見た目（部品の中で 1 回だけ足す） ---- */
  var STYLE_ID = 'palette-list-style';
  var CSS = [
    '.pl-button{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;min-height:32px;padding:4px 8px;margin:0;border:1px solid var(--outline,#D1D0CD);border-radius:var(--t-radius,2px);background:var(--surface,#FFFFFF);color:var(--onSurface,#000000);font:inherit;font-family:var(--font,inherit);font-size:12px;text-align:left;cursor:pointer}',
    '.sk-selectrow > .pl-button{flex:1 1 0;width:auto;min-width:0}',   /* kit のパネルの行の中では残り幅に縮む（スマホ画面で同じ行の「固定」などを押し出さない） */
    '.pl-button:hover{background:var(--hovered,#0000000D)}',
    '.pl-button:focus-visible,.pl-list:focus-visible{outline:2px solid var(--primary,#006066);outline-offset:1px}',
    '.pl-swatch{display:inline-flex;flex:none;min-width:120px;height:18px;overflow:hidden;border-radius:var(--t-radius,2px);box-sizing:border-box;border:1px solid var(--outlineBright,#CFCFCF)}',   /* 細い枠: 白い色が地に溶けないように（2026-12-01） */
    '.pl-swatch i{display:block;flex:1 0 8px;height:100%}',
    '.pl-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.pl-list{position:absolute;z-index:2147483000;box-sizing:border-box;overflow-y:auto;padding:4px 0;border:1px solid var(--outline,#D1D0CD);border-radius:var(--t-radius,2px);background:var(--surface,#FFFFFF);color:var(--onSurface,#000000);font-family:var(--font,inherit);font-size:12px;box-shadow:0 4px 16px rgba(0,0,0,.16)}',
    '.pl-list .pl-name{overflow:visible;text-overflow:clip;white-space:normal;overflow-wrap:anywhere}',   /* 一覧の中は名前を切らずに折り返す（ボタンの中だけ 1 行で省略） */
    '.pl-group{position:sticky;top:-4px;z-index:1;margin-top:4px;padding:6px 8px 4px;border-bottom:1px solid var(--outlineBright,#CFCFCF);background:var(--surface,#FFFFFF);color:var(--onSurface,#000000);font-size:12px;font-weight:600}.pl-group:first-child{margin-top:0}',
    '.pl-list [role=option]{display:flex;align-items:center;gap:8px;box-sizing:border-box;min-height:30px;padding:4px 8px;cursor:pointer}',
    '.pl-list [role=option]:hover,.pl-list [role=option].pl-active{background:var(--hovered,#0000000D)}',
    '.pl-list [role=option][aria-selected=true]{font-weight:600;box-shadow:inset 3px 0 0 var(--primary,#006066)}'
  ].join('\n');
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style'); s.id = STYLE_ID; s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  var STATE_KEY = '__paletteListHandle';

  /* 開いている一覧は 1 つだけ。キーは window の capture の 1 か所で受ける（一覧にフォーカスは移さない）。
     armed＝Enter・Space を押した印（キーの名前か null）。決めるのは離した時（keyup）で、押したままのくり返しでは決めない。 */
  var openInst = null, armed = null;
  function onWinKeyDown(e) {
    if (e.isComposing || e.keyCode === 229) return;   /* かな漢字変換の途中は素通し */
    if (!openInst) return;
    if (!openInst.connected()) { var gone = openInst; armed = null; gone.close(); return; }   /* ボタンがページから消えた: 黙って閉じる（キーは食わない） */
    e.stopImmediatePropagation();
    var inst = openInst, k = e.key;
    if (e.metaKey || e.ctrlKey || e.altKey) return;   /* ⌘ などと一緒の時は決めない・動かさない */
    if (k === 'ArrowDown') { e.preventDefault(); inst.move(1); }
    else if (k === 'ArrowUp') { e.preventDefault(); inst.move(-1); }
    else if (k === 'Home') { e.preventDefault(); inst.move(-Infinity); }
    else if (k === 'End') { e.preventDefault(); inst.move(Infinity); }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); if (!e.repeat) armed = k; }
    else if (k === 'Escape') { e.preventDefault(); inst.close(); }
    else if (k === 'Tab') { inst.close(); }
  }
  function onWinKeyUp(e) {   /* keyup は止めない */
    if (!openInst || armed === null || e.key !== armed) return;
    if (e.metaKey || e.ctrlKey || e.altKey) { armed = null; return; }   /* 修飾キーつき: 決めず印だけ消す（一覧は開いたまま） */
    if (!openInst.connected()) { var gone = openInst; armed = null; gone.close(); return; }   /* ボタンが消えた: 黙って閉じる（change を出さない） */
    e.preventDefault();   /* ボタンの既定の click を起こさない */
    armed = null; openInst.commit();
  }
  function onWinKeyPress(e) {   /* 開いている間は keypress も道具へ流さない（既定の動きは止めない） */
    if (!openInst || !openInst.connected()) return;
    if (e.isComposing || e.keyCode === 229) return;
    e.stopImmediatePropagation();
  }
  function onWinClip(e) {   /* 開いている間は copy・cut・paste も道具へ流さない（既定の動きは止めない） */
    if (!openInst || !openInst.connected()) return;
    e.stopImmediatePropagation();
  }
  if (root && typeof root.addEventListener === 'function') {
    root.addEventListener('keydown', onWinKeyDown, true);
    root.addEventListener('keyup', onWinKeyUp, true);
    root.addEventListener('keypress', onWinKeyPress, true);
    root.addEventListener('copy', onWinClip, true);
    root.addEventListener('cut', onWinClip, true);
    root.addEventListener('paste', onWinClip, true);
    root.addEventListener('blur', function () { armed = null; if (openInst) openInst.close(); });
  }

  function enhance(select, opts) {
    if (select[STATE_KEY]) { select[STATE_KEY].setOptions(opts); select[STATE_KEY].refresh(); return select[STATE_KEY].handle; }
    ensureStyle();
    var o = opts || {};
    var button = document.createElement('button');
    button.type = 'button'; button.className = 'pl-button';
    button.setAttribute('aria-haspopup', 'listbox'); button.setAttribute('aria-expanded', 'false');
    var prevDisplay = select.style.display;
    select.style.display = 'none';
    select.parentNode.insertBefore(button, select.nextSibling);
    var list = null, rows = [], active = -1;
    var inst = { move: function (d) { setActive(d === -Infinity ? 0 : d === Infinity ? rows.length - 1 : active + d); }, commit: function () { if (active >= 0 && rows[active]) choose(rows[active]._idx); }, close: function () { close(); }, connected: function () { return button.isConnected; } };

    function colorsFor(value) {
      if (!value || value === 'single') return null;
      var c = null;
      if (typeof o.colorsOf === 'function') c = o.colorsOf(value);
      else { var p = resolve(value, o.scope); c = p && p.colors; }
      return c && c.length ? c : null;
    }
    function swatch(value) {
      var c = colorsFor(value); if (!c) return null;
      var sw = document.createElement('span'); sw.className = 'pl-swatch';
      c.forEach(function (hex) { var i = document.createElement('i'); i.style.background = hex; sw.appendChild(i); });
      return sw;
    }
    function drawButton() {
      button.textContent = '';
      var opt = select.options[select.selectedIndex];
      var sw = opt ? swatch(opt.value) : null;
      if (sw) button.appendChild(sw);
      var nm = document.createElement('span'); nm.className = 'pl-name'; nm.textContent = opt ? opt.textContent : '';
      button.appendChild(nm);
      button.disabled = !!select.disabled;
    }
    function isOpen() { return !!list; }
    function isHidden(value) {   /* 一覧から外した組か（showUnlisted なら隠さない。空・single・台帳に無い値は出す） */
      if (o.showUnlisted === true) return false;
      if (value === null || value === undefined || value === '' || value === 'single') return false;
      if (typeof o.listedOf === 'function') return o.listedOf(value) === false;
      var p = resolve(value, o.scope);
      return !!p && p.listed === false;
    }
    function rowOf(idx) {
      for (var i = 0; i < rows.length; i++) if (rows[i]._idx === idx) return i;
      return rows.length ? 0 : -1;
    }
    function palOf(value) {   /* 選択肢の色から、台帳の組を引く（値が id でも 並びの番号でも、色が同じ組を指す） */
      var c = colorsFor(value);
      return c ? (BY_COLORS[colorKey(c)] || null) : null;
    }
    function addRow(opt, idx) {
      var row = document.createElement('div');
      row.setAttribute('role', 'option'); row.setAttribute('data-value', opt.value);
      row.id = 'pl-opt-' + uid + '-' + idx;
      row.setAttribute('aria-selected', idx === select.selectedIndex ? 'true' : 'false');
      var sw = swatch(opt.value); if (sw) row.appendChild(sw);
      var nm = document.createElement('span'); nm.className = 'pl-name'; nm.textContent = opt.textContent; row.appendChild(nm);
      if (opt.disabled) row.setAttribute('aria-disabled', 'true');
      row._idx = idx;
      list.appendChild(row); rows.push(row);
    }
    function drawByCount(opts) {   /* 色の数ごとの見出し（単色・2色・3色…）で区切り、台帳の並び順に出す */
      var head = [], body = [];
      opts.forEach(function (it) { (it.pal ? body : head).push(it); });
      body.sort(function (x, y) { return RANK[x.pal.id] - RANK[y.pal.id]; });
      head.forEach(function (it) { addRow(it.opt, it.idx); });
      var last = null;
      body.forEach(function (it) {
        if (it.idx !== select.selectedIndex && isHidden(it.opt.value)) return;
        if (it.pal.group !== last) {
          last = it.pal.group;
          var h = document.createElement('div'); h.className = 'pl-group'; h.textContent = last; list.appendChild(h);
        }
        addRow(it.opt, it.idx);
      });
    }
    function drawList() {
      list.textContent = ''; rows = [];
      var items = [], byCount = o.groupBy !== 'optgroup';
      Array.prototype.forEach.call(select.options, function (opt, idx) {
        var pal = palOf(opt.value);
        if (!pal && colorsFor(opt.value)) byCount = false;   /* 台帳に無い色の選択肢がある: 道具の見出しのまま出す */
        items.push({ opt: opt, idx: idx, pal: pal });
      });
      if (byCount) { drawByCount(items); return; }
      var lastGroup = null, pendingHead = null;
      Array.prototype.forEach.call(select.options, function (opt, idx) {
        var g = opt.parentNode && opt.parentNode.tagName === 'OPTGROUP' ? opt.parentNode : null;
        if (g !== lastGroup) {
          lastGroup = g; pendingHead = null;
          if (g) { var h = document.createElement('div'); h.className = 'pl-group'; h.textContent = g.label; pendingHead = h; }
        }
        if (idx !== select.selectedIndex && isHidden(opt.value)) return;
        if (pendingHead) { list.appendChild(pendingHead); pendingHead = null; }
        addRow(opt, idx);
      });
    }
    function setActive(i, scroll) {
      if (!rows.length) return;
      i = Math.max(0, Math.min(rows.length - 1, i));
      if (active >= 0 && rows[active]) rows[active].classList.remove('pl-active');
      active = i; rows[i].classList.add('pl-active');
      button.setAttribute('aria-activedescendant', rows[i].id);
      if (scroll !== false) {
        var top = rows[i].offsetTop, h = rows[i].offsetHeight;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (top + h > list.scrollTop + list.clientHeight) list.scrollTop = top + h - list.clientHeight;
      }
    }
    function place() {
      var r = button.getBoundingClientRect();
      var sx = window.pageXOffset || 0, sy = window.pageYOffset || 0, vw = document.documentElement.clientWidth || window.innerWidth, vh = window.innerHeight;
      var width = Math.max(r.width, 320); width = Math.min(width, vw - 16);
      var left = Math.max(8, Math.min(r.left, vw - width - 8));
      list.style.width = width + 'px'; list.style.left = (left + sx) + 'px'; list.style.maxHeight = 'none';
      var natural = list.scrollHeight + 2;
      var below = vh - r.bottom - 8, above = r.top - 8;
      var want = Math.min(natural, Math.max(120, Math.round(vh * 0.6)), Math.max(120, vh - 16));
      var up = natural > below && above > below;
      var avail = Math.max(120, up ? above : below);
      var h, top;
      if (avail >= want) { h = Math.min(natural, avail); top = up ? r.top - h - 2 : r.bottom + 2; }
      else { h = want; top = Math.max(8, Math.min(r.bottom + 2, vh - 8 - h)); }   /* 上下どちらにも入り切らない時はボタンに重ねて画面の中に置く */
      list.style.maxHeight = h + 'px';
      list.style.top = (top + sy) + 'px';
    }
    function open() {
      if (isOpen() || select.disabled) return;
      if (openInst && openInst !== inst) openInst.close();
      list = document.createElement('div');
      list.className = 'pl-list'; list.setAttribute('role', 'listbox'); list.id = 'pl-list-' + uid;
      document.body.appendChild(list);
      drawList(); place();
      button.setAttribute('aria-expanded', 'true'); button.setAttribute('aria-controls', list.id);
      openInst = inst; armed = null;
      var cur = select.selectedIndex; setActive(cur >= 0 ? rowOf(cur) : 0, false);
      if (rows[active]) list.scrollTop = Math.max(0, rows[active].offsetTop - (list.clientHeight - rows[active].offsetHeight) / 2);
      list.addEventListener('click', onListClick);
      list.addEventListener('mousedown', onListMouseDown);
      document.addEventListener('pointerdown', onOutside, true);
      window.addEventListener('resize', close);
    }
    function close() {
      if (!isOpen()) return;
      document.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('resize', close);
      if (list.parentNode) list.parentNode.removeChild(list);
      list = null; rows = []; active = -1;
      armed = null;
      if (openInst === inst) openInst = null;
      button.setAttribute('aria-expanded', 'false');
      button.removeAttribute('aria-activedescendant'); button.removeAttribute('aria-controls');
    }
    function choose(i) {
      var opt = select.options[i];
      if (!opt || opt.disabled) return;
      var changed = select.selectedIndex !== i;
      if (changed) {
        select.selectedIndex = i;
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      close(); drawButton();
    }
    function onOutside(e) {
      if (list && (list.contains(e.target) || button.contains(e.target))) return;
      close();
    }
    function onListClick(e) {
      var row = e.target.closest ? e.target.closest('[role=option]') : null;
      if (row && list.contains(row)) choose(row._idx);
    }
    function onListMouseDown(e) { e.preventDefault(); }   /* 押してもフォーカスは動かない（行を決めるのは click） */
    function onButtonClick() { if (isOpen()) close(); else open(); }
    function onButtonKey(e) {
      if (e.isComposing || e.keyCode === 229) return;   /* かな漢字変換の途中は素通し */
      if (e.metaKey || e.ctrlKey || e.altKey) return;   /* 修飾キーつきは流す */
      if (isOpen()) return;   /* 開いている間は window の受け口が受ける */
      var k = e.key;
      if (k !== 'ArrowDown' && k !== 'ArrowUp' && k !== 'Enter') return;   /* Space と ほかのキーは部品では扱わない（流す） */
      e.preventDefault(); e.stopPropagation();   /* ↑↓・Enter は、くり返しでも道具へ流さない */
      if (e.repeat) return;   /* くり返しでは開かない */
      open();
    }
    function onSelectChange() { drawButton(); }
    button.addEventListener('click', onButtonClick);
    button.addEventListener('keydown', onButtonKey);
    select.addEventListener('change', onSelectChange);

    var uid = (enhance._n = (enhance._n || 0) + 1);
    var handle = {
      refresh: function () {
        drawButton();
        if (isOpen()) { drawList(); var cur = select.selectedIndex; active = -1; setActive(cur >= 0 ? rowOf(cur) : 0); place(); }
      },
      destroy: function () {
        close();
        button.removeEventListener('click', onButtonClick);
        button.removeEventListener('keydown', onButtonKey);
        select.removeEventListener('change', onSelectChange);
        if (button.parentNode) button.parentNode.removeChild(button);
        select.style.display = prevDisplay;
        delete select[STATE_KEY];
      }
    };
    select[STATE_KEY] = { handle: handle, refresh: handle.refresh, setOptions: function (n) { o = n || {}; } };
    drawButton();
    return handle;
  }

  var api = { all: all, listed: listed, groups: groups, get: get, resolve: resolve, pool: pool, enhance: enhance };
  if (root) root.PaletteList = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null);
