/**
 * cust-history.js — 🔎 客人查詢：查某位客人以前買過什麼、成交價多少
 *
 * 資料來源就是客服訂單（DB.取訂單），含「已取貨收款」。不另外存資料，所以不會和雲端同步打架。
 *   1. 客服訂單頁最上面的搜尋框：輸入 LINE 暱稱／姓名／手機／買過的商品（可多個關鍵字，空白隔開）
 *   2. 訂單明細頁的「這位客人的其他訂單」：顯示同一位客人的歷史，並列出本單商品「上次成交價」
 * 認人規則：有手機就用手機（最準）；沒有手機的舊訂單用姓名／LINE 暱稱，並併進同暱稱的有手機客人。
 */
const CustHist = {
  _E: s => (typeof App !== 'undefined' && App._esc) ? App._esc(s) : String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
  _digits: s => String(s || '').replace(/\D/g, ''),

  _nameOf(h, it) {
    const p = DB.取商品().find(x => x.貨號 === h);
    return p ? p.品名 : (it && it.品名) || h || '';
  },
  _sum(o) { return (o.品項 || []).reduce((a, it) => a + (Number(it.單價) || 0) * (Number(it.數量) || 0), 0); },

  // 依客人分組：回傳 [{key, 名稱[], 姓名[], 手機, 訂單[]}]，訂單新到舊
  groups() {
    const L = DB.取訂單(), byKey = new Map(), noPhone = [];
    L.forEach(o => {
      const ph = this._digits(o.手機);
      if (ph.length >= 9) {
        const g = byKey.get(ph) || { 手機: ph, 名稱: new Set(), 姓名: new Set(), 訂單: [] };
        g.訂單.push(o); if (o.客人) g.名稱.add(o.客人); if (o.姓名) g.姓名.add(o.姓名); byKey.set(ph, g);
      } else noPhone.push(o);
    });
    const loose = new Map();
    noPhone.forEach(o => {
      const nm = (o.客人 || o.姓名 || '').trim();
      let target = null;
      byKey.forEach(g => { if (!target && (g.名稱.has(nm) || g.姓名.has(nm))) target = g; });
      if (target) { target.訂單.push(o); return; }
      const g = loose.get(nm) || { 手機: '', 名稱: new Set(), 姓名: new Set(), 訂單: [] };
      if (o.客人) g.名稱.add(o.客人); if (o.姓名) g.姓名.add(o.姓名); g.訂單.push(o); loose.set(nm, g);
    });
    const all = [...byKey.values(), ...loose.values()];
    all.forEach(g => g.訂單.sort((a, b) => String(b.日期 || '').localeCompare(String(a.日期 || ''))));
    return all;
  },

  _hay(g) {
    const items = [];
    g.訂單.forEach(o => (o.品項 || []).forEach(it => items.push(it.貨號, this._nameOf(it.貨號, it), it.規格 || '')));
    return [g.手機, ...g.名稱, ...g.姓名, ...items].join(' ').toLowerCase();
  },

  // 各商品上次成交價（新到舊，第一次出現的就是最近一次）
  _lastPrices(orders) {
    const m = new Map();
    orders.forEach(o => (o.品項 || []).forEach(it => {
      const k = it.貨號 || it.品名; if (!k || m.has(k)) return;
      m.set(k, { 名: this._nameOf(it.貨號, it), 價: Number(it.單價) || 0, 日期: o.日期 || '', 規格: it.規格 || '' });
    }));
    return [...m.values()];
  },

  _orderHtml(o) {
    const E = this._E, st = o.狀態 || '待到貨';
    const items = (o.品項 || []).map(it => `${E(this._nameOf(it.貨號, it))}${it.規格 ? ` <span class="muted">${E(it.規格)}</span>` : ''} ×${it.數量}　<b>${錢(Number(it.單價) || 0)}</b>`).join('<br>') || '<span class="muted">（無品項）</span>';
    const deal = /已議價[^；]*/.exec(o.備註 || '');
    return `<tr><td style="white-space:nowrap">${E(o.日期 || '')}<br><span class="muted" style="font-size:11.5px">${E((App.訂單區標 || {})[st] || st)}</span></td>
      <td style="font-size:13px">${items}${deal ? `<br><span class="pill wait">${E(deal[0])}</span>` : ''}${o.備註 && !deal ? `<br><span class="muted" style="font-size:11.5px">📝 ${E(o.備註)}</span>` : ''}</td>
      <td class="num">${錢(this._sum(o))}</td>
      <td><button class="btn btn-sm" data-chopen="${E(o.id)}">明細</button></td></tr>`;
  },

  _card(g, opt) {
    opt = opt || {};
    const E = this._E, os = g.訂單, total = os.reduce((a, o) => a + this._sum(o), 0);
    const title = [...g.名稱][0] || [...g.姓名][0] || '（未命名）';
    const other = [...g.姓名].filter(x => x !== title), others = [...g.名稱].filter(x => x !== title);
    const last = this._lastPrices(os);
    return `<div class="card" style="margin:10px 0;border:1.5px solid var(--line,#dbe4f0)">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:baseline"><b style="font-size:16px">${E(title)}</b>
        ${other.length ? `<span>👤 ${E(other.join('、'))}</span>` : ''}${others.length ? `<span class="muted">（也用過：${E(others.join('、'))}）</span>` : ''}
        ${g.手機 ? `<span>📱 ${E(g.手機)}</span>` : '<span class="muted">（沒有手機資料）</span>'}</div>
      <div class="muted" style="margin:4px 0">共 ${os.length} 張訂單・累計 ${錢(total)}・最近一次 ${E(os[0].日期 || '')}</div>
      ${opt.noLast ? '' : `<details ${opt.open ? 'open' : ''} style="margin:6px 0"><summary style="cursor:pointer"><b>各商品上次成交價</b>（${last.length} 項）</summary>
        <div class="table-wrap"><table><thead><tr><th>商品</th><th class="num">上次價格</th><th>日期</th></tr></thead><tbody>
        ${last.map(x => `<tr><td>${E(x.名)}${x.規格 ? ` <span class="muted">${E(x.規格)}</span>` : ''}</td><td class="num"><b>${錢(x.價)}</b></td><td>${E(x.日期)}</td></tr>`).join('')}</tbody></table></div></details>`}
      <details ${opt.open ? 'open' : ''}><summary style="cursor:pointer"><b>訂單紀錄</b>（新到舊）</summary>
        <div class="table-wrap"><table><thead><tr><th>日期</th><th>商品／成交單價</th><th class="num">金額</th><th></th></tr></thead>
        <tbody>${os.slice(0, opt.limit || 50).map(o => this._orderHtml(o)).join('')}</tbody></table></div></details></div>`;
  },

  /* ---------- 1. 客服訂單頁搜尋框 ---------- */
  mount() {
    const box = document.getElementById('cq-box'); if (!box) return;
    box.innerHTML = `<div class="card" style="margin-top:16px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>🔎 客人查詢</b>
      <input id="cq-in" class="search" type="search" style="flex:1;min-width:220px" placeholder="LINE 暱稱／姓名／手機／買過的商品（可多個關鍵字，用空白隔開）" autocomplete="off"></div>
      <div id="cq-out" class="muted" style="margin-top:6px;font-size:13px">想看客人上次買什麼、價格多少？輸入一部分名字或手機就可以。</div></div>`;
    const inp = document.getElementById('cq-in'), out = document.getElementById('cq-out');
    let tm = null;
    const run = () => {
      const q = inp.value.trim().toLowerCase();
      if (!q) { out.className = 'muted'; out.innerHTML = '想看客人上次買什麼、價格多少？輸入一部分名字或手機就可以。'; return; }
      const toks = q.split(/\s+/).filter(Boolean);
      const hits = this.groups().filter(g => { const h = this._hay(g); return toks.every(t => h.includes(t)); })
        .sort((a, b) => String(b.訂單[0].日期 || '').localeCompare(String(a.訂單[0].日期 || '')));
      out.className = '';
      if (!hits.length) { out.innerHTML = '<div class="muted">找不到符合的客人。試試只輸入名字的一部分，或手機後幾碼。</div>'; return; }
      out.innerHTML = `<div class="muted" style="margin-bottom:4px">找到 ${hits.length} 位客人${hits.length > 20 ? '（只顯示前 20 位，請再縮小關鍵字）' : ''}</div>`
        + hits.slice(0, 20).map(g => this._card(g, { open: hits.length === 1 })).join('');
      out.querySelectorAll('[data-chopen]').forEach(b => b.addEventListener('click', () => App.orderDetail(b.dataset.chopen)));
    };
    inp.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(run, 200); });
  },

  /* ---------- 2. 訂單明細頁：這位客人的其他訂單 ---------- */
  mountDetail(o) {
    const box = document.getElementById('ch-box'); if (!box || !o) return;
    const g = this.groups().find(x => x.訂單.some(y => y.id === o.id));
    const others = g ? g.訂單.filter(x => x.id !== o.id) : [];
    if (!others.length) { box.innerHTML = `<div class="hint" style="margin-top:16px">🆕 這位客人目前沒有其他訂單紀錄（第一次下單）</div>`; return; }
    // 本單商品的上次成交價（只看「其他」訂單）
    const last = this._lastPrices(others), E = this._E;
    const rel = (o.品項 || []).map(it => {
      const nm = this._nameOf(it.貨號, it), hit = last.find(x => x.名 === nm);
      return hit ? `<li>${E(nm)}：上次 <b>${錢(hit.價)}</b>（${E(hit.日期)}）${Number(it.單價) !== hit.價 ? `，這次 ${錢(Number(it.單價) || 0)}` : '，這次相同'}</li>` : `<li>${E(nm)}：<span class="muted">第一次買</span></li>`;
    }).join('');
    const total = others.reduce((a, x) => a + this._sum(x), 0);
    box.innerHTML = `<div class="card" style="margin-top:16px"><h2>🧑‍🤝‍🧑 這位客人的其他訂單（${others.length} 張・累計 ${錢(total)}）</h2>
      ${rel ? `<ul style="margin:4px 0 8px 18px">${rel}</ul>` : ''}
      <details><summary style="cursor:pointer">展開訂單紀錄</summary>
      <div class="table-wrap"><table><thead><tr><th>日期</th><th>商品／成交單價</th><th class="num">金額</th><th></th></tr></thead>
      <tbody>${others.slice(0, 30).map(x => this._orderHtml(x)).join('')}</tbody></table></div></details></div>`;
    box.querySelectorAll('[data-chopen]').forEach(b => b.addEventListener('click', () => App.orderDetail(b.dataset.chopen)));
  },
};
