/* ============================================================
 * monthly-report.js — 📊 月報表：把「🧾 蝦皮對帳」上傳過的進帳報表＋訂單報表，依「訂單成立月份」整理
 *   營業額、蝦皮費用、商品成本、營業稅、毛利、毛利率、多扣，和上個月比較；當月商品毛利排行。
 *   資料來源：雲端 Recon 分頁（Recon.load / Recon._orders）。毛利用「現在」的成本表算（Recon._calc）。
 * ============================================================ */
const Report = {
  store: 'all', month: '',

  build(store) {
    Recon._pmap = null;
    const db = Recon._orders(), months = {};
    Object.keys(db).forEach(id => {
      const r = db[id];
      if (!r.d || (store !== 'all' && r.s && r.s !== store)) return;
      if (/不成立|取消/.test(r.st || '') && r.in == null) return;       // 不成立的訂單不算
      const m = r.d.slice(0, 7);
      const M = months[m] || (months[m] = { m, 訂單: 0, 已撥: 0, 未撥: 0, 未撥額: 0, 營業額: 0, 費用: 0, 入帳: 0, 多扣: 0, 算到: 0, 算到營業額: 0, 算到入帳: 0, 成本: 0, 稅: 0, 缺單: 0, 缺成本: 0, done: [], miss: [] });
      M.訂單++;
      if (r.in != null) {
        M.已撥++; M.營業額 += r.b || 0; M.費用 += (r.f || []).reduce((a, x) => a + (Number(x) || 0), 0); M.入帳 += r.in; M.多扣 += r.x || 0;
        if (!r.it) { M.缺單++; return; }
        const c = Recon._calc(r);
        if (c && c.ok) { M.算到++; M.算到營業額 += r.b || 0; M.算到入帳 += r.in; M.成本 += c.成本; M.稅 += c.稅; M.done.push({ c }); }
        else { M.缺成本++; if (c) M.miss.push(c); }
      } else {
        M.未撥++; M.未撥額 += (r.it || []).reduce((a, x) => a + (Number(x[5]) || 0) * (Number(x[2]) || 0), 0);
      }
    });
    Object.values(months).forEach(M => { M.毛利 = M.算到入帳 - M.成本 - M.稅; M.毛利率 = M.算到營業額 ? M.毛利 / M.算到營業額 : null; });
    return Object.values(months).sort((a, b) => b.m.localeCompare(a.m));
  },

  render() {
    const 賣場 = DB.取賣場(), opts = Object.keys(賣場).filter(k => 賣場[k].類型 !== '簡易');
    return `<div class="page-head"><h1>📊 月報表</h1>
      <p>依<b>訂單成立月份</b>整理蝦皮的營業額、費用和真實毛利。資料來自「🧾 蝦皮對帳」上傳過的進帳報表和訂單報表；毛利用目前的商品成本表計算。</p></div>
      <div class="card"><div class="toolbar" style="flex-wrap:wrap;gap:10px">
        <label>賣場 <select id="rp-store"><option value="all">全部蝦皮賣場</option>${opts.map(k => `<option value="${k}">${App._esc(賣場[k].名稱)}</option>`).join('')}</select></label>
        <label>月份 <select id="rp-month"></select></label>
        <span class="muted" id="rp-state">讀取雲端資料中…</span></div></div>
      <div id="rp-out"></div>`;
  },

  draw() {
    const E = s => App._esc(String(s == null ? '' : s)), M = n => 'NT$' + Math.round(n).toLocaleString('en-US');
    const P = x => x == null ? '-' : (x * 100).toFixed(1) + '%';
    const list = this.build(this.store), msel = document.getElementById('rp-month'), out = document.getElementById('rp-out');
    if (!list.length) {
      msel.innerHTML = '';
      out.innerHTML = `<div class="hint" style="margin-top:16px">還沒有資料。到「🧾 蝦皮對帳」上傳蝦皮的進帳報表和訂單報表，這裡就會出現每個月的報表。</div>`;
      return;
    }
    if (!list.some(x => x.m === this.month)) this.month = (list.find(x => x.已撥) || list[0]).m;
    msel.innerHTML = list.map(x => `<option value="${x.m}" ${x.m === this.month ? 'selected' : ''}>${x.m.replace('-', ' 年 ')} 月</option>`).join('');
    const i = list.findIndex(x => x.m === this.month), A = list[i], B = list[i + 1];
    const diff = (a, b, fmt, pct) => {
      if (b == null || a == null) return '';
      const d = a - b; if (!d) return '<span class="muted">和上月持平</span>';
      return `<span class="${d > 0 ? 'good' : 'bad'}">${d > 0 ? '▲' : '▼'} ${pct ? (Math.abs(d) * 100).toFixed(1) + ' 個百分點' : fmt(Math.abs(d))}</span> <span class="muted">vs 上月</span>`;
    };
    const items = Recon._rank(A.done), miss = Recon._missList(A.miss);
    const notes = [];
    if (A.未撥) notes.push(`⏳ 還有 <b>${A.未撥}</b> 筆（約 ${M(A.未撥額)}）蝦皮還沒撥款或還沒上傳進帳報表，下個月的進帳報表上傳後會補進來。`);
    if (A.缺單) notes.push(`📂 有 <b>${A.缺單}</b> 筆已撥款，但沒有上傳這幾筆的訂單報表，算不到毛利。請上傳 ${A.m} 的訂單報表。`);
    if (A.缺成本) notes.push(`⚠️ 有 <b>${A.缺成本}</b> 筆商品對不到成本表，沒算進毛利（見下方）。`);
    out.innerHTML = `
      <div class="kpis" style="margin-top:16px">
        <div class="kpi"><div class="label">📦 訂單</div><div class="value">${A.訂單} 筆</div><div class="sub">已撥款 ${A.已撥}・待撥款 ${A.未撥}</div></div>
        <div class="kpi"><div class="label">💰 營業額（已撥款）</div><div class="value">${M(A.營業額)}</div><div class="sub">${A.未撥 ? `<span class="muted">還有 ${A.未撥} 筆待撥款，先不和上月比</span>` : diff(A.營業額, B && B.營業額, M)}</div></div>
        <div class="kpi"><div class="label">🧾 蝦皮費用</div><div class="value">${M(A.費用)}</div><div class="sub">占營業額 ${P(A.營業額 ? A.費用 / A.營業額 : null)}${A.多扣 ? `・<span class="bad">疑似多扣 ${M(A.多扣)}</span>` : '・沒有多扣'}</div></div>
        <div class="kpi"><div class="label">💹 毛利（${A.算到} 筆）</div>${A.算到 ? `<div class="value ${A.毛利 >= 0 ? "good" : "bad"}">${M(A.毛利)}</div><div class="sub">毛利率 ${P(A.毛利率)} ${B && B.算到 ? diff(A.毛利率, B.毛利率, null, true) : ""}</div>` : `<div class="value bad" style="font-size:20px">還算不出來</div><div class="sub">${A.已撥 ? (A.缺單 ? `缺 ${A.m} 的<b>訂單報表</b>` : "商品對不到成本表") : `缺 ${A.m} 撥款的<b>進帳報表</b>`}</div>`}</div>
      </div>
      ${notes.length ? `<div class="hint" style="margin-top:16px">${notes.join('<br>')}</div>` : ''}
      <div class="card" style="margin-top:16px"><h2>每月比較</h2>
        <div class="table-wrap"><table><thead><tr><th>月份</th><th class="num">訂單</th><th class="num">營業額</th><th class="num">蝦皮費用</th><th class="num">商品成本＋稅</th><th class="num">毛利</th><th class="num">毛利率</th><th>資料</th></tr></thead><tbody>
        ${list.map(x => `<tr ${x.m === A.m ? 'style="background:var(--shopee-light)"' : ''}><td><a href="#" data-rpm="${x.m}">${x.m}</a></td><td class="num">${x.訂單}</td><td class="num">${M(x.營業額)}</td>
          <td class="num">${M(x.費用)}<br><span class="muted" style="font-size:12px">${P(x.營業額 ? x.費用 / x.營業額 : null)}</span></td><td class="num">${x.算到 ? M(x.成本 + x.稅) : "-"}</td>
          <td class="num ${x.毛利 < 0 ? 'bad' : ''}">${x.算到 ? M(x.毛利) : (x.已撥 ? (x.缺單 ? '缺訂單報表' : '缺成本') : '缺進帳報表')}</td><td class="num">${P(x.毛利率)}</td>
          <td style="font-size:12.5px">${x.算到 === x.訂單 ? '<span class="good">✓ 完整</span>' : `<span class="muted">毛利算到 ${x.算到}/${x.訂單}${x.未撥 ? `・待撥 ${x.未撥}` : ''}${x.缺單 ? `・缺訂單報表 ${x.缺單}` : ''}${x.缺成本 ? `・缺成本 ${x.缺成本}` : ''}</span>`}${x.多扣 ? `<br><span class="bad">多扣 ${M(x.多扣)}</span>` : ''}</td></tr>`).join('')}
        </tbody></table></div>
        <div class="muted" style="font-size:12.5px">毛利 ＝ 錢包實際入帳 − 商品成本 − 營業稅，只算「已撥款又有訂單報表、商品都對得到成本」的訂單；毛利率 ＝ 毛利 ÷ 這些訂單的商品金額。</div></div>
      ${items.length ? `<div class="card" style="margin-top:16px"><h2>${A.m} 商品毛利排行</h2>
        <div class="table-wrap"><table><thead><tr><th>#</th><th>商品</th><th class="num">件數</th><th class="num">毛利</th><th class="num">每件毛利</th></tr></thead><tbody>
        ${items.map((it, k) => `<tr><td>${k + 1}</td><td><b>${E(it.貨號)}</b> ${E(String(it.品名).slice(0, 34))}</td><td class="num">${it.q}</td><td class="num ${it.毛利 < 0 ? 'bad' : ''}">${M(it.毛利)}</td><td class="num">${M(it.q ? it.毛利 / it.q : 0)}</td></tr>`).join('')}
        </tbody></table></div><div class="muted" style="font-size:12.5px">一張訂單有多樣商品時，訂單毛利依各商品售價占比分配。</div></div>` : ''}
      ${miss.length ? `<div class="card" style="margin-top:16px"><h2 class="bad">成本表找不到的蝦皮貨號</h2>
        <div>${miss.map(m => `<b>${E(m.貨號 || '（無貨號）')}</b> ${E(String(m.name).slice(0, 26))} ×${m.n}`).join('<br>')}</div>
        <div class="muted" style="font-size:12.5px;margin-top:6px">到「商品成本表」新增這個貨號（或把蝦皮賣場的商品選項貨號改成和成本表一致），這裡就會自動算進去。</div></div>` : ''}`;
    out.querySelectorAll('[data-rpm]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); this.month = a.dataset.rpm; this.draw(); }));
  },

  after() {
    const st = document.getElementById('rp-state'), ss = document.getElementById('rp-store');
    ss.value = this.store;
    ss.addEventListener('change', () => { this.store = ss.value; this.draw(); });
    document.getElementById('rp-month').addEventListener('change', e => { this.month = e.target.value; this.draw(); });
    this.draw();
    Recon.load().then(ok => {
      if (!document.getElementById('rp-state')) return;     // 已離開這頁
      st.textContent = ok ? '☁️ 已讀取雲端最新資料' : (Recon.cloudMsg || '💾 雲端關閉，顯示這台記住的資料');
      this.draw();
    });
  },
};
