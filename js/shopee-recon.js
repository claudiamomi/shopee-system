/* ============================================================
 * shopee-recon.js — 🧾 蝦皮對帳：上傳蝦皮「進帳報表」Excel（Income.進帳.tw.*.xlsx），逐筆核對手續費有沒有多扣
 *
 * 核對規則（2026-12 用 CC 12/1–12/20 進帳報表 88 筆驗證，85 筆完全吻合）：
 *   成交手續費 ＝ (商品原價＋賣場商品促銷折扣) × 成交費率，四捨五入
 *                成交費率：訂單成立日早於新制生效日 6%、之後 8%；成立日是促銷檔期再 +2%（舊制）／+4%（新制）
 *   金流與系統處理費 ＝ (商品原價＋賣場商品促銷折扣＋買家支付運費) × 報表上的金流費率（2.5%），四捨五入
 *   免運方案固定費（只核對有設固定費的賣場，例如 CC）：舊制 $60、新制 $65（取自賣場設定的 固定費／舊制.固定費）
 *   預購訂單服務費：0（現貨）或最多 3%（整單預購）；介於中間＝只有部分商品是預購，正常
 *   錢包入帳金額 ＝ 報表各欄加總
 * 檔案只在這台瀏覽器讀取，不會上傳、不存雲端。
 * ============================================================ */
