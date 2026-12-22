/**
 * web-orders.js — 網站新訂單匯入 ＋ 7-11 賣貨便「訂單匯入」Excel 產生器
 *
 * 1. 🔔 網站新訂單：向「網站接單系統」（Google Apps Script）讀取客人在網站送出的新訂單，
 *    你按「確認匯入」就轉成客服訂單（品項依貨號自動對上商品成本表），按「捨棄」就不收。
 *    讀訂單需要「匯入密碼」（在接單試算表的「設定」工作表），密碼只存在這台瀏覽器。
 * 2. ⬇️ 賣貨便匯入檔：把有姓名／手機／店號的客服訂單，產生成賣貨便「訂單匯入」規定格式的 .xlsm，
 *    到賣貨便後台 訂單工具 → 訂單匯入 上傳即可成立訂單。
 */
const WebOrders = {
  URL: 'https://script.google.com/macros/s/AKfycbyf9sUA_8azdc9tV6bsMMTP-YwTDoIbgMiZ9hDjS3mcJpKS-cLFIAs6HAz_Iq1ELEDN/exec',
  KEYK: 'shopee_web_key',
  SHIP_FEE: 38,          // 賣貨便運費（滿 1500 免運時由賣家吸收）
  FREE_SHIP: 1500,
  list: null,            // 網站新訂單（null＝還沒讀）
  err: '',
  busy: false,

  get key() { return (localStorage.getItem(this.KEYK) || '').trim(); },
  set key(v) { v ? localStorage.setItem(this.KEYK, String(v).trim()) : localStorage.removeItem(this.KEYK); },
  _e(s) { return App._esc(s); },
  _money(n) { return 'NT$' + Number(n || 0).toLocaleString('en-US'); },

  async _call(body) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 30000);
    try {
      const r = await fetch(this.URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctrl.signal });
      return await r.json();
    } finally { clearTimeout(t); }
  },

  /* ---------------- 🔔 網站新訂單 ---------------- */
  mount() {
    this.draw();
    if (this.key) this.load();
    const b = document.getElementById('o-mx');
    if (b) b.addEventListener('click', () => this.openExport());
  },

  async load() {
    if (this.busy) return;
    this.busy = true; this.err = ''; this.draw();
    try {
      const r = await this._call({ action: 'listOrders', key: this.key });
      if (!r.ok) throw new Error(r.error || '讀取失敗');
      this.list = r.orders || [];
    } catch (e) {
      this.list = null;
      this.err = e.name === 'AbortError' ? '連線逾時，請稍後再試' : (e.message || '讀取失敗');
    }
    this.busy = false; this.draw();
  },

  draw() {
    const box = document.getElementById('web-box'); if (!box) return;
    const E = s => this._e(s);
    if (!this.key) {
      box.innerHTML = `<div class="card" style="margin-top:16px"><h2>🔔 網站新訂單</h2>
        <div class="muted" style="margin:-6px 0 8px">客人在網站送出的訂單會先存到「網站接單」Google 試算表。要讓這裡讀到，請貼上試算表「設定」工作表裡的<b>匯入密碼</b>（只存在這台瀏覽器）。</div>
        <div class="toolbar"><input id="wo-key" class="search" style="max-width:420px" placeholder="貼上匯入密碼" autocomplete="off">
        <button class="btn btn-primary" id="wo-keysave">儲存並連線</button></div></div>`;
      document.getElementById('wo-keysave').addEventListener('click', () => {
        const v = document.getElementById('wo-key').value.trim(); if (!v) return;
        this.key = v; this.list = null; this.load();
      });
      return;
    }
    if (this.busy && this.list === null) { box.innerHTML = `<div class="hint" style="margin-top:16px">🔔 正在檢查網站新訂單…</div>`; return; }
    if (this.err) {
      box.innerHTML = `<div class="card" style="margin-top:16px"><h2>🔔 網站新訂單</h2><div class="bad" style="margin-bottom:8px">⚠️ ${E(this.err)}</div>
        <div class="toolbar"><button class="btn" id="wo-retry">🔄 重試</button><button class="btn" id="wo-chkey">改匯入密碼</button></div></div>`;
      document.getElementById('wo-retry').addEventListener('click', () => this.load());
      document.getElementById('wo-chkey').addEventListener('click', () => { this.key = ''; this.err = ''; this.list = null; this.draw(); });
      return;
    }
    const L = this.list || [];
    if (!L.length) {
      box.innerHTML = `<div class="hint" style="margin-top:16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">🔔 網站目前沒有新訂單
        <button class="btn btn-sm" id="wo-retry">🔄 重新檢查</button><button class="btn btn-sm" id="wo-chkey">改匯入密碼</button></div>`;
      document.getElementById('wo-retry').addEventListener('click', () => this.load());
      document.getElementById('wo-chkey').addEventListener('click', () => { this.key = ''; this.list = null; this.draw(); });
      return;
    }
    const prods = DB.取商品();
    const cards = L.map(w => {
      const items = (w.items || []).map((it, ii) => {
        const p = prods.find(x => x.貨號 === it.sku);
        return `<tr><td>${it.sku ? `<b>${E(it.sku)}</b>` : '<span class="bad">無貨號</span>'}｜${p ? E(p.品名) : `<span class="bad">⚠️ 成本表找不到</span> ${E(it.name)}`}${it.spec ? `<br><span class="pill wait">規格</span> ${E(it.spec)}` : ''}</td>
          <td class="num">${Number(it.qty) || 0}</td><td class="num"><input class="wo-price" data-no="${E(w.no)}" data-i="${ii}" type="text" inputmode="decimal" value="${it.price > 0 ? Number(it.price) : ''}" placeholder="待確認" style="width:90px;text-align:right" title="有談折扣直接改這裡，可打算式，例：1390*0.95">${it.expect ? `<div class="bad" style="font-size:12px">⚠️ 網站價 ${this._money(it.expect)} <button class="btn btn-sm" data-woexp="${E(w.no)}" data-i="${ii}" style="padding:0 6px">套用</button></div>` : ''}${it.skuBad ? `<div class="bad" style="font-size:12px">⚠️ 網站貨號應為 ${E(it.skuBad)}</div>` : ''}${it.orig != null && Number(it.orig) !== Number(it.price) ? `<div class="muted" style="font-size:11.5px">原價 ${this._money(it.orig)}</div>` : ''}</td></tr>`;
      }).join('');
      const warn = this._priceWarn(w);
      return `<div class="card" style="margin:10px 0;border:1.5px solid ${warn.length ? '#d93025' : 'var(--line,#dbe4f0)'}">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:baseline"><b style="font-size:16px">${E(w.no)}</b><span class="muted">${E(w.time)}</span></div>
        ${warn.length ? `<div class="bad" style="margin:6px 0;font-weight:600">⚠️ 價格不符：${warn.map(E).join('；')}<br><span class="muted" style="font-weight:400">客人送來的金額和網站價格不一樣（可能是價格剛好在下單時更新，也可能被人改過）。請核對後再匯入。</span></div>` : ''}
        <div style="margin:6px 0">👤 <b>${E(w.name)}</b>　📱 ${E(w.phone)}${w.line ? `　💬 ${E(w.line)}` : ''}<br>🏪 ${E(w.storeName)}門市（${E(w.storeId)}）<span class="muted">${E(w.storeAddr)}</span>${w.note ? `<br>📝 ${E(w.note)}` : ''}</div>
        <div class="table-wrap"><table><thead><tr><th>商品</th><th class="num">數量</th><th class="num">單價</th></tr></thead><tbody>${items}</tbody></table></div>
        <div style="margin:6px 0" id="wo-sum-${E(w.no)}"><b>商品 ${this._money(w.subtotal)}</b>　運費 ${w.ship ? this._money(w.ship) : '免運'}　<b>應收 ${this._money(w.total)}</b></div>
        <div class="toolbar"><select class="wo-st" data-no="${E(w.no)}">${App.訂單狀態序.map(s => `<option value="${s}" ${s === '未匯入' ? 'selected' : ''}>${App.訂單區標[s]}</option>`).join('')}</select>
          <button class="btn btn-primary btn-sm" data-woimp="${E(w.no)}">✅ 確認匯入</button>
          <button class="btn btn-sm btn-danger" data-wodis="${E(w.no)}">🗑 捨棄</button></div></div>`;
    }).join('');
    box.innerHTML = `<div class="card" style="margin-top:16px"><div class="toolbar"><h2 style="margin:0">🔔 網站新訂單（${L.length}）</h2><div class="spacer"></div>
      <button class="btn btn-sm" id="wo-retry">🔄 重新檢查</button><button class="btn btn-sm" id="wo-chkey">改匯入密碼</button>
      ${L.length > 1 ? '<button class="btn btn-primary btn-sm" id="wo-all">全部匯入（用各自選的狀態）</button>' : ''}</div>${cards}</div>`;
    document.getElementById('wo-retry').addEventListener('click', () => this.load());
    document.getElementById('wo-chkey').addEventListener('click', () => { this.key = ''; this.list = null; this.draw(); });
    const stOf = no => (box.querySelector(`.wo-st[data-no="${no}"]`) || {}).value || '未匯入';
    box.querySelectorAll('[data-woimp]').forEach(b => b.addEventListener('click', () => this.importMany([b.dataset.woimp], stOf)));
    box.querySelectorAll('[data-wodis]').forEach(b => b.addEventListener('click', () => this.discard(b.dataset.wodis)));
    // 改價：可打算式（只允許數字與 + - * / . 括號）；改完即時更新商品合計與應收
    box.querySelectorAll('.wo-price').forEach(inp => inp.addEventListener('change', () => {
      const w = (this.list || []).find(x => x.no === inp.dataset.no); if (!w) return;
      const it = w.items[+inp.dataset.i], s = inp.value.trim();
      let v = 0;
      if (s) { if (!/^[0-9+\-*\/().\s]+$/.test(s)) { alert('價格只能填數字或算式，例：1390*0.95'); inp.value = it.price > 0 ? it.price : ''; return; }
        try { v = Math.round(Function('"use strict";return (' + s + ')')()); } catch (e) { v = NaN; }
        if (!(v >= 0)) { alert('價格算式不正確'); inp.value = it.price > 0 ? it.price : ''; return; } }
      if (it.orig == null) it.orig = it.price;
      if (w.subtotal0 == null) { w.subtotal0 = w.subtotal; w.total0 = w.total; }   // 留住客人原始送來的合計（價格核對用）
      it.price = v; inp.value = v || '';
      w.subtotal = w.items.reduce((a, x) => a + (Number(x.price) || 0) * (Number(x.qty) || 0), 0);
      w.total = w.subtotal + (Number(w.ship) || 0);
      const sum = document.getElementById('wo-sum-' + w.no);
      if (sum) sum.innerHTML = `<b>商品 ${this._money(w.subtotal)}</b>　運費 ${w.ship ? this._money(w.ship) : '免運'}　<b>應收 ${this._money(w.total)}</b>`
        + (Number(it.orig) !== v ? `　<span class="muted">（已改價，原 ${this._money(w.items.reduce((a, x) => a + (Number(x.orig != null ? x.orig : x.price) || 0) * (Number(x.qty) || 0), 0))}）</span>` : '');
    }));
    // ⚠️ 價格不符 → 「套用」網站價
    box.querySelectorAll('[data-woexp]').forEach(b => b.addEventListener('click', () => {
      const w = (this.list || []).find(x => x.no === b.dataset.woexp); if (!w) return;
      const inp = box.querySelector(`.wo-price[data-no="${b.dataset.woexp}"][data-i="${b.dataset.i}"]`); if (!inp) return;
      inp.value = w.items[+b.dataset.i].expect; inp.dispatchEvent(new Event('change'));
    }));
    const all = document.getElementById('wo-all');
    if (all) all.addEventListener('click', () => { if (confirm(`確定匯入全部 ${L.length} 張網站訂單？`)) this.importMany(L.map(w => w.no), stOf); });
  },

  // 網站訂單的價格核對（接單系統收單時已比對網站價格，不符的品項帶 expect／skuBad；合計、運費在這裡用客人原始送來的數字再算一次）
  _priceWarn(w) {
    const out = [], its = w.items || [];
    its.forEach(it => {
      if (it.expect) out.push(`${String(it.name || it.sku).slice(0, 18)} 單價 ${it.orig != null ? it.orig : it.price}，網站 ${it.expect}`);
      if (it.skuBad) out.push(`${String(it.name || it.sku).slice(0, 18)} 貨號 ${it.sku}，網站 ${it.skuBad}`);
    });
    const p = it => Number(it.orig != null ? it.orig : it.price) || 0;
    const sum = its.reduce((a, it) => a + p(it) * (Number(it.qty) || 0), 0);
    const sub0 = w.subtotal0 != null ? w.subtotal0 : w.subtotal, ship = Number(w.ship) || 0, tot0 = w.total0 != null ? w.total0 : w.total;
    if (Number(sub0) !== sum) out.push('商品合計不符');
    if (!its.some(it => !p(it)) && ship !== (sum >= this.FREE_SHIP ? 0 : this.SHIP_FEE)) out.push('運費不符');
    if (Number(tot0) !== Number(sub0) + ship) out.push('應付總額不符');
    return out;
  },

  // 網站訂單 → 客服訂單
  toOrder(w, 狀態) {
    const prods = DB.取商品(), flags = [], specs = [];
    const 品項 = (w.items || []).map(it => {
      const p = prods.find(x => x.貨號 === it.sku);
      if (!it.sku || !p) flags.push(`⚠️成本表找不到貨號「${it.sku || '無'}」（${it.name}）`);
      if (!(Number(it.price) > 0)) flags.push(`⚠️價格待確認：${it.name}`);
      if (it.orig != null && Number(it.orig) !== Number(it.price)) flags.push(`已議價：${it.sku || it.name} 原價${it.orig}→${it.price}`);
      if (it.spec) specs.push(`${it.sku || it.name} 規格：${it.spec}`);
      const 單價 = Number(it.price) > 0 ? Number(it.price) : (p && typeof 賣場售價 === 'function' ? 賣場售價(p, '711賣貨便') : 0) || 0;
      const o = { 貨號: it.sku || '', 數量: Number(it.qty) || 1, 單價 };
      if (it.spec) o.規格 = it.spec;
      if (!p) o.品名 = it.name;
      return o;
    });
    const 備註 = [...flags, ...specs, w.note ? `客人備註：${w.note}` : '', `網站訂單 ${w.no}`].filter(Boolean).join('；');
    const 日期 = (String(w.time).slice(0, 10) || '').replace(/\//g, '-') || new Date().toISOString().slice(0, 10);
    const o = {
      id: 'o' + Date.now() + Math.floor(Math.random() * 1000),
      客人: w.line || w.name, 姓名: w.name, 手機: w.phone, 門市: w.storeName, 店號: w.storeId, 門市地址: w.storeAddr,
      來源: '網站', 網站訂單號: w.no, 網站運費: Number(w.ship) || 0,
      日期, 運費: (Number(w.ship) || 0) === 0 ? this.SHIP_FEE : 0,   // 滿額免運＝賣家吸收 38；客人付運費＝賣家不負擔
      備註, 品項,
    };
    App._setOrderStatus(o, 狀態);
    return o;
  },

  async importMany(nos, stOf) {
    if (this.busy) return; this.busy = true;
    try {
      const orders = DB.取訂單(); let added = 0;
      nos.forEach(no => {
        const w = (this.list || []).find(x => x.no === no); if (!w) return;
        if (orders.some(o => o.網站訂單號 === w.no)) return;   // 已匯入過（例如上次標記失敗）就不重複建立
        orders.push(this.toOrder(w, stOf(no))); added++;
      });
      if (added) DB.存訂單(orders);
      const r = await this._call({ action: 'markOrders', key: this.key, nos, status: '已匯入' });
      if (!r.ok) alert('訂單已存進711賣貨便訂單，但通知網站「已匯入」失敗：' + (r.error || '') + '\n下次檢查時這幾張還會出現，直接再按匯入即可（不會重複建立）。');
    } catch (e) { alert('匯入時發生錯誤：' + e.message); }
    this.busy = false; this.list = null; App.go('orders');
  },

  async discard(no) {
    if (!confirm(`確定捨棄網站訂單 ${no}？（不會進711賣貨便訂單）`)) return;
    try {
      const r = await this._call({ action: 'markOrders', key: this.key, nos: [no], status: '已捨棄' });
      if (!r.ok) return alert('捨棄失敗：' + (r.error || ''));
    } catch (e) { return alert('捨棄失敗：' + e.message); }
    this.list = (this.list || []).filter(w => w.no !== no); this.draw();
  },

  /* ---------------- ⬇️ 賣貨便匯入檔 ---------------- */
  _NAME_BAD: /[0-9０-９`~!@#$%^&*()\/\\|,.<>'?";:_+\-=\[\]{}]/,
  _ordItems(o) { return o.品項 || []; },
  _amount(o) { return this._ordItems(o).reduce((a, it) => a + (Number(it.單價) || 0) * (Number(it.數量) || 0), 0); },
  _fee(o) { return o.網站運費 != null ? Number(o.網站運費) || 0 : (this._amount(o) >= this.FREE_SHIP ? 0 : this.SHIP_FEE); },
  _text(o) {
    const prods = DB.取商品();
    const t = this._ordItems(o).map(it => {
      const p = prods.find(x => x.貨號 === it.貨號);
      return `${p ? p.品名 : (it.品名 || it.貨號)}${it.規格 ? ' ' + it.規格 : ''} ×${it.數量}`;
    }).join('、');
    return t.length > 200 ? t.slice(0, 197) + '…' : t;
  },
  _check(o) {
    const er = [], n = String(o.姓名 || '').trim(), ph = String(o.手機 || '').replace(/[\s-]/g, ''), sn = String(o.店號 || '').trim();
    if (n.length < 2 || n.length > 50 || this._NAME_BAD.test(n)) er.push('姓名要 2 字以上、不能有數字或符號');
    if (!/^09\d{8}$/.test(ph)) er.push('手機要 09 開頭 10 碼');
    if (!/^\d{6}$/.test(sn)) er.push('店號要 6 碼數字');
    const amt = this._amount(o), fee = this._fee(o);
    if (!this._ordItems(o).length) er.push('沒有品項');
    else if (amt + fee < 55 || amt + fee > 20000) er.push(`代收金額 ${amt + fee} 不在 55～20,000`);
    if (this._ordItems(o).some(it => !(Number(it.單價) > 0))) er.push('有品項沒價格');
    return er;
  },

  openExport() {
    const box = document.getElementById('mx-box'); if (!box) return;
    if (box.dataset.open) { box.innerHTML = ''; delete box.dataset.open; return; }
    box.dataset.open = '1';
    const E = s => this._e(s);
    const list = DB.取訂單().filter(o => o.手機 || o.店號 || o.姓名)
      .sort((a, b) => (b.日期 || '').localeCompare(a.日期 || ''));
    if (!list.length) {
      box.innerHTML = `<div class="card" style="margin-top:16px"><h2>⬇️ 賣貨便匯入檔</h2><div class="muted">目前沒有帶姓名／手機／店號的711賣貨便訂單。網站訂單匯入後就會出現在這裡；LINE 訂單可在「新增訂單」填收件資料。</div></div>`;
      return;
    }
    const rows = list.map(o => {
      const er = this._check(o), done = o.賣貨便匯出;
      const def = !er.length && !done && o.狀態 === '未匯入';
      return `<tr><td><input type="checkbox" class="mx-ck" data-id="${o.id}" ${def ? 'checked' : ''} ${er.length ? 'disabled' : ''}></td>
        <td><b>${E(o.姓名 || o.客人)}</b><br><span class="muted" style="font-size:12px">${E(o.手機 || '')}｜${E(o.門市 || '')}（${E(o.店號 || '')}）</span></td>
        <td style="font-size:13px">${E(this._text(o))}</td>
        <td class="num">${this._money(this._amount(o))}<br><span class="muted" style="font-size:12px">運費 ${this._fee(o) ? this._money(this._fee(o)) : '0'}</span></td>
        <td style="font-size:12.5px">${er.length ? `<span class="bad">⚠️ ${E(er.join('；'))}</span>` : done ? `<span class="muted">已匯出 ${E(done)}</span>` : '<span class="good">✓ 可匯出</span>'}</td></tr>`;
    }).join('');
    box.innerHTML = `<div class="card" style="margin-top:16px"><div class="toolbar"><h2 style="margin:0">⬇️ 賣貨便匯入檔</h2><div class="spacer"></div>
      <button class="btn btn-primary" id="mx-dl">下載 Excel（勾選的訂單）</button><button class="btn" id="mx-close">關閉</button></div>
      <div class="muted" style="margin:6px 0 8px">勾選要成立賣貨便訂單的711賣貨便訂單 → 下載 → 到賣貨便後台「訂單工具 → 訂單匯入」上傳。預設只勾「尚未匯入賣貨便」且還沒匯出過的；下載後這些訂單會自動移到「預購待到貨」。有紅字的訂單要先補齊資料（進訂單「編輯」）才能匯出。</div>
      <div class="table-wrap"><table><thead><tr><th></th><th>收件人</th><th>商品</th><th class="num">金額</th><th>狀況</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
    document.getElementById('mx-close').addEventListener('click', () => this.openExport());
    document.getElementById('mx-dl').addEventListener('click', () => this.download());
  },

  download() {
    const ids = [...document.querySelectorAll('.mx-ck:checked')].map(c => c.dataset.id);
    if (!ids.length) return alert('請先勾選要匯出的訂單');
    if (ids.length > 500) return alert('賣貨便一次最多 500 筆');
    Net.guard();   // 離線時先擋，免得檔案下載了、狀態卻沒存到
    const all = DB.取訂單(), sel = ids.map(id => all.find(o => o.id === id)).filter(Boolean);
    const bad = sel.filter(o => this._check(o).length);
    if (bad.length) return alert('有訂單資料不完整：' + bad.map(o => o.客人).join('、'));
    const ymd = d => { const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(d || ''); return m ? `${m[1]}/${+m[2]}/${+m[3]}` : ''; };
    const data = sel.map(o => [
      String(o.姓名).trim(), String(o.手機).replace(/[\s-]/g, ''), String(o.店號).trim(), '常溫', this._text(o),
      String(this._amount(o)), String(this._fee(o)), ymd(o.日期),
      (o.網站訂單號 ? `網站訂單 ${o.網站訂單號}` : (o.備註 || '')).slice(0, 200), String(o.客人 || '').slice(0, 200), '',
    ]);
    const blob = new Blob([this.buildXlsx(data)], { type: 'application/vnd.ms-excel.sheet.macroEnabled.12' });
    const d = new Date(), pad = n => String(n).padStart(2, '0');
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `賣貨便_訂單匯入_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.xlsm`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    const today = `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
    let moved = 0;
    sel.forEach(o => { o.賣貨便匯出 = today; if (o.狀態 === '未匯入') { o.狀態 = '待到貨'; moved++; } });   // 匯出＝已匯入賣貨便 → 移到待到貨
    DB.存訂單(all);
    alert(`已下載 ${sel.length} 筆。\n請到賣貨便後台「訂單工具 → 訂單匯入」上傳，上傳後看「匯入結果」確認每筆都成功。`);
    if (moved) App.go('orders');   // 有訂單換區 → 整頁重畫
    else { this.openExport(); this.openExport(); }   // 關了再開，刷新「已匯出」狀態
  },

  /* ---------------- 賣貨便匯入檔（以官方範例檔 v1.6 為底，只換資料列） ----------------
   * 官方範例檔（含巨集）整份嵌在 js/mx-template.js。產生時：
   *   ‧ 原封複製範例檔裡除了「訂單匯入工作表」和「字串表」以外的所有部分（樣式、巨集、版本號、填寫說明…）
   *   ‧ 在「訂單匯入」工作表第 7 列起填入訂單，字串接在原字串表後面
   * 這樣產出的檔案和你照官方流程填好的 .xlsm 結構一模一樣。 */
  buildXlsx(dataRows) {
    const tpl = Uint8Array.from(atob(MX_TPL_B64), c => c.charCodeAt(0));
    const dv = new DataView(tpl.buffer), dec = new TextDecoder(), enc = new TextEncoder();
    let e = tpl.length - 22; while (e > 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
    const REPLACED = ['xl/worksheets/sheet1.xml', 'xl/sharedStrings.xml'];
    const locals = [], centrals = []; let off = 0;
    for (let i = 0; i < n; i++) {
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      const flags = dv.getUint16(p + 8, true), csize = dv.getUint32(p + 20, true), lh = dv.getUint32(p + 42, true);
      const name = dec.decode(tpl.subarray(p + 46, p + 46 + nl));
      if (!REPLACED.includes(name)) {
        if (flags & 8) throw new Error('範例檔格式不支援（資料描述區）');
        const ln = dv.getUint16(lh + 26, true), lx = dv.getUint16(lh + 28, true);
        const rec = tpl.slice(lh, lh + 30 + ln + lx + csize);
        const cen = tpl.slice(p, p + 46 + nl + xl + cl);
        new DataView(cen.buffer).setUint32(42, off, true);
        locals.push(rec); centrals.push(cen); off += rec.length;
      }
      p += 46 + nl + xl + cl;
    }
    // 組新的字串表與工作表
    const x = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
    const baseUnique = +/uniqueCount="(\d+)"/.exec(MX_SST)[1], baseCount = +/ count="(\d+)"/.exec(MX_SST)[1];
    const added = [], idx = new Map(); let refs = 0;
    const si = s => { s = String(s); if (!idx.has(s)) { idx.set(s, baseUnique + added.length); added.push(s); } refs++; return idx.get(s); };
    const col = k => String.fromCharCode(65 + k);
    const rowsXml = dataRows.map((row, i) => {
      const r = 7 + i;
      return `<row r="${r}" spans="1:11">` + row.slice(0, 10).map((v, k) => (v === '' || v == null) ? '' : `<c r="${col(k)}${r}" s="18" t="s"><v>${si(v)}</v></c>`).join('') + '</row>';
    }).join('');
    const sheet = MX_SHEET1.replace('</sheetData>', rowsXml + '</sheetData>').replace('<dimension ref="A1:K6"/>', `<dimension ref="A1:K${6 + dataRows.length}"/>`);
    const sst = MX_SST.replace(/ count="\d+" uniqueCount="\d+"/, ` count="${baseCount + refs}" uniqueCount="${baseUnique + added.length}"`)
      .replace('</sst>', added.map(s => `<si><t xml:space="preserve">${x(s)}</t></si>`).join('') + '</sst>');
    for (const [name, text] of [['xl/worksheets/sheet1.xml', sheet], ['xl/sharedStrings.xml', sst]]) {
      const f = this._stored(name, enc.encode(text), off);
      locals.push(f.local); centrals.push(f.central); off += f.local.length;
    }
    const cdSize = centrals.reduce((a, c) => a + c.length, 0), cnt = centrals.length;
    const end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, cnt, true); ev.setUint16(10, cnt, true); ev.setUint32(12, cdSize, true); ev.setUint32(16, off, true);
    const out = new Uint8Array(off + cdSize + 22); let q = 0;
    [...locals, ...centrals, end].forEach(c => { out.set(c, q); q += c.length; });
    return out;
  },

  _crcT: null,
  _crc(b) {
    if (!this._crcT) { this._crcT = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; this._crcT[n] = c >>> 0; } }
    let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = this._crcT[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  },
  // 單一檔案（只儲存、不壓縮）的 ZIP 本地標頭＋中央目錄記錄
  _stored(name, data, off) {
    const nm = new TextEncoder().encode(name), crc = this._crc(data), sz = data.length, now = new Date();
    const dt = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
    const dd = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
    const local = new Uint8Array(30 + nm.length + sz), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);
    lv.setUint16(10, dt, true); lv.setUint16(12, dd, true); lv.setUint32(14, crc, true); lv.setUint32(18, sz, true); lv.setUint32(22, sz, true);
    lv.setUint16(26, nm.length, true); local.set(nm, 30); local.set(data, 30 + nm.length);
    const central = new Uint8Array(46 + nm.length), cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true);
    cv.setUint16(12, dt, true); cv.setUint16(14, dd, true); cv.setUint32(16, crc, true); cv.setUint32(20, sz, true); cv.setUint32(24, sz, true);
    cv.setUint16(28, nm.length, true); cv.setUint32(42, off, true); central.set(nm, 46);
    return { local, central };
  },
};

/* ---------------- 📤 更新網站價格（商品成本表 → 賣貨便售價 → 網站） ----------------
 * 網站售價 ＝ 系統「賣貨便售價」；網站原價 ＝ CC／愛屋較低的現價；折數由網站自動算。
 * 比對方式：讀網站目前的商品與貨號對照（SKU、SPEC），逐項找系統商品，再送到接單系統。 */
WebOrders.SITE = 'https://claudiamomi.github.io/LifeExtension/';
WebOrders.SPECIAL = ['LE071', 'LE086', 'LE088', 'AG01', 'SP04'];
WebOrders._rowsFor = function (P, sku, name) {
  const rows = P.filter(p => p.貨號 === sku);
  if (sku === 'NU008') return P.filter(p => /Magnesium Glycinate/.test(p.品名) && /240/.test(p.品名));
  if (!this.SPECIAL.includes(sku)) return rows;
  const pick = rows.find(p => { const n = p.品名;
    if (sku === 'LE071') return /25mg/.test(name) ? /25mg/.test(n) : /100mg/.test(n);
    if (sku === 'LE086') return /10mg/.test(name) ? /10mg/.test(n) : /20mg/.test(n);
    if (sku === 'LE088') return /100mg/.test(name) ? /100mg/.test(n) : /300mg/.test(n);
    if (sku === 'AG01') return /肝/.test(name) ? /Liver|肝/.test(n) : /Spleen|脾/.test(n);
    return /90/.test(name) ? /90/.test(n) : /180/.test(n); });
  return pick ? [pick] : [];
};
WebOrders.buildSitePrices = async function () {
  const t = await (await fetch(this.SITE + '?nc=' + Date.now(), { cache: 'no-store' })).text();
  const a = t.indexOf('const D=') + 8, e = t.indexOf('\n', a);
  const D = JSON.parse(t.slice(a, e).replace(/;$/, ''));
  const SKU = Function('return ' + /const SKU=(\{[^\n]*\});/.exec(t)[1])();
  const SPEC = Function('return ' + /const SPEC=(\{[\s\S]*?\n\});/.exec(t)[1])();
  const P = DB.取商品(); const out = {}, miss = [], noPrice = [];
  const lines = [];
  D.items.forEach(it => { if (it.off) return; const s = SKU[it.i];
    if (SPEC[it.i]) SPEC[it.i].forEach(([sn], vi) => lines.push([it.i + ':' + vi, Array.isArray(s) ? s[vi] : s, sn, it.n]));
    else lines.push([String(it.i), s, it.n, it.n]); });
  lines.forEach(([key, sku, nm, title]) => {
    const rows = this._rowsFor(P, sku, nm);
    if (!rows.length) { miss.push(title.slice(0, 20)); return; }
    const sale = Number(rows[0].賣貨便售價) || 0;
    const refs = rows.flatMap(r => [Number(r.售價), Number(r.愛屋售價)]).filter(x => x > 0);
    if (!sale || !refs.length) { noPrice.push(title.slice(0, 20)); return; }
    out[key] = [Math.min(...refs), sale, sku || ''];   // 第 3 格貨號：接單系統用來核對網站訂單
  });
  return { out, miss, noPrice };
};
WebOrders.pushPrices = async function () {
  if (!this.key) { alert('還沒設定網站匯入密碼，請先到「🔔 網站新訂單」設定。'); return; }
  const btn = document.getElementById('p-pushsite'); if (btn) { btn.disabled = true; btn.textContent = '更新中…'; }
  try {
    const { out, miss, noPrice } = await this.buildSitePrices();
    const n = Object.keys(out).length;
    const warn = (miss.length ? `\n找不到系統商品：${miss.length} 項（${miss.slice(0, 3).join('、')}…）` : '') + (noPrice.length ? `\n沒有賣貨便售價或蝦皮價、這次不更新：${noPrice.length} 項` : '');
    if (!confirm(`要把 ${n} 個價格更新到網站嗎？\n網站售價＝賣貨便售價，原價＝CC／愛屋較低價，折數自動算。${warn}`)) return;
    const r = await this._call({ action: 'setPrices', key: this.key, prices: out });
    if (!r.ok) throw new Error(r.error || '更新失敗');
    alert(`已更新 ${r.count} 個價格。網站約 1 分鐘內重新整理就會看到。`);
  } catch (e) { alert('更新網站價格失敗：' + (e.message || e)); }
  finally { if (btn) { btn.disabled = false; btn.textContent = '📤 更新網站價格'; } }
};
