/**
 * web-orders.js — 網站新訂單匯入 ＋ 7-11 賣貨便「訂單匯入」Excel 產生器
 *
 * 1. 🔔 網站新訂單：向「網站接單系統」（Google Apps Script）讀取客人在網站送出的新訂單，
 *    你按「確認匯入」就轉成客服訂單（品項依貨號自動對上商品成本表），按「捨棄」就不收。
 *    讀訂單需要「匯入密碼」（在接單試算表的「設定」工作表），密碼只存在這台瀏覽器。
 * 2. ⬇️ 賣貨便匯入檔：把有姓名／手機／店號的客服訂單，產生成賣貨便「訂單匯入」規定格式的 .xlsx，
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
      const items = (w.items || []).map(it => {
        const p = prods.find(x => x.貨號 === it.sku);
        return `<tr><td>${it.sku ? `<b>${E(it.sku)}</b>` : '<span class="bad">無貨號</span>'}｜${p ? E(p.品名) : `<span class="bad">⚠️ 成本表找不到</span> ${E(it.name)}`}${it.spec ? `<br><span class="pill wait">規格</span> ${E(it.spec)}` : ''}</td>
          <td class="num">${Number(it.qty) || 0}</td><td class="num">${it.price > 0 ? this._money(it.price) : '<span class="bad">待確認</span>'}</td></tr>`;
      }).join('');
      return `<div class="card" style="margin:10px 0;border:1.5px solid var(--line,#dbe4f0)">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:baseline"><b style="font-size:16px">${E(w.no)}</b><span class="muted">${E(w.time)}</span></div>
        <div style="margin:6px 0">👤 <b>${E(w.name)}</b>　📱 ${E(w.phone)}${w.line ? `　💬 ${E(w.line)}` : ''}<br>🏪 ${E(w.storeName)}門市（${E(w.storeId)}）<span class="muted">${E(w.storeAddr)}</span>${w.note ? `<br>📝 ${E(w.note)}` : ''}</div>
        <div class="table-wrap"><table><thead><tr><th>商品</th><th class="num">數量</th><th class="num">單價</th></tr></thead><tbody>${items}</tbody></table></div>
        <div style="margin:6px 0"><b>商品 ${this._money(w.subtotal)}</b>　運費 ${w.ship ? this._money(w.ship) : '免運'}　<b>應收 ${this._money(w.total)}</b></div>
        <div class="toolbar"><select class="wo-st" data-no="${E(w.no)}">${App.訂單狀態序.map(s => `<option value="${s}" ${s === '可出貨' ? 'selected' : ''}>${App.訂單區標[s]}</option>`).join('')}</select>
          <button class="btn btn-primary btn-sm" data-woimp="${E(w.no)}">✅ 確認匯入</button>
          <button class="btn btn-sm btn-danger" data-wodis="${E(w.no)}">🗑 捨棄</button></div></div>`;
    }).join('');
    box.innerHTML = `<div class="card" style="margin-top:16px"><div class="toolbar"><h2 style="margin:0">🔔 網站新訂單（${L.length}）</h2><div class="spacer"></div>
      <button class="btn btn-sm" id="wo-retry">🔄 重新檢查</button><button class="btn btn-sm" id="wo-chkey">改匯入密碼</button>
      ${L.length > 1 ? '<button class="btn btn-primary btn-sm" id="wo-all">全部匯入（用各自選的狀態）</button>' : ''}</div>${cards}</div>`;
    document.getElementById('wo-retry').addEventListener('click', () => this.load());
    document.getElementById('wo-chkey').addEventListener('click', () => { this.key = ''; this.list = null; this.draw(); });
    const stOf = no => (box.querySelector(`.wo-st[data-no="${no}"]`) || {}).value || '可出貨';
    box.querySelectorAll('[data-woimp]').forEach(b => b.addEventListener('click', () => this.importMany([b.dataset.woimp], stOf)));
    box.querySelectorAll('[data-wodis]').forEach(b => b.addEventListener('click', () => this.discard(b.dataset.wodis)));
    const all = document.getElementById('wo-all');
    if (all) all.addEventListener('click', () => { if (confirm(`確定匯入全部 ${L.length} 張網站訂單？`)) this.importMany(L.map(w => w.no), stOf); });
  },

  // 網站訂單 → 客服訂單
  toOrder(w, 狀態) {
    const prods = DB.取商品(), flags = [], specs = [];
    const 品項 = (w.items || []).map(it => {
      const p = prods.find(x => x.貨號 === it.sku);
      if (!it.sku || !p) flags.push(`⚠️成本表找不到貨號「${it.sku || '無'}」（${it.name}）`);
      if (!(Number(it.price) > 0)) flags.push(`⚠️價格待確認：${it.name}`);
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
      if (!r.ok) alert('訂單已存進客服訂單，但通知網站「已匯入」失敗：' + (r.error || '') + '\n下次檢查時這幾張還會出現，直接再按匯入即可（不會重複建立）。');
    } catch (e) { alert('匯入時發生錯誤：' + e.message); }
    this.busy = false; this.list = null; App.go('orders');
  },

  async discard(no) {
    if (!confirm(`確定捨棄網站訂單 ${no}？（不會進客服訂單）`)) return;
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
      box.innerHTML = `<div class="card" style="margin-top:16px"><h2>⬇️ 賣貨便匯入檔</h2><div class="muted">目前沒有帶姓名／手機／店號的客服訂單。網站訂單匯入後就會出現在這裡；LINE 訂單可在「新增訂單」填收件資料。</div></div>`;
      return;
    }
    const rows = list.map(o => {
      const er = this._check(o), done = o.賣貨便匯出;
      const def = !er.length && !done && o.狀態 === '可出貨';
      return `<tr><td><input type="checkbox" class="mx-ck" data-id="${o.id}" ${def ? 'checked' : ''} ${er.length ? 'disabled' : ''}></td>
        <td><b>${E(o.姓名 || o.客人)}</b><br><span class="muted" style="font-size:12px">${E(o.手機 || '')}｜${E(o.門市 || '')}（${E(o.店號 || '')}）</span></td>
        <td style="font-size:13px">${E(this._text(o))}</td>
        <td class="num">${this._money(this._amount(o))}<br><span class="muted" style="font-size:12px">運費 ${this._fee(o) ? this._money(this._fee(o)) : '0'}</span></td>
        <td style="font-size:12.5px">${er.length ? `<span class="bad">⚠️ ${E(er.join('；'))}</span>` : done ? `<span class="muted">已匯出 ${E(done)}</span>` : '<span class="good">✓ 可匯出</span>'}</td></tr>`;
    }).join('');
    box.innerHTML = `<div class="card" style="margin-top:16px"><div class="toolbar"><h2 style="margin:0">⬇️ 賣貨便匯入檔</h2><div class="spacer"></div>
      <button class="btn btn-primary" id="mx-dl">下載 Excel（勾選的訂單）</button><button class="btn" id="mx-close">關閉</button></div>
      <div class="muted" style="margin:6px 0 8px">勾選要成立賣貨便訂單的客服訂單 → 下載 → 到賣貨便後台「訂單工具 → 訂單匯入」上傳。預設只勾「可出貨」且還沒匯出過的。有紅字的訂單要先補齊資料（進訂單「編輯」）才能匯出。</div>
      <div class="table-wrap"><table><thead><tr><th></th><th>收件人</th><th>商品</th><th class="num">金額</th><th>狀況</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
    document.getElementById('mx-close').addEventListener('click', () => this.openExport());
    document.getElementById('mx-dl').addEventListener('click', () => this.download());
  },

  download() {
    const ids = [...document.querySelectorAll('.mx-ck:checked')].map(c => c.dataset.id);
    if (!ids.length) return alert('請先勾選要匯出的訂單');
    if (ids.length > 500) return alert('賣貨便一次最多 500 筆');
    const all = DB.取訂單(), sel = ids.map(id => all.find(o => o.id === id)).filter(Boolean);
    const bad = sel.filter(o => this._check(o).length);
    if (bad.length) return alert('有訂單資料不完整：' + bad.map(o => o.客人).join('、'));
    const ymd = d => { const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(d || ''); return m ? `${m[1]}/${+m[2]}/${+m[3]}` : ''; };
    const data = sel.map(o => [
      String(o.姓名).trim(), String(o.手機).replace(/[\s-]/g, ''), String(o.店號).trim(), '常溫', this._text(o),
      String(this._amount(o)), String(this._fee(o)), ymd(o.日期),
      (o.網站訂單號 ? `網站訂單 ${o.網站訂單號}` : (o.備註 || '')).slice(0, 200), String(o.客人 || '').slice(0, 200), '',
    ]);
    const blob = new Blob([this.buildXlsx(data)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const d = new Date(), pad = n => String(n).padStart(2, '0');
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `賣貨便_訂單匯入_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.xlsx`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    const today = `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
    sel.forEach(o => { o.賣貨便匯出 = today; });
    DB.存訂單(all);
    alert(`已下載 ${sel.length} 筆。\n請到賣貨便後台「訂單工具 → 訂單匯入」上傳，上傳後看「匯入結果」確認每筆都成功。`);
    this.openExport(); this.openExport();   // 關了再開，刷新「已匯出」狀態
  },

  /* ---------------- 最小 .xlsx 產生器（不用外部套件；格式照賣貨便範例檔 v1.6） ---------------- */
  buildXlsx(dataRows) {
    const strings = [], idx = new Map();
    const si = s => { s = String(s); if (!idx.has(s)) { idx.set(s, strings.length); strings.push(s); } return idx.get(s); };
    const col = n => String.fromCharCode(65 + n);
    const sheet = rowsByNo => {
      const body = Object.keys(rowsByNo).map(Number).sort((a, b) => a - b).map(r =>
        `<row r="${r}">` + rowsByNo[r].map((v, c) => (v === '' || v == null) ? '' : `<c r="${col(c)}${r}" s="1" t="s"><v>${si(v)}</v></c>`).join('') + '</row>').join('');
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
    };
    const r1 = {
      1: ['賣貨便- 訂單匯入檢核'],
      2: ['請在本檔案填入商品資料，一次最多可以上傳 500 筆商品資料'],
      3: ['按下 「驗證」 後，會協助您檢查資料格式。'],
      4: ['【註：若整筆資料不要，請選取整列後按右鍵刪除】'],
      6: ['＊取件人姓名', '＊取件人手機', '＊取件門市', '* 溫層', '＊商品', '＊訂單金額', '＊運費金額', '買家下訂日期', '商品備註', '其他資訊\n(FB/LINE/IG帳號)', 'excel驗證結果說明'],
    };
    dataRows.forEach((row, i) => { r1[7 + i] = row; });
    const sheet1 = sheet(r1);
    const sheet2 = sheet({ 1: ['版本號：', '1.6', '請勿任意更改版本號(B1欄)'] });
    const x = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
    const sst = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map(s => `<si><t xml:space="preserve">${x(s)}</t></si>`).join('')}</sst>`;
    const files = {
      '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
      '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="訂單匯入" sheetId="1" r:id="rId1"/><sheet name="填寫說明" sheetId="2" r:id="rId2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
      // 所有儲存格都是「文字」格式（numFmtId 49 = @），手機／店號才不會掉開頭的 0
      'xl/styles.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
      'xl/worksheets/sheet1.xml': sheet1,
      'xl/worksheets/sheet2.xml': sheet2,
      'xl/sharedStrings.xml': sst,   // 要放在 sheet 之後產生，字串表才完整
    };
    const enc = new TextEncoder();
    return this._zip(Object.keys(files).map(n => ({ name: n, data: enc.encode(files[n]) })));
  },

  _crcT: null,
  _crc(b) {
    if (!this._crcT) { this._crcT = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; this._crcT[n] = c >>> 0; } }
    let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = this._crcT[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  },
  // ZIP（只儲存、不壓縮）
  _zip(files) {
    const enc = new TextEncoder(), now = new Date();
    const dt = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
    const dd = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
    const chunks = [], central = []; let off = 0;
    const u16 = v => [v & 255, (v >> 8) & 255], u32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    files.forEach(f => {
      const nm = enc.encode(f.name), crc = this._crc(f.data), sz = f.data.length;
      const lh = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(dt), ...u16(dd), ...u32(crc), ...u32(sz), ...u32(sz), ...u16(nm.length), ...u16(0)]);
      chunks.push(lh, nm, f.data);
      central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(dt), ...u16(dd), ...u32(crc), ...u32(sz), ...u32(sz), ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nm);
      off += lh.length + nm.length + sz;
    });
    const cdSize = central.reduce((a, c) => a + c.length, 0);
    const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(off), ...u16(0)]);
    const out = new Uint8Array(off + cdSize + end.length); let p = 0;
    [...chunks, ...central, end].forEach(c => { out.set(c, p); p += c.length; });
    return out;
  },
};
