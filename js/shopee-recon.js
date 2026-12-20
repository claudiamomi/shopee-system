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

  /* ---------- 畫面 ---------- */
  render() {
    const 賣場 = DB.取賣場(), opts = Object.keys(賣場).filter(k => 賣場[k].類型 !== '簡易');
    return `<div class="page-head"><h1>🧾 蝦皮對帳</h1>
      <p>上傳蝦皮賣家中心下載的「進帳報表」Excel（檔名 Income.進帳.tw.….xlsx），系統逐筆核對成交手續費、金流費、免運方案固定費、預購服務費有沒有多扣。檔案只在這台裝置讀取，不會上傳。</p></div>
      <div class="card"><div class="toolbar" style="flex-wrap:wrap;gap:10px">
        <label class="btn btn-primary" style="cursor:pointer">📂 選擇進帳報表<input type="file" id="rc-file" accept=".xlsx" hidden></label>
        <label>賣場 <select id="rc-store">${opts.map(k => `<option value="${k}">${this._e(賣場[k].名稱)}</option>`).join('')}</select></label>
        <span class="muted" id="rc-state"></span></div></div>
      <div id="rc-out">${this.result ? this.resultHTML(this.result) : ''}</div>`;
  },
  _e(s) { return App._esc(String(s == null ? '' : s)); },
  resultHTML(r) {
    const E = s => this._e(s), M = n => 'NT$' + Math.round(n).toLocaleString('en-US');
    const 賣場 = DB.取賣場()[r.storeKey] || {};
    const bad = r.rows.filter(x => x.問題.length), note = r.rows.filter(x => !x.問題.length && x.提醒.length);
    const row = x => `<tr><td><b>${E(x.id)}</b><br><span class="muted" style="font-size:12px">成立 ${E(x.日期)}${x.檔期 ? '（促銷檔期）' : ''}・入帳 ${E(x.入帳日)}</span></td>
      <td class="num">${M(x.原價)}</td>
      <td style="font-size:13px">${x.問題.map(p => `<div class="bad">⚠️ ${E(p.名)}：實扣 ${p.實}，應扣 ${p.應}，<b>多扣 ${p.差}</b></div>`).join('')}${x.提醒.map(t => `<div class="muted">ℹ️ ${E(t)}</div>`).join('')}</td></tr>`;
    return `<div class="kpis" style="margin-top:16px">
        <div class="kpi"><div class="label">📅 ${E(r.從)} ～ ${E(r.至)}</div><div class="value">${r.訂單} 筆</div><div class="sub">${E(r.帳號)} → ${E(賣場.名稱 || r.storeKey)}</div></div>
        <div class="kpi"><div class="label">💰 商品金額／入帳</div><div class="value">${M(r.入帳)}</div><div class="sub">商品 ${M(r.營業額)}</div></div>
        <div class="kpi"><div class="label">🧾 蝦皮費用合計</div><div class="value">${M(r.費用)}</div><div class="sub">占商品金額 ${r.營業額 ? (r.費用 / r.營業額 * 100).toFixed(1) : 0}%・預購單 ${r.預購單}/${r.訂單}</div></div>
        <div class="kpi"><div class="label">${r.多扣 ? '⚠️ 疑似多扣' : '✅ 核對結果'}</div><div class="value ${r.多扣 ? 'bad' : 'good'}">${r.多扣 ? M(r.多扣) : '沒有多扣'}</div><div class="sub">${r.合格} 筆完全吻合・${r.問題單} 筆多扣・${r.提醒單} 筆留意</div></div></div>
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
    sel.addEventListener('change', () => {
      if (!this._sheets) return;
      this._picked = true;
      this.result = this.analyze(this._sheets, sel.value);
      const 帳號 = this.result.帳號; if (帳號) { acc[帳號] = sel.value; localStorage.setItem(this.ACCK, JSON.stringify(acc)); }
      document.getElementById('rc-out').innerHTML = this.resultHTML(this.result);
    });
  },
};