const Recon = {
  R: { 舊成交: 0.06, 新成交: 0.08, 舊活動: 0.02, 新活動: 0.04, 預購: 0.03 },
  result: null,
  ACCK: 'recon-account-store',   // 蝦皮帳號 → 賣場 的對應（記在這台）

  /* ---------- 讀 xlsx（純瀏覽器：解 zip ＋ DecompressionStream） ---------- */
  async _unzip(buf, want) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf), out = {};
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('這不是 Excel（.xlsx）檔');
    let p = dv.getUint32(eocd + 16, true);
    const n = dv.getUint16(eocd + 10, true), td = new TextDecoder();
    for (let k = 0; k < n; k++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true), name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + elen + clen;
      if (!want(name)) continue;
      const ds = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      const raw = u8.subarray(ds, ds + csize);
      if (method === 0) out[name] = td.decode(raw);
      else if (method === 8) out[name] = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    return out;
  },
  async readXlsx(file) {
    const f = await this._unzip(await file.arrayBuffer(), n => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(n));
    const X = s => new DOMParser().parseFromString(s || '<x/>', 'application/xml');
    const ss = [...X(f['xl/sharedStrings.xml']).getElementsByTagName('si')].map(si => [...si.getElementsByTagName('t')].map(t => t.textContent).join(''));
    const rels = {}; [...X(f['xl/_rels/workbook.xml.rels']).getElementsByTagName('Relationship')].forEach(r => rels[r.getAttribute('Id')] = r.getAttribute('Target'));
    const sheets = {};
    [...X(f['xl/workbook.xml']).getElementsByTagName('sheet')].forEach(s => {
      const t = rels[s.getAttribute('r:id')] || ''; const path = 'xl/' + t.replace(/^\/?xl\//, '');
      if (!f[path]) return;
      const rows = [];
      [...X(f[path]).getElementsByTagName('row')].forEach(r => {
        const row = [];
        [...r.getElementsByTagName('c')].forEach(c => {
          const col = c.getAttribute('r').replace(/\d+/g, '').split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
          const ty = c.getAttribute('t'), v = c.getElementsByTagName('v')[0];
          row[col] = ty === 's' ? ss[+(v && v.textContent)] : ty === 'inlineStr' ? c.textContent : (v ? v.textContent : '');
        });
        rows.push(row);
      });
      sheets[s.getAttribute('name')] = rows;
    });
    return sheets;
  },
  // 找表頭列（含所有 must 欄名）→ 回傳 [{欄名:值}]，只留「訂單編號」有值的列
  _table(rows, must) {
    const h = (rows || []).findIndex(r => must.every(m => (r || []).includes(m)));
    if (h < 0) return [];
    const head = rows[h];
    return rows.slice(h + 1).map(r => { const o = {}; head.forEach((k, i) => { if (k) o[k] = (r || [])[i]; }); return o; })
      .filter(o => o['訂單編號'] && /^[0-9A-Z]{8,}$/.test(String(o['訂單編號']).trim()));
  },

  /* ---------- 核對 ---------- */
  analyze(sheets, storeKey) {
    const inc = this._table(sheets['Income'], ['訂單編號', '成交手續費', '錢包入帳金額']);
    if (!inc.length) throw new Error('找不到「Income」工作表的訂單資料，請確認是蝦皮「進帳報表」');
    const svc = {}, svcHead = (sheets['Service Fee Details'] || []).find(r => (r || []).includes('訂單編號')) || [];
    this._table(sheets['Service Fee Details'], ['訂單編號']).forEach(o => {
      let 方案 = 0, 預購 = 0, 其他 = 0;
      svcHead.forEach(k => { if (!k || k === '序號' || k === '訂單編號') return; const v = this._n(o[k]);
        if (/預購/.test(k)) 預購 += v; else if (/方案/.test(k)) 方案 += v; else 其他 += v; });
      svc[String(o['訂單編號']).trim()] = { 方案, 預購, 其他 };
    });
    const 賣場 = DB.取賣場()[storeKey] || {}, 活動 = new Set(DB.取活動日() || []);
    const 新制日 = SPEC.新制生效日, R = this.R, N = this._n;
    const rows = inc.map(o => {
      const id = String(o['訂單編號']).trim(), d = String(o['訂單成立日期'] || '').slice(0, 10);
      const 原價 = N(o['商品原價']), 折扣 = N(o['賣場商品促銷折扣']), 運費 = N(o['買家支付運費']), base = 原價 + 折扣;
      const 舊 = d && d < 新制日, 檔期 = 活動.has(d);
      const 成交率 = (舊 ? R.舊成交 : R.新成交) + (檔期 ? (舊 ? R.舊活動 : R.新活動) : 0);
      const 金流率 = (parseFloat(String(o['金流與系統處理費率'] || '2.5').replace('%', '')) || 2.5) / 100;
      const s = svc[id] || null;
      const 實 = { 成交: -N(o['成交手續費']), 金流: -N(o['金流與系統處理費']), 其他: -N(o['其他服務費']) };
      const 應 = { 成交: Math.round(base * 成交率), 金流: Math.round((base + 運費) * 金流率) };
      const 問題 = [], 提醒 = [];   // 問題＝多扣（對妳不利）；提醒＝少扣或需留意
      const chk = (k, 名) => { const df = 實[k] - 應[k]; if (df > 1) 問題.push({ 名, 實: 實[k], 應: 應[k], 差: df }); else if (df < -1) 提醒.push(`${名}少扣 ${-df}（應 ${應[k]}，實扣 ${實[k]}）`); return df > 1 ? df : 0; };
      let 多扣 = 0;
      if (N(o['退款金額'])) 提醒.push('有退款，手續費未核對');
      else {
        多扣 += chk('成交', `成交手續費（${Math.round(成交率 * 100)}%${檔期 ? '，含促銷檔期' : ''}）`);
        多扣 += chk('金流', `金流與系統處理費（${(金流率 * 100).toFixed(1)}%）`);
      }
      // 其他服務費：免運方案固定費＋預購＋其他
      const 固定 = Number(舊 ? (賣場.舊制 && 賣場.舊制.固定費 != null ? 賣場.舊制.固定費 : 賣場.固定費) : 賣場.固定費) || 0;
      if (s) {
        const 細 = -(s.方案 + s.預購 + s.其他);
        if (實.其他 - 細 > 1) { 問題.push({ 名: '其他服務費（比明細表多）', 實: 實.其他, 應: 細, 差: 實.其他 - 細 }); 多扣 += 實.其他 - 細; }
        else if (細 - 實.其他 > 1) 提醒.push(`其他服務費實扣 ${實.其他}，比明細表的 ${細} 少 ${細 - 實.其他}`);
        if (固定 > 0) {
          const df = -s.方案 - 固定;
          if (df > 1) { 問題.push({ 名: '免運方案固定費', 實: -s.方案, 應: 固定, 差: df }); 多扣 += df; }
          else if (df < -1) 提醒.push(s.方案 ? `免運方案固定費少扣（實扣 ${-s.方案}，應 ${固定}）` : `沒有收免運方案固定費（應 ${固定}）`);
        }
        const 預上限 = Math.round(base * R.預購), 預 = -s.預購;
        if (預 > 預上限 + 1) { 問題.push({ 名: '預購訂單服務費（超過 3%）', 實: 預, 應: 預上限, 差: 預 - 預上限 }); 多扣 += 預 - 預上限; }
        else if (預 > 0 && 預 < 預上限 - 1) 提醒.push(`預購服務費 ${預}（整單預購是 ${預上限}，應是只有部分商品預購）`);
      } else if (固定 > 0) 提醒.push(實.其他 ? `明細表沒有這筆，其他服務費 ${實.其他} 未核對` : `沒有收免運方案固定費（應 ${固定}）`);
      // 入帳金額＝各欄加總
      const 加總 = ['商品原價', '賣場商品促銷折扣', '退款金額', '蝦皮補貼金額', '賣家負擔優惠券', '賣家負擔共資券', '賣家負擔蝦幣回饋券', '賣家負擔蝦幣回饋共資券',
        '買家支付運費', '蝦皮補助運費', '蝦皮代付運費', '退貨運費', 'AMS推廣費用', '成交手續費', '其他服務費', '金流與系統處理費', '損失賠償'].reduce((a, k) => a + N(o[k]), 0);
      const 入帳 = N(o['錢包入帳金額']);
      if (Math.abs(加總 - 入帳) > 1) 提醒.push(`入帳金額 ${入帳} 和各欄加總 ${加總} 不一致`);
      return { id, 日期: d, 入帳日: String(o['錢包入帳日期'] || '').slice(0, 10), 原價: base, 實, 應, 預購: s ? -s.預購 : 0, 固定: s ? -s.方案 : 0,
        費用: 實.成交 + 實.金流 + 實.其他, 入帳, 檔期, 舊, 問題, 提醒, 多扣 };
    });
    const sum = k => rows.reduce((a, r) => a + (typeof k === 'function' ? k(r) : r[k]), 0);
    return { rows, 帳號: this._summary(sheets, '賣家帳號'), 從: this._summary(sheets, '從'), 至: this._summary(sheets, '至'), storeKey,
      訂單: rows.length, 營業額: sum('原價'), 費用: sum('費用'), 入帳: sum('入帳'), 多扣: sum('多扣'),
      問題單: rows.filter(r => r.問題.length).length, 提醒單: rows.filter(r => r.提醒.length).length, 預購單: rows.filter(r => r.預購 > 0).length,
      合格: rows.filter(r => !r.問題.length && !r.提醒.length).length };
  },
  _n(v) { const x = Number(String(v == null ? '' : v).replace(/[,\s]/g, '')); return Number.isFinite(x) ? x : 0; },
  _summary(sheets, label) { const r = (sheets['Summary'] || []).find(r => (r || [])[0] === label); return r ? String(r[1] || '') : ''; },

  /* ---------- 訂單報表（算毛利用）：記住每筆訂單賣了哪些商品，只存訂單編號／日期／貨號／數量／品名，不存客人資料 ---------- */
  ORDK: 'recon-orders-v1',
  _orders() { try { return JSON.parse(localStorage.getItem(this.ORDK) || '{}'); } catch (e) { return {}; } },
  async readOrders(file, password) {
    let buf = await file.arrayBuffer();
    if (typeof XlsxDecrypt !== 'undefined' && XlsxDecrypt.isEncrypted(buf)) {
      if (!password) { const e = new Error('這份訂單報表有密碼'); e.needPw = true; throw e; }
      buf = await XlsxDecrypt.decrypt(buf, password);
    }
    const sheets = await this.readXlsx(new Blob([buf]));
    const rows = Object.values(sheets).find(r => (r || []).some(x => (x || []).includes('訂單編號') && x.includes('數量')));
    const list = this._table(rows, ['訂單編號', '數量']);
    if (!list.length) throw new Error(`${file.name} 不是蝦皮訂單報表`);
    const db = this._orders(), seen = {};
    list.forEach(o => {
      const id = String(o['訂單編號']).trim();
      if (!seen[id]) { seen[id] = 1; db[id] = { d: String(o['訂單成立日期'] || '').slice(0, 10), st: String(o['訂單狀態'] || '').slice(0, 6), it: [] }; }
      const q = this._n(o['數量']) - this._n(o['退貨數量']);
      db[id].it.push([String(o['商品選項貨號'] || '').trim(), String(o['主商品貨號'] || '').trim(), q, String(o['商品名稱'] || '').slice(0, 40), String(o['商品選項名稱'] || '').slice(0, 30), this._n(o['商品活動價格']) || this._n(o['商品原價'])]);
    });
    const ids = Object.keys(db);                                   // 最多留 6000 筆，太舊的先丟
    if (ids.length > 6000) ids.sort((a, b) => (db[a].d || '').localeCompare(db[b].d || '')).slice(0, ids.length - 6000).forEach(k => delete db[k]);
    localStorage.setItem(this.ORDK, JSON.stringify(db));
    const ds = Object.keys(seen).map(k => db[k].d).filter(Boolean).sort();
    return { n: Object.keys(seen).length, from: ds[0] || '', to: ds[ds.length - 1] || '' };
  },
  // 蝦皮貨號 → 系統商品：選項貨號（去掉結尾 S 現貨／W 預購）→ 選項貨號原樣 → 主商品貨號
  _prod(opt, main) {
    const P = this._pmap || (this._pmap = Object.fromEntries(DB.取商品().filter(p => p.貨號).map(p => [String(p.貨號).toUpperCase(), p])));
    const c = [opt.replace(/[SW]$/i, ''), opt, main, main.replace(/[SW]$/i, '')].map(s => String(s || '').toUpperCase()).filter(Boolean);
    for (const k of c) if (P[k]) return P[k];
    return null;
  },
  // 每筆真實毛利 ＝ 錢包入帳 − 商品成本 − 營業稅（稅率取賣場設定的「稅」，CC 5%）
  profit(r) {
    this._pmap = null;
    const db = this._orders(), 賣場 = DB.取賣場()[r.storeKey] || {}, 稅率 = Number(賣場.稅) || 0;
    const byItem = {}, miss = {};
    let n = 0, 入帳 = 0, 成本 = 0, 稅 = 0, 營業額 = 0, 缺 = 0;
    r.rows.forEach(x => {
      x.毛利 = null; x.品項 = null;
      const o = db[x.id]; if (!o) return;
      let c = 0, ok = true;
      x.品項 = o.it.map(([opt, main, q, name, spec, price]) => {
        const p = this._prod(opt, main); const u = p ? 算單件(p, 賣場, 0).成本 : null;
        if (!p) { ok = false; const k = opt || main || name; miss[k] = miss[k] || { 貨號: opt || main, name, n: 0 }; miss[k].n += q; }
        else c += u * q;
        return { 貨號: p ? p.貨號 : (opt || main), 品名: p ? p.品名 : name, spec, q, 成本: u, 售: (Number(price) || 0) * q };
      });
      if (!ok) { 缺++; return; }
      const t = Math.round(x.原價 * 稅率), g = x.入帳 - c - t;
      x.成本 = c; x.稅 = t; x.毛利 = g;
      n++; 入帳 += x.入帳; 成本 += c; 稅 += t; 營業額 += x.原價;
      x.品項.forEach(it => {                                      // 商品排行：訂單毛利依各品項售價占比分配
        const k = it.貨號, e = byItem[k] || (byItem[k] = { 貨號: k, 品名: it.品名, q: 0, 毛利: 0 });
        const 售合 = x.品項.reduce((a, y) => a + y.售, 0); e.q += it.q; e.毛利 += 售合 ? g * it.售 / 售合 : g / x.品項.length;
      });
    });
    const 無單 = r.rows.filter(x => !db[x.id]).map(x => x.日期).filter(Boolean).sort();
    return { n, 入帳, 成本, 稅, 營業額, 毛利: 入帳 - 成本 - 稅, 稅率, 缺, 無單: 無單.length, 無單從: 無單[0] || '', 無單至: 無單[無單.length - 1] || '',
      items: Object.values(byItem).sort((a, b) => b.毛利 - a.毛利), miss: Object.values(miss), low: r.rows.filter(x => x.毛利 != null && x.毛利 < x.原價 * 0.1).sort((a, b) => a.毛利 - b.毛利) };
  },

  /* ---------- 畫面 ---------- */
  render() {
    const 賣場 = DB.取賣場(), opts = Object.keys(賣場).filter(k => 賣場[k].類型 !== '簡易');
    return `<div class="page-head"><h1>🧾 蝦皮對帳</h1>
      <p>上傳蝦皮賣家中心下載的「進帳報表」Excel（檔名 Income.進帳.tw.….xlsx），系統逐筆核對成交手續費、金流費、免運方案固定費、預購服務費有沒有多扣。檔案只在這台裝置讀取，不會上傳。</p></div>
      <div class="card"><div class="toolbar" style="flex-wrap:wrap;gap:10px">
        <label class="btn btn-primary" style="cursor:pointer">📂 選擇進帳報表<input type="file" id="rc-file" accept=".xlsx" hidden></label>
        <label>賣場 <select id="rc-store">${opts.map(k => `<option value="${k}">${this._e(賣場[k].名稱)}</option>`).join('')}</select></label>
        <span class="muted" id="rc-state"></span></div>
        <div class="toolbar" style="flex-wrap:wrap;gap:10px;margin-top:10px;border-top:1px dashed var(--line);padding-top:10px">
        <label class="btn" style="cursor:pointer">📂 加入訂單報表（算毛利用）<input type="file" id="rc-ord" accept=".xlsx" multiple hidden></label>
        <span id="rc-pwbox" hidden><input id="rc-pw" type="password" placeholder="蝦皮給的檔案密碼" autocomplete="off" style="max-width:180px"> <button class="btn btn-primary btn-sm" id="rc-pwgo">解鎖</button></span>
        <span class="muted" id="rc-ostate">${(n => n ? `已記住 ${n} 筆訂單的商品明細` : '蝦皮「我的銷售 → 訂單 → 匯出」的訂單報表，有密碼也可以直接選')(Object.keys(this._orders()).length)}</span></div>
        <div class="muted" style="font-size:12.5px;margin-top:6px">進帳報表沒有商品資料，所以要搭配訂單報表才能算毛利。訂單報表只記住訂單編號、日期、貨號、數量、品名，不記客人資料；上傳過的會一直記著，下次不用重傳。密碼只用來解這一次，不會存起來。</div></div>
      <div id="rc-out">${this.result ? this.resultHTML(this.result) : ''}</div>`;
  },
  _e(s) { return App._esc(String(s == null ? '' : s)); },
  resultHTML(r) {
    const E = s => this._e(s), M = n => 'NT$' + Math.round(n).toLocaleString('en-US');
    const 賣場 = DB.取賣場()[r.storeKey] || {};
    const bad = r.rows.filter(x => x.問題.length), note = r.rows.filter(x => !x.問題.length && x.提醒.length);
    const P = this.profit(r), pct = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : '-';
    const profitHTML = !P.n && !P.缺 ? `<div class="hint" style="margin-top:16px">💡 想看毛利？上面「加入訂單報表」選一份涵蓋 ${E(r.rows.map(x => x.日期).sort()[0] || '')}～${E(r.至)} 成立訂單的蝦皮訂單報表。</div>` : `
      <div class="card" style="margin-top:16px"><h2>💹 真實毛利（${P.n} 筆）</h2>
        <div class="muted" style="margin:-6px 0 10px">毛利 ＝ 錢包實際入帳 − 商品成本（成本表的進貨價×匯率＋空運費）− 營業稅 ${(P.稅率 * 100).toFixed(0)}%。蝦皮手續費已經從入帳扣掉了。</div>
        <div class="kpis"><div class="kpi"><div class="label">商品金額</div><div class="value">${M(P.營業額)}</div><div class="sub">入帳 ${M(P.入帳)}</div></div>
          <div class="kpi"><div class="label">商品成本</div><div class="value">${M(P.成本)}</div><div class="sub">營業稅 ${M(P.稅)}</div></div>
          <div class="kpi"><div class="label">毛利</div><div class="value ${P.毛利 >= 0 ? 'good' : 'bad'}">${M(P.毛利)}</div><div class="sub">毛利率 ${pct(P.毛利, P.營業額)}</div></div>
          <div class="kpi"><div class="label">每筆平均毛利</div><div class="value">${M(P.n ? P.毛利 / P.n : 0)}</div><div class="sub">${P.n} 筆有算到</div></div></div>
        ${P.無單 || P.缺 ? `<div class="muted" style="margin-top:8px">${P.無單 ? `⏳ 另有 ${P.無單} 筆（成立日 ${E(P.無單從)}～${E(P.無單至)}）訂單報表裡沒有，沒算進去，加入那段期間的訂單報表就會補上。` : ''}${P.缺 ? ` ⚠️ ${P.缺} 筆有商品對不到成本表，沒算進去（見下方）。` : ''}</div>` : ''}
        ${P.miss.length ? `<div style="margin-top:10px"><b class="bad">成本表找不到的蝦皮貨號</b>：${P.miss.map(m => `${E(m.貨號 || '（無貨號）')} ${E(m.name.slice(0, 20))}×${m.n}`).join('、')}<div class="muted" style="font-size:12.5px">到商品成本表新增這個貨號，或把蝦皮賣場的商品選項貨號改成和成本表一致。</div></div>` : ''}
        ${P.low.length ? `<h3 style="margin-top:14px">⚠️ 毛利偏低（低於商品金額 10%）</h3><div class="table-wrap"><table><thead><tr><th>訂單</th><th>商品</th><th class="num">入帳</th><th class="num">成本＋稅</th><th class="num">毛利</th></tr></thead><tbody>
          ${P.low.map(x => `<tr><td>${E(x.id)}<br><span class="muted" style="font-size:12px">${E(x.日期)}</span></td><td style="font-size:13px">${x.品項.map(i => `${E(i.貨號)} ${E(String(i.品名).slice(0, 22))} ×${i.q}`).join('<br>')}</td><td class="num">${M(x.入帳)}</td><td class="num">${M(x.成本 + x.稅)}</td><td class="num ${x.毛利 < 0 ? 'bad' : ''}">${M(x.毛利)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${P.items.length ? `<details style="margin-top:14px"><summary style="cursor:pointer"><b>商品毛利排行（${P.items.length} 樣）</b></summary><div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>商品</th><th class="num">件數</th><th class="num">毛利</th><th class="num">每件</th></tr></thead><tbody>
          ${P.items.map(i => `<tr><td><b>${E(i.貨號)}</b> ${E(String(i.品名).slice(0, 30))}</td><td class="num">${i.q}</td><td class="num ${i.毛利 < 0 ? 'bad' : ''}">${M(i.毛利)}</td><td class="num">${M(i.q ? i.毛利 / i.q : 0)}</td></tr>`).join('')}</tbody></table>
          <div class="muted" style="font-size:12.5px">一張訂單有多樣商品時，訂單毛利依各商品售價占比分配。</div></div></details>` : ''}</div>`;
    const row = x => `<tr><td><b>${E(x.id)}</b><br><span class="muted" style="font-size:12px">成立 ${E(x.日期)}${x.檔期 ? '（促銷檔期）' : ''}・入帳 ${E(x.入帳日)}</span></td>
      <td class="num">${M(x.原價)}</td>
      <td style="font-size:13px">${x.問題.map(p => `<div class="bad">⚠️ ${E(p.名)}：實扣 ${p.實}，應扣 ${p.應}，<b>多扣 ${p.差}</b></div>`).join('')}${x.提醒.map(t => `<div class="muted">ℹ️ ${E(t)}</div>`).join('')}</td></tr>`;
    return `<div class="kpis" style="margin-top:16px">
        <div class="kpi"><div class="label">📅 ${E(r.從)} ～ ${E(r.至)}</div><div class="value">${r.訂單} 筆</div><div class="sub">${E(r.帳號)} → ${E(賣場.名稱 || r.storeKey)}</div></div>
        <div class="kpi"><div class="label">💰 商品金額／入帳</div><div class="value">${M(r.入帳)}</div><div class="sub">商品 ${M(r.營業額)}</div></div>
        <div class="kpi"><div class="label">🧾 蝦皮費用合計</div><div class="value">${M(r.費用)}</div><div class="sub">占商品金額 ${r.營業額 ? (r.費用 / r.營業額 * 100).toFixed(1) : 0}%・預購單 ${r.預購單}/${r.訂單}</div></div>
        <div class="kpi"><div class="label">${r.多扣 ? '⚠️ 疑似多扣' : '✅ 核對結果'}</div><div class="value ${r.多扣 ? 'bad' : 'good'}">${r.多扣 ? M(r.多扣) : '沒有多扣'}</div><div class="sub">${r.合格} 筆完全吻合・${r.問題單} 筆多扣・${r.提醒單} 筆留意</div></div></div>
      ${profitHTML}
      ${bad.length ? `<div class="card" style="margin-top:16px"><h2>⚠️ 疑似多扣（${bad.length} 筆）</h2>
        <div class="muted" style="margin:-6px 0 8px">可以拿訂單編號到蝦皮賣家中心「我的進帳」查明細，或向蝦皮客服反映。</div>
        <div class="table-wrap"><table><thead><tr><th>訂單</th><th class="num">商品金額</th><th>原因</th></tr></thead><tbody>${bad.map(row).join('')}</tbody></table></div></div>` : ''}
      ${note.length ? `<div class="card" style="margin-top:16px"><h2>ℹ️ 需要留意（${note.length} 筆，對妳沒有不利）</h2>
        <div class="table-wrap"><table><thead><tr><th>訂單</th><th class="num">商品金額</th><th>說明</th></tr></thead><tbody>${note.map(row).join('')}</tbody></table></div></div>` : ''}
      <div class="card" style="margin-top:16px"><details><summary style="cursor:pointer"><b>全部 ${r.訂單} 筆明細</b></summary>
        <div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>訂單</th><th class="num">商品金額</th><th class="num">成交手續費</th><th class="num">金流費</th><th class="num">其他服務費</th><th class="num">入帳</th><th></th></tr></thead><tbody>
        ${r.rows.map(x => `<tr><td>${E(x.id)}<br><span class="muted" style="font-size:12px">${E(x.日期)}${x.檔期 ? ' 檔期' : ''}</span></td><td class="num">${M(x.原價)}</td>
          <td class="num">${x.實.成交}<br><span class="muted" style="font-size:11.5px">應 ${x.應.成交}</span></td><td class="num">${x.實.金流}<br><span class="muted" style="font-size:11.5px">應 ${x.應.金流}</span></td>
          <td class="num">${x.實.其他}<br><span class="muted" style="font-size:11.5px">固定 ${x.固定}・預購 ${x.預購}</span></td><td class="num">${M(x.入帳)}</td>
          <td>${x.問題.length ? '<span class="bad">⚠️</span>' : x.提醒.length ? 'ℹ️' : '<span class="good">✓</span>'}</td></tr>`).join('')}
        </tbody></table></div></details></div>
      <p class="muted" style="margin-top:10px;font-size:12.5px">核對規則：成交手續費＝(商品原價−促銷折扣)×${this.R.新成交 * 100}%（${SPEC.新制生效日} 前成立 ${this.R.舊成交 * 100}%），促銷檔期另加 ${this.R.新活動 * 100}%（舊制 ${this.R.舊活動 * 100}%），檔期依「賣場設定」的活動日；金流費＝(商品金額＋買家付的運費)×報表上的費率；${Number(賣場.固定費) > 0 ? `免運方案固定費 ${賣場.舊制 && 賣場.舊制.固定費 ? `舊制 $${賣場.舊制.固定費}、` : ''}新制 $${賣場.固定費}；` : '這個賣場的免運方案是百分比收費，固定費不核對；'}預購服務費最多 3%。差 1 元以內視為四捨五入。</p>`;
  },
  after() {
    const st = document.getElementById('rc-state'), sel = document.getElementById('rc-store');
    if (this.result) sel.value = this.result.storeKey;
    const acc = JSON.parse(localStorage.getItem(this.ACCK) || '{}');
    const run = async file => {
      st.textContent = '讀取中…';
      try {
        const sheets = await this.readXlsx(file);
        const 帳號 = this._summary(sheets, '賣家帳號');
        if (帳號 && acc[帳號] && !this._picked) sel.value = acc[帳號];
        else if (帳號 && !this._picked && /claudia/i.test(帳號)) sel.value = 'CC';
        this._sheets = sheets;
        this.result = this.analyze(sheets, sel.value);
        if (帳號) { acc[帳號] = sel.value; localStorage.setItem(this.ACCK, JSON.stringify(acc)); }
        st.textContent = `✅ 已讀取 ${file.name}`;
        document.getElementById('rc-out').innerHTML = this.resultHTML(this.result);
      } catch (e) { st.textContent = '⚠️ ' + (e.message || e); }
    };
    document.getElementById('rc-file').addEventListener('change', e => { const f = e.target.files[0]; if (f) { this._picked = false; run(f); } });
    // 訂單報表：可一次選多份；有密碼的會停下來請妳輸入密碼
    const os = document.getElementById('rc-ostate'), pwbox = document.getElementById('rc-pwbox'), pw = document.getElementById('rc-pw');
    let queue = [];
    const runOrders = async () => {
      const done = [];
      while (queue.length) {
        const f = queue[0];
        os.textContent = `讀取 ${f.name}…`;
        try {
          const r = await this.readOrders(f, pw.value);
          done.push(`${f.name}：${r.n} 筆（${r.from}～${r.to}）`); queue.shift();
        } catch (e) {
          if (e.needPw) { pwbox.hidden = false; pw.value = ''; pw.focus(); os.textContent = `🔐 ${f.name} 有密碼，請輸入蝦皮給的檔案密碼`; return; }
          if (/密碼不正確/.test(e.message)) { pwbox.hidden = false; pw.value = ''; pw.focus(); os.textContent = `🔐 密碼不正確，請再輸入一次（${f.name}）`; return; }
          done.push(`⚠️ ${f.name}：${e.message || e}`); queue.shift();
        }
      }
      pwbox.hidden = true; pw.value = '';
      os.textContent = `✅ ${done.join('；')}・目前共記住 ${Object.keys(this._orders()).length} 筆訂單`;
      if (this.result) document.getElementById('rc-out').innerHTML = this.resultHTML(this.result);
    };
    document.getElementById('rc-ord').addEventListener('change', e => { queue = [...e.target.files]; e.target.value = ''; if (queue.length) runOrders(); });
    document.getElementById('rc-pwgo').addEventListener('click', () => { if (pw.value) runOrders(); });
    pw.addEventListener('keydown', e => { if (e.key === 'Enter' && pw.value) runOrders(); });
    sel.addEventListener('change', () => {
      if (!this._sheets) return;
      this._picked = true;
      this.result = this.analyze(this._sheets, sel.value);
      const 帳號 = this.result.帳號; if (帳號) { acc[帳號] = sel.value; localStorage.setItem(this.ACCK, JSON.stringify(acc)); }
      document.getElementById('rc-out').innerHTML = this.resultHTML(this.result);
    });
  },
};
