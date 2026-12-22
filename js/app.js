/* ============================================================
 * app.js — 介面與路由（毛利試算機 / 採購批次 / 客服訂單 / 商品成本表 / 賣場設定）
 * ============================================================ */

const App = {
  view: 'purchases',
  cart: [], // 訂單試算的品項

  async start() {
    // 一鍵連線：網址帶 ?cloud=<Apps Script 網址> 就自動存起來並從網址列移除（新裝置只要開一次連結）
    try {
      const q = new URLSearchParams(location.search), u = q.get('cloud');
      if (u && /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec/.test(u)) {
        Cloud.url = u; q.delete('cloud');
      }
      // 一鍵連線連結也會帶金鑰：ck＝雲端金鑰、wk＝網站訂單匯入密碼。存進這台後從網址列移除。
      const ck = q.get('ck'), wk = q.get('wk');
      if (ck) { Cloud.key = ck; q.delete('ck'); }
      if (wk) { localStorage.setItem('shopee_web_key', wk.trim()); q.delete('wk'); }
      if (u || ck || wk) {
        const qs = q.toString();
        history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
      }
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); // 要求瀏覽器別自動清掉設定
    } catch (e) { /* 忽略 */ }
    DB.init();
    Net.start();
    this.bindNav();
    this._cardLabels();
    const el = document.getElementById('content');
    if (Cloud.enabled()) {
      el.innerHTML = '<div class="empty">☁️ 雲端同步中…<br><span class="muted">（喚醒雲端可能需幾秒，請稍候）</span></div>';
      const sync = Cloud.syncIn();
      await Promise.race([sync, Net.waitFail()]);
      if (Cloud.status === 'syncing') sync.then(() => {     // 連不上 → 先顯示上次的資料（唯讀），背景繼續試，連上再重畫目前頁面
        this.updateCloudBadge();
        const ae = document.activeElement;
        if (Cloud.synced && !(ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) this.go(this.view);
      });
    }
    this.go('purchases');   // 開啟系統的預設頁
    this.updateCloudBadge();
    // 開機沒連上雲端 → 背景自動重試（每 15 秒），連上後自動重畫，不用再手動按「儲存並連線」
    if (Cloud.enabled() && !Cloud.synced) {
      const retry = setInterval(async () => {
        if (!Cloud.enabled()) return clearInterval(retry);
        if (Cloud.synced) return clearInterval(retry);
        if (Cloud.status === 'syncing') return;
        await Cloud.syncIn(1); this.updateCloudBadge();
        if (Cloud.synced) {
          clearInterval(retry);
          const ae = document.activeElement;
          if (!(ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) this.go(this.view);
        }
      }, 15000);
    }
    // 分頁放著很久再切回來 → 自動重抓雲端，避免拿舊資料改東西（有未上傳的改動就不抓，免得蓋掉）
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState !== 'visible' || !Cloud.enabled()) return;
      if (Date.now() - (Cloud._lastSync || 0) < 3 * 60 * 1000) return;
      if (Cloud._pending && Object.keys(Cloud._pending).length) return;
      if (Cloud.status === 'syncing') return;
      await Cloud.syncIn(); this.updateCloudBadge();
      // 只在「採購批次列表」畫面時重畫（明細頁、試算機、表單不動，免得打斷操作；資料已更新，下次切頁就是新的）
      const ae = document.activeElement;
      const typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
      if (!typing && this.view === 'purchases' && document.getElementById('b-add')) this.go('purchases');
    });
  },

  // 尚未與雲端同步時，頁首顯示的醒目警告（附重試鈕）。同步成功後不出現。
  syncBannerHTML() {
    if (Cloud.needKey) return `<div class="sync-warn" id="sync-warn">
      🔐 <b>這台裝置還沒有雲端金鑰</b>，讀不到也存不了雲端資料。請用已連線的裝置到「💾 資料備份」按「📋 複製一鍵連線連結」，在這台開一次；或在下面貼上金鑰。
      <input id="sync-key" placeholder="貼上雲端金鑰" autocomplete="off" style="max-width:260px">
      <button class="btn btn-primary btn-sm" id="sync-retry">儲存並連線</button>
    </div>`;
    return `<div class="sync-warn" id="sync-warn">
      ⚠️ <b>尚未與雲端同步</b> — 這台可能連不上雲端。<b>請先不要修改資料</b>，以免把雲端的正確資料蓋掉。
      <button class="btn btn-primary btn-sm" id="sync-retry">🔄 重試連線</button>
    </div>`;
  },
  maybeShowSyncBanner(view) {
    if (!(Cloud.enabled() && !Cloud.synced)) return;
    if (Net.locked()) return;                       // 離線時改由最上方的離線提示說明
    const el = document.getElementById('content');
    if (!el || document.getElementById('sync-warn')) return;
    el.insertAdjacentHTML('afterbegin', this.syncBannerHTML());
    const rb = document.getElementById('sync-retry');
    if (rb) rb.addEventListener('click', async () => {
      const ki = document.getElementById('sync-key');
      if (ki && ki.value.trim()) Cloud.key = ki.value.trim();
      rb.textContent = '連線中…'; rb.disabled = true;
      await Cloud.syncIn(); this.updateCloudBadge();
      this.go(view); // 重新渲染：成功則橫幅消失
    });
  },

  // 存採購/商品等資料時，如果偵測到「這次改動還沒上雲端」→ 跳出醒目提示（不阻擋操作，附重試鈕）。
  // 只在有設定雲端、且尚未同步成功時才會被叫到（見 data.js scheduleOut）。
  toastUnsynced() {
    if (document.getElementById('unsync-toast')) return;   // 已經有就不重複跳
    const d = document.createElement('div');
    d.id = 'unsync-toast';
    d.className = 'unsync-toast';
    d.innerHTML = `<div class="ut-title">⚠️ 這次改動尚未上傳雲端</div>
      <div class="ut-body">可能連不上雲端，改動目前<b>只存在這台裝置</b>。<br>
      先別關掉或重新整理頁面（重整會用雲端舊資料蓋掉這次改動）。請按「重試上傳」把這次改動存到雲端。</div>
      <div class="ut-btns">
        <button class="btn btn-primary btn-sm" id="ut-retry">🔄 重試上傳</button>
        <button class="btn btn-sm" id="ut-close">先知道了</button>
      </div>`;
    document.body.appendChild(d);
    const close = () => { const el = document.getElementById('unsync-toast'); if (el) el.remove(); };
    document.getElementById('ut-close').addEventListener('click', close);
    document.getElementById('ut-retry').addEventListener('click', async () => {
      const btn = document.getElementById('ut-retry');
      btn.textContent = '上傳中…'; btn.disabled = true;
      const ok = await Cloud.retryPush();            // push 本機這次改動（不是 pull，不會蓋掉改動）
      this.updateCloudBadge();
      if (ok) {
        close();
        this.go(this.view);                          // 重新渲染：頂部未同步橫幅也一起消失
      } else {
        btn.textContent = '🔄 重試上傳'; btn.disabled = false;
        alert('還是連不上雲端。改動仍安全保存在這台裝置，請檢查網路後再按一次「重試上傳」。\n（在連上之前請不要重新整理頁面。）');
      }
    });
  },

  // 把 ISO 時間字串轉成好讀的本地時間（給備份清單用）
  fmtTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return iso;
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  },

  updateCloudBadge() {
    Net.paint();
    const el = document.getElementById('cloud-badge');
    if (!el) return;
    const map = { off:'💾 本機', ok:'☁️ 已同步', syncing:'⏳ 同步中', error:'⚠️ 雲端失敗' };
    el.textContent = Net.locked() ? '📴 離線' : Cloud.needKey && Cloud.status === 'error' ? '🔐 缺雲端金鑰' : (map[Cloud.status] || '💾 本機');
    if (Cloud.status === 'ok') {                    // 一旦同步成功，把「未同步提示」收掉
      const t = document.getElementById('unsync-toast'); if (t) t.remove();
    }
  },

  // 手機上清單改成卡片（樣式見 style.css 的 .m-cards）：表頭收起來，所以把欄名寫到每格的 data-l，由樣式顯示在數字上方
  _cardLabels() {
    const content = document.getElementById('content');
    new MutationObserver(() => content.querySelectorAll('table.m-cards').forEach(t => {
      const ths = [...t.tHead.rows[0].cells].map(th => (th.querySelector('.p-col-title') || th).textContent.trim());
      t.querySelectorAll('tbody td.num:not([data-l])').forEach(td => { td.dataset.l = ths[td.cellIndex] || ''; });
    })).observe(content, { childList: true, subtree: true });
  },

  bindNav() {
    document.querySelectorAll('[data-view]').forEach(el => {
      el.addEventListener('click', e => { e.preventDefault(); this.go(el.dataset.view); this.closeNav(); });
    });
    document.getElementById('hamburger').addEventListener('click', () => this.toggleNav());
    document.getElementById('backdrop').addEventListener('click', () => this.closeNav());
  },
  toggleNav() { document.getElementById('app').classList.toggle('nav-open'); },
  closeNav() { document.getElementById('app').classList.remove('nav-open'); },

  go(view) {
    this.view = view;
    document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('active', a.dataset.view === view));
    const el = document.getElementById('content');
    if (view === 'calc') el.innerHTML = this.renderCalc(), this.afterCalc();
    else if (view === 'purchases') el.innerHTML = this.renderPurchases(), this.afterPurchases();
    else if (view === 'orders') el.innerHTML = this.renderOrders(), this.afterOrders();
    else if (view === 'products') el.innerHTML = this.renderProducts(), this.afterProducts();
    else if (view === 'stores') el.innerHTML = this.renderStores(), this.afterStores();
    else if (view === 'recon') el.innerHTML = Recon.render(), Recon.after();   // 🧾 蝦皮對帳（js/shopee-recon.js）
    else if (view === 'report') el.innerHTML = Report.render(), Report.after();  // 📊 月報表（js/monthly-report.js）
    else if (view === 'data') el.innerHTML = this.renderData(), this.afterData();
    this.maybeShowSyncBanner(view); // 未同步時頁首顯示紅色警告
    window.scrollTo(0, 0);
  },

  /* ================= 毛利試算機 ================= */
  renderCalc() {
    const 賣場 = DB.取賣場();
    const opts = Object.keys(賣場).map(k => `<option value="${k}">${賣場[k].名稱}</option>`).join('');
    return `
    <div class="page-head"><h1>毛利試算機</h1>
      <p>選商品、賣場、售價，系統依規格自動算手續費與毛利。可加多筆湊成一張訂單（CC 每筆訂單會扣一次固定費：12/11 起 $65，之前 $60）。</p></div>

    <div class="card">
      <h2>🛍️ 客製代購試算（客人指定、主檔沒有的商品）</h2>
      <p class="muted" style="margin-top:0">輸入代購金額、重量、想賺的利潤，系統反推要報給客人的售價，並列出所有手續費總額。匯率 ${SPEC.匯率}、空運費每磅 NT$${SPEC.空運費_每磅}（可在「賣場設定」改）。</p>
      <div class="grid grid-4">
        <div class="field"><label>賣場</label><select id="k-store">${opts}</select></div>
        <div class="field"><label>代購金額（每件）</label>
          <div style="display:flex;gap:6px"><input id="k-amt" type="number" min="0" step="0.01" placeholder="例：25.99">
          <select id="k-cur" style="width:90px"><option value="USD">USD</option><option value="NTD">NT$</option></select></div></div>
        <div class="field"><label>重量（磅 lb，每件）</label><input id="k-wt" type="number" min="0" step="0.01" placeholder="例：0.5"></div>
        <div class="field"><label>想賺的利潤（NT$，每件）</label><input id="k-profit" type="number" step="1" placeholder="例：150"></div>
      </div>
      <div class="grid grid-4">
        <div class="field"><label>數量</label><input id="k-qty" type="number" min="1" value="1"></div>
        <div class="field"><label>訂單成立日（選填，判斷活動日加收）</label><input id="k-date" type="date"></div>
        <div class="field" style="align-self:end"><label class="chk"><input id="k-pre" type="checkbox" checked> 預購（加收超長備貨 3%）</label></div>
        <div class="field" style="align-self:end"><label class="chk"><input id="k-fix" type="checkbox" checked> 計入每單固定費（CC $65）</label></div>
        <div class="field" style="align-self:end"><label class="chk"><input id="k-promo" type="checkbox"> <span id="k-promo-lbl"></span></label></div>
      </div>
      <div id="k-result" style="margin-top:12px"></div>
    </div>

    <div class="card">
      <h2>➕ 加入試算品項</h2>
      <div class="grid grid-4">
        <div class="field"><label>賣場</label><select id="c-store">${opts}</select></div>
        <div class="field"><label>商品</label><select id="c-prod"></select></div>
        <div class="field"><label>售價（每件）</label><input id="c-price" type="number" min="0" placeholder="例：480"></div>
        <div class="field"><label>數量</label><input id="c-qty" type="number" min="1" value="1"></div>
      </div>
      <div class="grid grid-4">
        <div class="field"><label>訂單成立日（判斷活動日加收）</label><input id="c-date" type="date"></div>
        <div class="field" style="align-self:end"><label class="chk"><input id="c-promo" type="checkbox"> <span id="c-promo-lbl"></span></label></div>
        <div class="field" style="align-self:end"><label>&nbsp;</label>
          <div id="c-preview" class="muted">選好商品後這裡即時預覽單件毛利…</div></div>
        <div class="field" style="align-self:end"><label>&nbsp;</label>
          <button class="btn btn-primary" id="c-add">加入訂單</button></div>
      </div>
    </div>

    <div class="card">
      <h2>🧾 本次訂單</h2>
      <div class="table-wrap"><table>
        <thead><tr>
          <th>商品</th><th>屬性</th><th class="num">售價</th><th class="num">數量</th>
          <th class="num">成本</th><th class="num">費率</th><th class="num">手續費</th><th class="num">毛利</th><th></th>
        </tr></thead>
        <tbody id="cart-body"></tbody>
      </table></div>
      <div id="order-summary"></div>
    </div>`;
  },

  // 活動日勾選框：選日期時自動依活動日清單勾選（可手動改）；標籤顯示該日期適用的加收 %（12/11 起 +4%，之前 +2%）
  _promoBox(pfx) {
    const $ = id => document.getElementById(id);
    const sync = auto => {
      const store = DB.取賣場()[$(pfx + '-store').value] || {}, date = $(pfx + '-date').value;
      const box = $(pfx + '-promo'), 簡易 = store.類型 === '簡易';
      if (auto) box.checked = !簡易 && 是活動日(date, DB.取活動日());
      box.disabled = 簡易; if (簡易) box.checked = false;
      $(pfx + '-promo-lbl').textContent = 簡易 ? '活動日加收（此賣場不適用）'
        : `活動日加收 +${百分(取制(store, date).活動加成)}${date && 是活動日(date, DB.取活動日()) ? '（這天是活動日）' : ''}`;
    };
    $(pfx + '-date').addEventListener('change', () => sync(true));
    $(pfx + '-date').addEventListener('input', () => sync(true));
    $(pfx + '-store').addEventListener('change', () => sync(false));
    sync(true);
  },

  afterCalc() {
    this._promoBox('k'); this._promoBox('c');
    const kcalc = () => {
      const $ = id => document.getElementById(id);
      const out = $('k-result');
      const 賣場 = DB.取賣場()[$('k-store').value];
      const amt = +$('k-amt').value;
      if (!amt || $('k-profit').value === '') { out.innerHTML = '<span class="muted">輸入代購金額與想賺的利潤後，這裡即時顯示建議售價與手續費…</span>'; return; }
      const 活 = $('k-promo').checked;
      const r = 算客製({ 賣場參數: 賣場, 金額: amt, 幣別: $('k-cur').value, 重量lb: +$('k-wt').value,
        利潤: +$('k-profit').value, 數量: +$('k-qty').value, 預購: $('k-pre').checked, 是否活動日: 活, 日期: $('k-date').value, 含固定費: $('k-fix').checked });
      if (r.錯誤) { out.innerHTML = `<span class="bad">${r.錯誤}</span>`; return; }
      const cls = r.總毛利 >= 0 ? 'good' : 'bad';
      const n = r.數量;
      out.innerHTML = `
        <div class="kpis">
          <div class="kpi"><div class="label">建議售價（每件）</div><div class="value">${錢(r.售價)}</div>
            <div class="sub">${n > 1 ? `×${n} ＝ ${錢(r.總售價)}｜` : ''}${賣場.名稱}${活 ? `｜活動日 +${百分(取制(賣場, $('k-date').value).活動加成)}` : ''}</div></div>
          <div class="kpi"><div class="label">手續費總額</div><div class="value">${錢(r.總手續費)}</div>
            <div class="sub">費率 ${百分(r.費率)}${r.固定費 ? ` ＋ 固定費 ${錢(r.固定費)}` : ''}</div></div>
          <div class="kpi"><div class="label">成本（每件）</div><div class="value">${錢(r.成本)}</div>
            <div class="sub">商品 ${錢(r.品價)} ＋ 空運 ${錢(r.空運費)}</div></div>
          <div class="kpi"><div class="label">實際毛利${n > 1 ? '（合計）' : ''}</div><div class="value ${cls}">${錢(r.總毛利)}</div>
            <div class="sub">${n > 1 ? `每件 ${錢2(r.每件毛利)}｜` : ''}售價進位到整數元</div></div>
        </div>
        <div class="table-wrap" style="margin-top:12px"><table>
          <thead><tr><th>手續費項目</th><th class="num">費率</th><th class="num">金額</th></tr></thead>
          <tbody>${r.項目.map(x => `<tr><td>${x.名稱}</td><td class="num">${百分(x.率)}</td><td class="num">${錢2(x.金額)}</td></tr>`).join('')}
            ${r.固定費 ? `<tr><td>每單固定費</td><td class="num">—</td><td class="num">${錢2(r.固定費)}</td></tr>` : ''}
            <tr><td><b>手續費合計</b></td><td class="num"><b>${百分(r.費率)}</b></td><td class="num"><b>${錢2(r.總手續費)}</b></td></tr></tbody>
        </table></div>`;
    };
    ['k-store','k-amt','k-cur','k-wt','k-profit','k-qty','k-date','k-pre','k-fix','k-promo'].forEach(id => {
      const el = document.getElementById(id);
      el.addEventListener('input', kcalc); el.addEventListener('change', kcalc);
    });
    kcalc();

    const fillProds = () => {
      const list = DB.取商品();
      document.getElementById('c-prod').innerHTML =
        list.map((p,i) => `<option value="${i}">${p.貨號}｜${p.品牌?p.品牌+' ':''}${p.品名}</option>`).join('');
    };
    fillProds();
    const preview = () => {
      const store = DB.取賣場()[document.getElementById('c-store').value];
      const p = DB.取商品()[+document.getElementById('c-prod').value];
      const price = +document.getElementById('c-price').value;
      const date = document.getElementById('c-date').value;
      if (!p || !price) { document.getElementById('c-preview').innerHTML = '選好商品與售價後即時預覽…'; return; }
      const 活 = document.getElementById('c-promo').checked;
      const r = 算單件(p, store, price, { 是否活動日: 活, 日期: date });
      const cls = r.毛利 >= 0 ? 'good' : 'bad';
      document.getElementById('c-preview').innerHTML =
        `單件毛利 <b class="${cls}">${錢(r.毛利)}</b>（費率 ${百分(r.費率)}${活 ? `，含活動日 +${百分(取制(store, date).活動加成)}` : ''}）`;
    };
    ['c-store','c-prod','c-price','c-date','c-promo'].forEach(id => {
      document.getElementById(id).addEventListener('input', preview);
      document.getElementById(id).addEventListener('change', preview);
    });
    document.getElementById('c-add').addEventListener('click', () => {
      const p = DB.取商品()[+document.getElementById('c-prod').value];
      const price = +document.getElementById('c-price').value;
      const qty = +document.getElementById('c-qty').value || 1;
      if (!p) return alert('請先在「商品成本表」建立商品');
      if (!price) return alert('請輸入售價');
      this.cart.push({ 商品: p, 售價: price, 數量: qty,
        store: document.getElementById('c-store').value,
        date: document.getElementById('c-date').value,
        活動: document.getElementById('c-promo').checked });
      document.getElementById('c-price').value = '';
      document.getElementById('c-qty').value = '1';
      this.renderCart();
    });
    this.renderCart();
  },

  renderCart() {
    const body = document.getElementById('cart-body');
    const sum = document.getElementById('order-summary');
    if (!this.cart.length) {
      body.innerHTML = `<tr><td colspan="9" class="empty">還沒有品項，從上方加入。</td></tr>`;
      sum.innerHTML = ''; return;
    }
    // 以第一筆的賣場/日期作為整張訂單（同一訂單同賣場同日）
    const storeKey = this.cart[0].store, date = this.cart[0].date;
    const store = DB.取賣場()[storeKey];
    const 活 = this.cart[0].活動 !== undefined ? !!this.cart[0].活動 : 是活動日(date, DB.取活動日());
    const 明細 = this.cart.map(c => ({ 商品: c.商品, 售價: c.售價, 數量: c.數量 }));
    const o = 算訂單(明細, store, { 是否活動日: 活, 日期: date });

    body.innerHTML = o.列.map((r,i) => {
      const c = this.cart[i];
      const cls = r.件毛利 >= 0 ? 'good' : 'bad';
      const pill = c.商品.屬性 === '預購' ? '<span class="pill pre">預購</span>' : '<span class="pill stock">現貨</span>';
      return `<tr>
        <td>${c.商品.貨號}｜${c.商品.品名}</td>
        <td>${pill}</td>
        <td class="num">${錢(c.售價)}</td>
        <td class="num">×${r.數量}</td>
        <td class="num">${錢(r.件成本)}</td>
        <td class="num">${百分(r.費率)}</td>
        <td class="num">${錢(r.件手續費)}</td>
        <td class="num ${cls}"><b>${錢(r.件毛利)}</b></td>
        <td><button class="btn btn-sm btn-danger" data-del="${i}">刪</button></td>
      </tr>`;
    }).join('');
    body.querySelectorAll('[data-del]').forEach(b =>
      b.addEventListener('click', () => { this.cart.splice(+b.dataset.del,1); this.renderCart(); }));

    const mcls = o.訂單毛利 >= 0 ? 'good' : 'bad';
    sum.innerHTML = `
      <div class="kpis" style="margin-top:16px">
        <div class="kpi"><div class="label">訂單總售價</div><div class="value">${錢(o.總售價)}</div>
          <div class="sub">${store.名稱}${活 ? `｜活動日 +${百分(取制(store, date).活動加成)}` : ''}</div></div>
        <div class="kpi"><div class="label">總成本</div><div class="value">${錢(o.總成本)}</div></div>
        <div class="kpi"><div class="label">總手續費</div><div class="value">${錢(o.總手續費)}</div>
          <div class="sub">固定費 ${錢(o.固定費)}（每單一次）</div></div>
        <div class="kpi"><div class="label">訂單淨毛利</div><div class="value ${mcls}">${錢(o.訂單毛利)}</div>
          <div class="sub">小計 ${錢(o.小計毛利)} − 固定費 ${錢(o.固定費)}</div></div>
      </div>`;
  },

  /* ================= 採購批次（好運XXXX）================= */
  // 算一批的總金額（USD）、總進貨成本（NTD，含空運），以及 CC/愛屋 兩賣場的總毛利。
  // 毛利＝用「這批實付單價」當成本、主檔售價當賣價、平日（非活動日）估算；未定價（售價0）不計入。
  _recv(it) { return it.到貨數量 == null ? (Number(it.數量) || 0) : Number(it.到貨數量); },  // 實收數量（未填=視為全到）

  batchTotals(batch) {
    const prods = DB.取商品();
    const 賣場 = DB.取賣場();
    const find = h => prods.find(p => p.貨號 === h);
    let usd = 0, ntd = 0, 件數 = 0, 毛利CC = 0, 毛利愛屋 = 0, 未定價 = 0, 訂購件數 = 0;
    batch.品項.forEach(it => {
      const p = find(it.貨號) || {};
      const 單價 = Number(it.單價USD) || Number(p.進貨USD) || 0;
      const qty = this._recv(it);                 // ⭐ 成本/毛利/件數 一律用「實收數量」
      訂購件數 += (Number(it.數量) || 0);
      if (qty <= 0) return;                        // 未到貨（實收 0）不計入成本/毛利/件數
      usd += 單價 * qty;
      ntd += (單價 * SPEC.匯率 + (Number(p.重量lb)||0) * SPEC.空運費_每磅) * qty;
      件數 += qty;
      const 售價 = 賣場售價(p, 'CC'), 愛屋價 = 賣場售價(p, '愛屋');
      if (售價 > 0) {
        const 商品 = { 進貨USD: 單價, 重量lb: Number(p.重量lb)||0, 屬性: p.屬性 };
        // 每品項扣一次該賣場固定費（CC $65／愛屋 $0），不隨數量倍增；兩賣場各用自己的售價
        if (賣場.CC)   毛利CC   += 算單件(商品, 賣場.CC,   售價, {}).毛利 * qty - (Number(賣場.CC.固定費)   || 0);
        if (賣場.愛屋) 毛利愛屋 += 算單件(商品, 賣場.愛屋, 愛屋價, {}).毛利 * qty - (Number(賣場.愛屋.固定費) || 0);
      } else {
        未定價 += qty;
      }
    });
    return { usd, ntd, 件數, 品項數: batch.品項.length, 毛利CC, 毛利愛屋, 未定價, 訂購件數, 缺件: 訂購件數 - 件數 };
  },

  批次狀態序: ['待處理', '已集貨', '已完成'],
  批次區標: { '待處理': '📥 包裹待處理專區', '已集貨': '📦 包裹已集貨專區', '已完成': '✅ 採購已完成專區' },
  批次狀態樣式: { '待處理': 'wait', '已集貨': 'ship', '已完成': 'done' },
  _st(b) { return b.狀態 || (b.完成 ? '已完成' : '待處理'); },   // 相容：舊資料只有 完成 布林
  // 專區收合狀態（記在本機）：預設「已完成」收合，避免頁面越拉越長
  _purchCollapsed() {
    try { return JSON.parse(localStorage.getItem('shopee_purch_collapsed')) || { '已完成': true }; }
    catch (e) { return { '已完成': true }; }
  },
  _setPurchCollapsed(m) { try { localStorage.setItem('shopee_purch_collapsed', JSON.stringify(m)); } catch (e) {} },

  renderPurchases() {
    const list = DB.取採購();
    const collapsed = this._purchCollapsed();
    // 依狀態分三區，各區內依日期新到舊
    const groups = { '待處理': [], '已集貨': [], '已完成': [] };
    list.forEach(b => { (groups[this._st(b)] || groups['待處理']).push(b); });
    Object.values(groups).forEach(g => g.sort((a,b)=>(b.日期||'').localeCompare(a.日期||'')));
    const rowOf = b => {
      const t = this.batchTotals(b);
      const s = this._st(b);
      const stSel = `<select class="b-status" data-id="${b.id}" title="移到其他區">${this.批次狀態序.map(x=>`<option ${x===s?'selected':''}>${x}</option>`).join('')}</select>`;
      return `<tr class="${s==='已完成'?'batch-done':''}" data-secrow="${s}"${collapsed[s]?' hidden':''}>
        <td><input type="checkbox" class="b-chk" data-id="${b.id}"></td>
        <td><b>${b.名稱}</b>${t.缺件>0?` <span class="pill wait">缺貨 ${t.缺件}</span>`:''}${b.日期?`<br><span class="muted" style="font-weight:normal;font-size:11.5px">📅 ${b.日期}</span>`:''}${b.追蹤碼?`<br><span class="muted" style="font-weight:normal;font-size:11.5px">📦 ${b.追蹤碼}</span>`:''}</td>
        <td>${b.品牌?`<span class="brandtag">${b.品牌}</span> `:''}${b.來源||''}</td>
        <td class="num">${t.件數}</td>
        <td class="num">$${t.usd.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
        <td class="num ${t.毛利CC<0?'bad':'good'}">${t.毛利CC?錢(t.毛利CC):'<span class="muted">—</span>'}</td>
        <td class="num ${t.毛利愛屋<0?'bad':'good'}">${t.毛利愛屋?錢(t.毛利愛屋):'<span class="muted">—</span>'}</td>
        <td><div class="row-actions">
          ${stSel}
          <button class="btn btn-sm" data-open="${b.id}">明細</button>
          <button class="btn btn-sm btn-danger" data-delb="${b.id}">刪</button>
        </div></td></tr>`;
    };
    const rows = this.批次狀態序.map(s => {
      const g = groups[s];
      const isC = !!collapsed[s];
      const head = `<tr class="section-head" data-sec="${s}" style="cursor:pointer" title="點一下收合／展開">`
        + `<td colspan="8"><span class="sec-caret">${isC?'▸':'▾'}</span> ${this.批次區標[s]}　`
        + `<span class="muted">（${g.length}）${isC?'・已收合，點此展開':''}</span></td></tr>`;
      const body = g.length ? g.map(rowOf).join('')
        : `<tr data-secrow="${s}"${isC?' hidden':''}><td colspan="8" class="empty" style="padding:12px">— 此區目前沒有批次 —</td></tr>`;
      return head + body;
    }).join('');
    const pend = DB.取待確認();
    const pendBanner = pend.length ? `
      <div class="hint">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
          <span style="font-size:18px">🔔</span>
          <b>${pend.length} 筆採購待確認</b>　<span class="muted">機器人讀到新的出貨信，點各筆的「確認」核對匯入（順序不限，可先看任一筆）。</span>
        </div>
        ${pend.map(p => `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line)">
          <div style="flex:1">📦 <b>${p.建議批次名 || '(未命名)'}</b>　<span class="muted">${p.來源 ? p.來源 + '｜' : ''}${(p.品項 || []).length} 項${p.Order ? '｜Order# ' + p.Order : ''}</span></div>
          <button class="btn btn-primary btn-sm" data-review="${p.id}">確認</button>
          <button class="btn btn-danger btn-sm" data-pdiscard="${p.id}">丟棄</button>
        </div>`).join('')}
      </div>` : '';
    return `
      <div class="page-head"><h1>採購批次</h1>
        <p class="m-hide">每一週的進貨批次（對應舊表的「好運XXXX」）。點「明細」看這批買了什麼、各幾件、總成本。</p></div>
      <div class="card" style="padding:12px 16px">
        <input id="po-search" type="search" placeholder="🔍 查商品是否訂過（輸入品名／貨號／品牌；僅查「待處理・已集貨」）"
          style="width:100%;max-width:none">
        <div id="po-search-result"></div>
      </div>
      ${pendBanner}
      <div class="card">
        <div class="toolbar">
          <button class="btn" id="b-merge" disabled>🔗 合併選取</button>
          <div class="spacer"></div>
          ${Cloud.enabled() ? '<button class="btn" id="b-refresh">🔄 重新整理（收信）</button>' : ''}
          <button class="btn btn-primary" id="b-add">➕ 新增批次</button></div>
        <div class="table-wrap"><table class="m-cards m-chk m-batch">
          <thead><tr><th style="width:28px"><input type="checkbox" id="b-all" title="全選"></th>
            <th>批次</th><th>來源訂單</th>
            <th class="num">件數</th><th class="num">金額USD</th>
            <th class="num">CC 毛利</th><th class="num">愛屋 毛利</th><th></th></tr></thead>
          <tbody>${rows || `<tr><td colspan="8" class="empty">還沒有採購批次</td></tr>`}</tbody>
        </table></div>
      </div>`;
  },
  // 採購商品搜尋：查某商品是否在「待處理／已集貨」批次訂過（不含已完成）
  renderPOSearch(q, el) {
    q = (q || '').trim().toLowerCase();
    if (!q) { el.innerHTML = ''; return; }
    const byHao = {}; DB.取商品().forEach(p => byHao[p.貨號] = p);
    const 批次 = DB.取採購().filter(b => { const s = this._st(b); return s === '待處理' || s === '已集貨'; });
    const hits = []; let 總件 = 0;
    批次.forEach(b => (b.品項 || []).forEach(it => {
      const p = byHao[it.貨號] || {};
      const hay = `${it.貨號 || ''} ${p.品名 || ''} ${p.品牌 || ''} ${it.品名 || ''}`.toLowerCase();
      if (hay.includes(q)) { hits.push({ b, it, p }); 總件 += Number(it.數量) || 0; }
    }));
    if (!hits.length) {
      el.innerHTML = `<div class="muted" style="padding:10px 2px">查無「${q}」的訂購紀錄（僅查待處理・已集貨）</div>`;
      return;
    }
    hits.sort((a, b) => (b.b.日期 || '').localeCompare(a.b.日期 || ''));
    const rows = hits.map(h => {
      const s = this._st(h.b);
      const 名 = h.p.品名 || h.it.品名 || h.it.貨號 || '(未知)';
      return `<tr>
        <td>${h.p.品牌 ? `<span class="brandtag">${h.p.品牌}</span> ` : ''}${名}<br><span class="muted" style="font-size:12px">${h.it.貨號 || ''}</span></td>
        <td><a href="#" data-poopen="${h.b.id}"><b>${h.b.名稱}</b></a><br><span class="muted" style="font-size:12px">${h.b.日期 || ''}・${s}</span></td>
        <td class="num">${h.it.數量} 件</td>
        <td class="num">${h.it.單價USD ? '$' + h.it.單價USD : '<span class="muted">—</span>'}</td>
      </tr>`;
    }).join('');
    el.innerHTML = `<div class="hint" style="margin:10px 0 6px">🔍 找到 <b>${hits.length}</b> 筆採購紀錄，累計 <b>${總件}</b> 件（僅含待處理・已集貨）</div>
      <div class="table-wrap"><table>
        <thead><tr><th>商品</th><th>批次</th><th class="num">數量</th><th class="num">單價USD</th></tr></thead>
        <tbody>${rows}</tbody></table></div>`;
    el.querySelectorAll('[data-poopen]').forEach(a =>
      a.addEventListener('click', e => { e.preventDefault(); this.batchDetail(a.dataset.poopen); }));
  },

  afterPurchases() {
    const si = document.getElementById('po-search');
    const sr = document.getElementById('po-search-result');
    if (si && sr) si.addEventListener('input', () => this.renderPOSearch(si.value, sr));
    document.querySelectorAll('[data-review]').forEach(b =>
      b.addEventListener('click', () => this.reviewPending(b.dataset.review)));
    document.querySelectorAll('[data-pdiscard]').forEach(b =>
      b.addEventListener('click', () => {
        if (!confirm('確定丟棄這封待確認的信？（不會影響已匯入的批次）')) return;
        DB.存待確認(DB.取待確認().filter(x => x.id !== b.dataset.pdiscard));
        this.go('purchases');
      }));
    const rf = document.getElementById('b-refresh');
    if (rf) rf.addEventListener('click', async () => {
      rf.textContent = '⏳ 收信中…';
      await Cloud.refresh(); this.updateCloudBadge(); this.go('purchases');
    });
    document.getElementById('b-add').addEventListener('click', () => this.editBatch(null));
    document.querySelectorAll('[data-open]').forEach(b =>
      b.addEventListener('click', () => this.batchDetail(b.dataset.open)));
    document.querySelectorAll('[data-delb]').forEach(b =>
      b.addEventListener('click', () => {
        if (!confirm('確定刪除此批次？')) return;
        DB.存採購(DB.取採購().filter(x => x.id !== b.dataset.delb));
        this.go('purchases');
      }));
    document.querySelectorAll('.b-status').forEach(sel =>       // 移動批次到其他專區
      sel.addEventListener('change', () => {
        const l = DB.取採購(); const bb = l.find(x => x.id === sel.dataset.id);
        if (bb) { bb.狀態 = sel.value; bb.完成 = (sel.value === '已完成'); DB.存採購(l); this.go('purchases'); }
      }));
    // ---- 勾選 / 全選 / 合併 ----
    const chks = () => [...document.querySelectorAll('.b-chk')];
    const selected = () => chks().filter(c => c.checked).map(c => c.dataset.id);
    const allBox = document.getElementById('b-all');
    const mergeBtn = document.getElementById('b-merge');
    const refreshMerge = () => {
      const n = selected().length;
      mergeBtn.disabled = n < 2;
      mergeBtn.textContent = n >= 2 ? `🔗 合併選取（${n}）` : '🔗 合併選取';
    };
    chks().forEach(c => c.addEventListener('change', refreshMerge));
    if (allBox) allBox.addEventListener('change', () => {
      chks().forEach(c => { c.checked = allBox.checked; });
      refreshMerge();
    });
    mergeBtn.addEventListener('click', () => this.mergeBatches(selected()));
    // ---- 專區標題：點一下收合／展開（狀態記本機）----
    document.querySelectorAll('#content tr.section-head[data-sec]').forEach(h =>
      h.addEventListener('click', () => {
        const m = this._purchCollapsed(); const sec = h.dataset.sec;
        m[sec] = !m[sec]; this._setPurchCollapsed(m); this.go('purchases');
      }));
  },

  // 合併品項：同貨號就累加數量（$0 無單價者併入同貨號有價的、取非零最高單價），並保留到貨數量。
  _mergeItems(items) {
    const groups = {}, order = [];
    (items || []).forEach(it => {
      const h = it.貨號;
      if (!groups[h]) { groups[h] = []; order.push(h); }
      groups[h].push(it);
    });
    return order.map(h => {
      let 訂 = 0, 到 = 0, 單價 = 0, f711 = false, fRuten = false;
      groups[h].forEach(it => {
        訂 += Number(it.數量) || 0;
        到 += this._recv(it);                        // 實收（未填=全到）
        const p = Number(it.單價USD) || 0;
        if (p > 單價) 單價 = p;                        // 取非零單價；$0 併入有價的
        if (it.平台711) f711 = true;                   // 同貨號只要有一筆標記就保留
        if (it.露天) fRuten = true;
      });
      const item = { 貨號: h, 數量: 訂, 單價USD: 單價 };
      if (到 < 訂) item.到貨數量 = 到;                  // 有缺件才記到貨；全到就省略（=全到）
      if (f711) item.平台711 = true;
      if (fRuten) item.露天 = true;
      return item;
    });
  },

  // 合併多張採購批次成一張：同貨號累加數量（見 _mergeItems）。
  mergeBatches(ids) {
    if (!ids || ids.length < 2) return;
    const list = DB.取採購();
    const picked = list.filter(b => ids.includes(b.id));
    if (picked.length < 2) return;
    const names = picked.map(b => b.名稱).join('＋');
    if (!confirm(`確定把這 ${picked.length} 張採購單合併成一張？\n（${names}）\n原本的 ${picked.length} 張會被移除、內容併到新的一張；相同商品會合併數量（無單價的併入有價的）。`)) return;
    // 合併品項：同貨號累加
    const allItems = [];
    picked.forEach(b => (b.品項 || []).forEach(it => allItems.push(it)));
    const 品項 = this._mergeItems(allItems);
    const 日期 = picked.map(b => b.日期 || '').sort().slice(-1)[0] || new Date().toISOString().slice(0, 10);
    const 來源 = [...new Set(picked.map(b => b.來源).filter(Boolean))].join('、');
    const 追蹤碼 = [...new Set(picked.map(b => b.追蹤碼).filter(Boolean))].join('、');
    const merged = { id: 'b' + Date.now(), 名稱: '合併：' + names, 日期, 來源, 追蹤碼, 品項, 完成: false };
    const rest = list.filter(b => !ids.includes(b.id));
    rest.push(merged);
    DB.存採購(rest);
    this.batchDetail(merged.id);
  },

  // 把某批的「未到貨」數量搬到另一張採購單（延到之後、與集貨併單）；搬走後原批只留實收部分。
  moveShortfall(srcId, targetId) {
    const list = DB.取採購();
    const src = list.find(b => b.id === srcId);
    if (!src) return;
    const moving = [];
    src.品項.forEach(it => {
      const 缺 = (Number(it.數量)||0) - this._recv(it);
      if (缺 > 0) moving.push({ 貨號: it.貨號, 數量: 缺, 單價USD: Number(it.單價USD)||0, 平台711: !!it.平台711, 露天: !!it.露天 });
    });
    if (!moving.length) return alert('這批沒有未到貨的品項。');
    let target, isNew = targetId === '__new__';
    if (isNew) target = { id:'b'+Date.now(), 名稱: src.名稱+'-補', 日期: new Date().toISOString().slice(0,10), 品牌: src.品牌||'', 來源: src.來源||'', 追蹤碼:'', 品項: [], 狀態:'待處理' };
    else target = list.find(b => b.id === targetId);
    if (!target) return;
    const 總件 = moving.reduce((s,m)=>s+m.數量,0);
    if (!confirm(`把 ${moving.length} 項未到貨品項（共 ${總件} 件）搬到「${target.名稱}」？\n搬走後這批只保留實收部分。`)) return;
    target.品項 = target.品項 || [];
    moving.forEach(m => {                                   // 目標接收：未到貨→到貨數量預設 0（待到貨）；同貨號同單價併數量
      const ex = target.品項.find(x => x.貨號===m.貨號 && (Number(x.單價USD)||0)===m.單價USD);
      if (ex) { const 舊到 = this._recv(ex); ex.數量 = (Number(ex.數量)||0) + m.數量; ex.到貨數量 = 舊到; if (m.平台711) ex.平台711 = true; if (m.露天) ex.露天 = true; }
      else target.品項.push({ 貨號:m.貨號, 數量:m.數量, 單價USD:m.單價USD, 到貨數量:0, ...(m.平台711?{平台711:true}:{}), ...(m.露天?{露天:true}:{}) });
    });
    src.品項 = src.品項                                     // 原批：訂購數改為實收數，全未到的移除
      .map(it => { const 到 = this._recv(it); return { ...it, 數量: 到, 到貨數量: 到 }; })
      .filter(it => (Number(it.數量)||0) > 0);
    if (isNew) list.push(target);
    DB.存採購(list);
    alert(`✅ 已搬移到「${target.名稱}」。`);
    this.batchDetail(srcId);
  },

  // 批次明細（品項清單 + 加減品項）
  batchDetail(id) {
    const list = DB.取採購();
    const batch = list.find(b => b.id === id);
    if (!batch) return this.go('purchases');
    const prods = DB.取商品();
    const t = this.batchTotals(batch);
    const rows = batch.品項.map((it,i) => {
      const p = prods.find(x => x.貨號 === it.貨號) || { 品名:'（主檔找不到）' };
      const 單價 = Number(it.單價USD) || Number(p.進貨USD) || 0;
      const 訂 = Number(it.數量)||0;
      const 到 = this._recv(it);
      const 缺 = Math.max(0, 訂 - 到);
      return `<tr class="${到<=0?'batch-done':''}">
        <td><b>${it.貨號}</b></td><td>${p.品名}${到<=0?' <span class="pill wait">未到貨</span>':(缺>0?` <span class="pill wait">缺 ${缺}</span>`:'')} <span class="pill p711" data-p711="${i}" style="${it.平台711?'':'display:none'}">711</span> <span class="pill pruten" data-pruten="${i}" style="${it.露天?'':'display:none'}">露天</span></td>
        <td class="num">${訂}</td>
        <td class="num"><input type="number" class="it-recv" data-i="${i}" value="${到}" min="0" max="${訂}" style="width:56px;text-align:right"></td>
        <td class="num">$${單價.toFixed(2)}</td>
        <td class="num">$${(單價*到).toFixed(2)}</td>
        <td class="num"><input type="checkbox" class="it-711" data-i="${i}" ${it.平台711?'checked':''} title="勾選＝這件走 7-11 賣貨便"></td>
        <td class="num"><input type="checkbox" class="it-ruten" data-i="${i}" ${it.露天?'checked':''} title="勾選＝這件走露天代購（Ruten）"></td>
        <td><button class="btn btn-sm btn-danger" data-rm="${i}">移除</button></td></tr>`;
    }).join('');
    document.getElementById('content').innerHTML = `
      <div class="page-head"><h1>${batch.名稱} <span class="pill ${this.批次狀態樣式[this._st(batch)]}">${this._st(batch)}</span>
        <button class="btn btn-sm" id="b-edit" style="vertical-align:middle;font-size:13px">✏️ 編輯</button></h1>
        <p>${batch.日期||''}${batch.品牌?'　<span class="brandtag">'+batch.品牌+'</span>':''}${batch.來源?'　'+batch.來源:''}${batch.追蹤碼?'　追蹤 '+batch.追蹤碼:''}</p></div>
      <div class="kpis" style="margin-bottom:18px">
        <div class="kpi"><div class="label">品項數</div><div class="value">${t.品項數}</div></div>
        <div class="kpi"><div class="label">總件數（實收）</div><div class="value">${t.件數}</div>${t.缺件>0?`<div class="sub" style="color:var(--shopee)">訂購 ${t.訂購件數}／缺 ${t.缺件} 未到</div>`:''}</div>
        <div class="kpi"><div class="label">總金額 USD</div><div class="value">$${t.usd.toFixed(2)}</div></div>
        <div class="kpi"><div class="label">總成本 NTD</div><div class="value">${錢(t.ntd)}</div><div class="sub">含空運，匯率 ${SPEC.匯率}</div></div>
        <div class="kpi"><div class="label">CC 總毛利</div><div class="value ${t.毛利CC<0?'bad':'good'}">${錢(t.毛利CC)}</div><div class="sub">已扣 $60/品項${t.未定價?`；${t.未定價} 件未定價未計`:''}</div></div>
        <div class="kpi"><div class="label">愛屋 總毛利</div><div class="value ${t.毛利愛屋<0?'bad':'good'}">${錢(t.毛利愛屋)}</div>${t.未定價?`<div class="sub">${t.未定價} 件未定價未計</div>`:''}</div>
      </div>
      <div class="card">
        <h2>📝 備註</h2>
        <textarea id="b-note" rows="2" placeholder="記錄這張採購單的事項…（例：已付款、待補運費、客訴…）" style="width:100%;box-sizing:border-box;resize:vertical">${(batch.備註||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</textarea>
        <div class="muted" id="b-note-status" style="margin-top:4px">　</div>
      </div>
      <div class="card">
        <h2>➕ 加入品項</h2>
        <div class="grid grid-3">
          <div class="field" style="position:relative">
            <label>商品（打貨號或品名搜尋）</label>
            <input id="bi-search" type="text" placeholder="例：LE019 或 魚油 或 NAC" autocomplete="off">
            <input type="hidden" id="bi-prod">
            <div id="bi-results" class="combo-results"></div>
          </div>
          <div class="field"><label>數量</label><input id="bi-qty" type="number" min="1" value="1"></div>
          <div class="field"><label>單價USD（空白=用主檔成本）</label><input id="bi-price" type="number" min="0" placeholder="留空自動帶"></div>
        </div>
        <button class="btn btn-primary" id="bi-add">加入</button>
      </div>
      <div class="card">
        <h2>🧾 批次品項</h2>
        <div class="muted" style="margin:-6px 0 8px;font-size:13px">「到貨」欄可改成實際收到的數量（未到填 0）；成本、毛利、件數都依實收計算。勾「711」＝走 7-11 賣貨便，勾「露天」＝走露天代購（Ruten）。</div>
        <div class="table-wrap"><table class="m-cards m-item">
          <thead><tr><th>貨號</th><th>品名</th><th class="num">訂購</th><th class="num">到貨</th><th class="num">單價USD</th><th class="num">小計USD</th><th class="num" title="7-11 賣貨便">711</th><th class="num" title="露天代購 Ruten">露天</th><th></th></tr></thead>
          <tbody>${rows || `<tr><td colspan="9" class="empty">尚無品項</td></tr>`}</tbody>
        </table></div>
      </div>
      ${t.缺件>0 ? `<div class="card">
        <h2>📦 未到貨品項（缺 ${t.缺件} 件）</h2>
        <p class="muted" style="margin:-4px 0 10px">會延到之後才到？把「未到貨」的數量移到其他採購單（下週那批／新建補單），到貨時再一起處理。搬走後這批只留實收部分。</p>
        <div class="toolbar" style="justify-content:flex-start;gap:8px">
          <select id="mv-target" class="search" style="max-width:280px;flex:0 0 auto"><option value="__new__">➕ 新建「${batch.名稱}-補」</option>${list.filter(b=>b.id!==id).map(b=>`<option value="${b.id}">${b.名稱}</option>`).join('')}</select>
          <button class="btn btn-primary" id="mv-go">搬移未到貨品項 →</button>
        </div>
      </div>` : ''}
      <div class="toolbar"><button class="btn" id="b-back">← 回批次列表</button>
        <div class="spacer"></div>
        <span class="muted" style="margin-right:6px">狀態：</span>
        ${this.批次狀態序.map(x=>`<button class="btn btn-sm ${this._st(batch)===x?'btn-primary':''}" data-setstatus="${x}">${x}</button>`).join('')}
      </div>`;

    document.getElementById('b-back').addEventListener('click',()=>this.go('purchases'));
    document.getElementById('b-edit').addEventListener('click',()=>this.editBatch(id));
    const noteEl = document.getElementById('b-note');
    if (noteEl) noteEl.addEventListener('change', () => {                 // 失焦即存，走分段同步上雲端
      batch.備註 = noteEl.value; DB.存採購(list);
      const st = document.getElementById('b-note-status');
      if (st) { st.textContent = '✅ 備註已儲存'; setTimeout(() => { if (st) st.textContent = '　'; }, 2000); }
    });
    document.querySelectorAll('[data-setstatus]').forEach(btn =>
      btn.addEventListener('click', () => {
        batch.狀態 = btn.dataset.setstatus; batch.完成 = (batch.狀態 === '已完成');
        DB.存採購(list); this.batchDetail(id);
      }));
    document.querySelectorAll('.it-recv').forEach(inp =>          // 改「到貨數量」
      inp.addEventListener('change', () => {
        const i = +inp.dataset.i, ord = Number(batch.品項[i].數量)||0;
        let v = Math.floor(Number(inp.value)||0); if (v<0) v=0; if (v>ord) v=ord;
        batch.品項[i].到貨數量 = v; DB.存採購(list); this.batchDetail(id);
      }));
    document.querySelectorAll('.it-711').forEach(cb =>          // 標記「7-11 賣貨便」
      cb.addEventListener('change', () => {
        const i = +cb.dataset.i;
        batch.品項[i].平台711 = cb.checked; DB.存採購(list);      // 只存標記，不重繪（保住捲動位置）
        const pill = document.querySelector(`[data-p711="${i}"]`);
        if (pill) pill.style.display = cb.checked ? '' : 'none';
      }));
    document.querySelectorAll('.it-ruten').forEach(cb =>        // 標記「露天代購（Ruten）」
      cb.addEventListener('change', () => {
        const i = +cb.dataset.i;
        batch.品項[i].露天 = cb.checked; DB.存採購(list);
        const pill = document.querySelector(`[data-pruten="${i}"]`);
        if (pill) pill.style.display = cb.checked ? '' : 'none';
      }));
    const mvGo = document.getElementById('mv-go');               // 搬移未到貨品項到其他批次
    if (mvGo) mvGo.addEventListener('click', () => this.moveShortfall(id, document.getElementById('mv-target').value));
    // 商品可搜尋欄位（取代長下拉）：打貨號或品名即時篩選，點選帶入
    const biSearch = document.getElementById('bi-search');
    const biHidden = document.getElementById('bi-prod');
    const biResults = document.getElementById('bi-results');
    const 顯示 = p => (p.貨號 ? p.貨號 + '｜' : '') + (p.品牌 ? p.品牌 + ' ' : '') + p.品名;
    let activeIdx = -1;
    const items = () => [...biResults.querySelectorAll('.combo-item[data-code]')];
    const choose = el => {
      biHidden.value = el.dataset.code;
      biSearch.value = (el.dataset.code ? el.dataset.code + '｜' : '') + el.dataset.name;
      biResults.style.display = 'none';
      activeIdx = -1;
    };
    const setActive = i => {
      const els = items(); if (!els.length) return;
      activeIdx = (i + els.length) % els.length;                       // 環狀：到底回頭、到頂回尾
      els.forEach((el, k) => el.classList.toggle('active', k === activeIdx));
      els[activeIdx].scrollIntoView({ block: 'nearest' });
    };
    const drawResults = () => {
      const kw = biSearch.value.trim().toLowerCase();
      if (!kw) { biResults.style.display = 'none'; biResults.innerHTML = ''; activeIdx = -1; return; }
      const hit = prods.filter(p => ((p.貨號||'') + ' ' + (p.品牌||'') + ' ' + (p.品名||'')).toLowerCase().includes(kw)).slice(0, 40);
      if (!hit.length) { biResults.innerHTML = '<div class="combo-item muted">找不到符合的商品</div>'; biResults.style.display = 'block'; activeIdx = -1; return; }
      biResults.innerHTML = hit.map(p => `<div class="combo-item" data-code="${p.貨號}" data-name="${(p.品名||'').replace(/"/g,'&quot;')}">${p.貨號?'<b>'+p.貨號+'</b>｜':''}${p.品牌?'<span class="brandtag">'+p.品牌+'</span> ':''}${p.品名}</div>`).join('');
      biResults.style.display = 'block';
      activeIdx = -1;
      items().forEach(el => el.addEventListener('click', () => choose(el)));
    };
    biSearch.addEventListener('input', () => { biHidden.value = ''; drawResults(); });
    biSearch.addEventListener('focus', drawResults);
    // 鍵盤導覽：↓↑ 移動反白、Enter 選取、Esc 關閉
    biSearch.addEventListener('keydown', e => {
      const visible = biResults.style.display !== 'none';
      if (e.key === 'ArrowDown') { if (!visible) drawResults(); setActive(activeIdx + 1); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { if (!visible) drawResults(); setActive(activeIdx < 0 ? items().length - 1 : activeIdx - 1); e.preventDefault(); }
      else if (e.key === 'Enter') { const els = items(); if (visible && activeIdx >= 0 && els[activeIdx]) { choose(els[activeIdx]); e.preventDefault(); } }
      else if (e.key === 'Escape') { biResults.style.display = 'none'; }
    });
    document.addEventListener('click', e => { if (e.target !== biSearch && !e.target.closest('#bi-results')) biResults.style.display = 'none'; });

    document.getElementById('bi-add').addEventListener('click',()=>{
      // 貨號來源：優先已點選的；否則試著用輸入文字比對（貨號｜… 或 純貨號 或 唯一品名）
      let 貨號 = biHidden.value;
      if (!貨號) {
        const v = biSearch.value.trim();
        if (v.includes('｜')) 貨號 = v.split('｜')[0].trim();
        else {
          const byCode = prods.find(p => (p.貨號||'').toLowerCase() === v.toLowerCase());
          const nameHits = prods.filter(p => (p.品名||'').toLowerCase() === v.toLowerCase());
          if (byCode) 貨號 = byCode.貨號;
          else if (nameHits.length === 1) 貨號 = nameHits[0].貨號;
        }
      }
      if (!貨號) { alert('請從搜尋結果點選商品'); biSearch.focus(); return; }
      const 數量 = +document.getElementById('bi-qty').value || 1;
      const priceRaw = document.getElementById('bi-price').value;
      batch.品項.push({ 貨號, 數量, 單價USD: priceRaw===''?0:(+priceRaw||0) });
      DB.存採購(list); this.batchDetail(id);
    });
    document.querySelectorAll('[data-rm]').forEach(b=>b.addEventListener('click',()=>{
      batch.品項.splice(+b.dataset.rm,1); DB.存採購(list); this.batchDetail(id);
    }));
  },

  // 新增/編輯批次基本資料
  editBatch(id) {
    const list = DB.取採購();
    const b = id ? list.find(x=>x.id===id) : { id:'b'+Date.now(), 名稱:'', 日期:new Date().toISOString().slice(0,10), 來源:'', 追蹤碼:'', 品項:[] };
    const g=(l,v,a)=>`<div class="field"><label>${l}</label><input id="nb-${a}" value="${v||''}"></div>`;
    // 品牌下拉：內建清單 + 商品用過的品牌 + 目前值 + 其他自訂
    const brandList = 品牌選項.slice();
    DB.取商品().forEach(p => { if (p.品牌 && brandList.indexOf(p.品牌) < 0) brandList.push(p.品牌); });
    if (b.品牌 && brandList.indexOf(b.品牌) < 0) brandList.unshift(b.品牌);
    const brandOpts = brandList.map(x => `<option ${b.品牌===x?'selected':''}>${x}</option>`).join('');
    document.getElementById('content').innerHTML = `
      <div class="page-head"><h1>${id?'編輯批次':'新增採購批次'}</h1></div>
      <div class="card" style="max-width:560px">
        ${g('批次名稱（如 好運0727）', b.名稱, '名稱')}
        <div class="field"><label>採購日期</label><input id="nb-日期" type="date" value="${b.日期||''}"></div>
        <div class="field"><label>品牌</label>
          <select id="nb-品牌">
            <option value="">— 選擇品牌 —</option>
            ${brandOpts}
            <option value="__new__">➕ 其他（自訂）</option>
          </select></div>
        ${g('來源訂單（品牌／Order#）', b.來源, '來源')}
        ${g('追蹤碼（選填）', b.追蹤碼, '追蹤碼')}
        <div class="toolbar" style="margin-top:8px">
          <button class="btn btn-primary" id="nb-save">儲存</button>
          <button class="btn" id="nb-cancel">取消</button>
        </div>
      </div>`;
    const brandSel = document.getElementById('nb-品牌');
    brandSel.addEventListener('change', () => {                        // 選「其他」→ 即時輸入自訂品牌
      if (brandSel.value === '__new__') {
        const nb = (prompt('輸入品牌名稱：') || '').trim();
        if (!nb) { brandSel.value = ''; return; }
        const o = document.createElement('option'); o.value = nb; o.textContent = nb; o.selected = true;
        brandSel.insertBefore(o, brandSel.firstChild);
      }
    });
    document.getElementById('nb-cancel').addEventListener('click',()=> id ? this.batchDetail(id) : this.go('purchases'));
    document.getElementById('nb-save').addEventListener('click',()=>{
      const v=id2=>document.getElementById('nb-'+id2).value;
      const 品牌 = brandSel.value === '__new__' ? '' : brandSel.value;
      const obj={ ...b, 名稱:v('名稱').trim(), 日期:v('日期'), 品牌, 來源:v('來源').trim(), 追蹤碼:v('追蹤碼').trim(), 品項:b.品項||[] };  // 展開保留 完成/備註 等既有欄位
      if(!obj.名稱) return alert('請填批次名稱');
      if(id){ const i=list.findIndex(x=>x.id===id); list[i]=obj; } else list.push(obj);
      DB.存採購(list); this.batchDetail(obj.id);
    });
  },

  /* ---- 待確認採購：核對機器人讀到的信，對貨號後匯入 ---- */
  reviewPending(id) {
    const pend = DB.取待確認();
    const P = pend.find(x => x.id === id);
    if (!P) return this.go('purchases');
    const matched = matchLEItems(P, DB.取商品());
    const prods = DB.取商品();
    // 原生 datalist 選項（打貨號或品名即時篩選、清單原生彈出不會被表格裁切）
    const datalistOpts = prods.filter(p => p.貨號).map(p => `<option value="${p.貨號}｜${p.品牌 ? p.品牌 + ' ' : ''}${p.品名}"></option>`).join('');

    const rows = matched.map((it, i) => {
      const 小計 = (it.單價USD * it.數量).toFixed(2);
      let 對應欄;
      if (it.已對應) {
        對應欄 = `<span class="pill stock">✅ ${it.貨號}</span>
          <input type="hidden" class="map" data-i="${i}" value="${it.貨號}">`;
      } else {
        對應欄 = `<div class="rv-pick">
            <input type="text" class="rv-search" data-i="${i}" list="rv-prodlist" placeholder="打貨號/品名搜尋…" autocomplete="off">
            <input type="hidden" class="map" data-i="${i}" value="">
            <button type="button" class="btn btn-sm rv-new" data-i="${i}" title="建立新商品">➕新品</button>
            <button type="button" class="btn btn-sm rv-skip" data-i="${i}" title="此項不匯入">✖</button>
          </div>`;
      }
      return `<tr class="${it.已對應?'':'need-map'}">
        <td>${it.品名}</td>
        <td class="muted">${it.Item}</td>
        <td class="num">${it.數量}</td>
        <td class="num">$${it.單價USD.toFixed(2)}</td>
        <td class="num">$${小計}</td>
        <td>${對應欄}</td></tr>`;
    }).join('');

    const 未對應數 = matched.filter(x => !x.已對應).length;
    document.getElementById('content').innerHTML = `
      <div class="page-head"><h1>確認採購：${P.建議批次名}</h1>
        <p>機器人讀到的出貨信。核對品項、對好貨號後按「確認匯入」。對不到的請選一次（之後會記住）。</p></div>
      <div class="card">
        <div class="grid grid-4">
          <div class="field"><label>批次名稱</label><input id="rv-name" value="${P.建議批次名}"></div>
          <div class="field"><label>採購日期</label><input id="rv-date" type="date" value="${P.日期}"></div>
          <div class="field"><label>來源訂單</label><input id="rv-order" value="${P.來源 ? P.來源 + '｜' : ''}Order# ${P.Order}"></div>
          <div class="field"><label>追蹤碼</label><input id="rv-track" value="${P.追蹤碼}"></div>
        </div>
      </div>
      ${未對應數 ? `<div class="hint">還有 <b>${未對應數}</b> 項對不到貨號（紅底列）。選「建立新商品」會用信上的品名＋Item#＋單價自動建檔。</div>` : ''}
      <div class="card">
        <h2>🧾 品項（共 ${matched.length} 項）</h2>
        <div class="table-wrap"><table>
          <thead><tr><th>LE 品名</th><th>Item#</th><th class="num">數量</th><th class="num">單價USD</th><th class="num">小計</th><th>對應你的貨號</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
        <datalist id="rv-prodlist">${datalistOpts}</datalist>
      </div>
      <div class="toolbar">
        <button class="btn btn-primary" id="rv-confirm">✅ 確認匯入成採購批次</button>
        <button class="btn" id="rv-cancel">取消</button>
        <span class="spacer"></span>
        <button class="btn btn-danger" id="rv-discard">丟棄這封信</button>
      </div>`;

    // 對應貨號：改用可搜尋輸入（datalist）＋「新品/不匯入」按鈕
    const hiddenOf = i => document.querySelector(`input.map[data-i="${i}"]`);
    const searchOf = i => document.querySelector(`input.rv-search[data-i="${i}"]`);
    // 打字/選取後把輸入值解析成貨號，存回隱藏的 .map
    document.querySelectorAll('.rv-search').forEach(inp => {
      const resolve = () => {
        const h = hiddenOf(inp.dataset.i);
        const v = inp.value.trim();
        let 貨號 = '';
        if (v.includes('｜')) 貨號 = v.split('｜')[0].trim();               // 從清單選的 "貨號｜品名"
        else if (v) {                                                       // 直接打貨號、或唯一品名
          const byCode = prods.find(p => (p.貨號 || '').toLowerCase() === v.toLowerCase());
          const nameHit = prods.filter(p => (p.品名 || '').toLowerCase() === v.toLowerCase());
          if (byCode) 貨號 = byCode.貨號; else if (nameHit.length === 1) 貨號 = nameHit[0].貨號;
        }
        h.value = 貨號; delete h.dataset.new貨號;
        inp.classList.toggle('chosen', !!貨號);
      };
      inp.addEventListener('change', resolve);
      inp.addEventListener('input', resolve);
    });
    // ➕新品：prompt 一個貨號
    document.querySelectorAll('.rv-new').forEach(btn => btn.addEventListener('click', () => {
      const i = btn.dataset.i, it = matched[+i], h = hiddenOf(i), s = searchOf(i);
      const 貨號 = (prompt(`為「${it.品名}」設定你的貨號（例：LE123）：`) || '').trim();
      if (!貨號) return;
      h.value = '__new__'; h.dataset.new貨號 = 貨號;
      s.value = `➕ 新商品：${貨號}`; s.classList.add('chosen');
    }));
    // ✖不匯入
    document.querySelectorAll('.rv-skip').forEach(btn => btn.addEventListener('click', () => {
      const i = btn.dataset.i, h = hiddenOf(i), s = searchOf(i);
      h.value = '__skip__'; delete h.dataset.new貨號;
      s.value = '✖ 此項不匯入'; s.classList.remove('chosen');
    }));

    document.getElementById('rv-cancel').addEventListener('click', () => this.go('purchases'));
    document.getElementById('rv-discard').addEventListener('click', () => {
      if (!confirm('丟棄這封信的待確認資料？')) return;
      DB.存待確認(DB.取待確認().filter(x => x.id !== id));
      this.go('purchases');
    });
    document.getElementById('rv-confirm').addEventListener('click', () => this.confirmPending(id, matched));
  },

  confirmPending(id, matched) {
    const P = DB.取待確認().find(x => x.id === id) || {};
    const 來源品牌 = P.來源 || '';
    const prods = DB.取商品();
    const byHao = {}; prods.forEach(p => byHao[p.貨號] = p);
    const 品項 = [];

    document.querySelectorAll('.map').forEach(el => {
      const it = matched[+el.dataset.i];
      let 貨號 = el.value;
      if (貨號 === '__skip__' || 貨號 === '') return; // 不匯入
      if (貨號 === '__new__') {
        貨號 = el.dataset.new貨號;
        if (!貨號) return;
        if (!byHao[貨號]) { // 建新商品，帶入信上的資料
          const np = { 貨號, 品名: it.品名, 品牌: 來源品牌, 進貨USD: Number(it.單價USD) || 0, 重量lb: 0, 屬性: '預購',
            LEItem: it.Item || '', 別名: it.品名 ? [it.品名] : [], 售價: 0 };
          prods.push(np); byHao[貨號] = np;
        }
      } else {
        // 對到既有商品：記住這次的對應鑰匙（料號＋來源品名），日後自動對上
        const p = byHao[貨號];
        if (p) {
          if (it.Item && !p.LEItem) p.LEItem = it.Item;
          if (it.品名 && it.品名 !== p.品名) { p.別名 = p.別名 || []; if (p.別名.indexOf(it.品名) < 0) p.別名.push(it.品名); }
          if (Number(it.單價USD) > 0) p.進貨USD = Number(it.單價USD); // 有金額才更新，避免出貨信的 0 蓋掉成本
        }
      }
      品項.push({ 貨號, 數量: it.數量, 單價USD: it.單價USD });
    });

    if (!品項.length) return alert('沒有任何品項被對應，無法匯入');

    DB.存商品(prods); // 先存主檔（新商品＋更新單價）

    const batch = {
      id: 'b' + Date.now(),
      名稱: document.getElementById('rv-name').value.trim() || '未命名批次',
      日期: document.getElementById('rv-date').value,
      來源: document.getElementById('rv-order').value.trim(),
      追蹤碼: document.getElementById('rv-track').value.trim(),
      品項,
    };
    const 採購 = DB.取採購(); 採購.push(batch); DB.存採購(採購);
    DB.存待確認(DB.取待確認().filter(x => x.id !== id));
    alert(`已匯入「${batch.名稱}」：${品項.length} 項。主檔已同步更新進貨單價。`);
    this.batchDetail(batch.id);
  },

  /* ================= 客服訂單（LINE@ 溝通 → 7-11 賣貨便取貨付款寄出）================= */
  // 收件人資料由賣貨便管理，這裡只記：客人（LINE 暱稱）、品項、成交價、出貨進度、毛利。
  // 毛利套「711賣貨便」賣場參數（簡易：手續費率＋固定費，可在賣場設定改），再扣賣家負擔運費。
  訂單狀態序: ['未匯入', '待到貨', '已完成'],
  訂單區標: { '未匯入': '📤 尚未匯入賣貨便', '待到貨': '⏳ 預購待到貨', '已完成': '🚚 已寄出・完成訂單' },
  訂單狀態樣式: { '未匯入': 'p711', '待到貨': 'wait', '已完成': 'done' },
  _esc(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); },
  _ordStore() { return DB.取賣場()['711賣貨便'] || { 類型: '簡易', 手續費率: 0, 固定費: 0 }; },
  _ordCollapsed() {
    try { return JSON.parse(localStorage.getItem('shopee_ord_collapsed')) || { '已完成': true }; }
    catch (e) { return { '已完成': true }; }
  },
  _setOrdCollapsed(m) { try { localStorage.setItem('shopee_ord_collapsed', JSON.stringify(m)); } catch (e) {} },

  // 一張訂單的金額／成本／毛利（成本用主檔進貨成本＋空運）
  orderTotals(o) {
    const prods = DB.取商品();
    const store = this._ordStore();
    const 明細 = (o.品項 || []).map(it => ({
      商品: prods.find(p => p.貨號 === it.貨號) || { 進貨USD: 0, 重量lb: 0 },
      售價: Number(it.單價) || 0, 數量: Number(it.數量) || 0,
    }));
    const r = 算訂單(明細, store, {});
    const 運費 = Number(o.運費) || 0;
    const 件數 = 明細.reduce((a, d) => a + d.數量, 0);
    return { 金額: r.總售價, 成本: r.總成本, 手續費: r.總手續費 + r.固定費, 運費, 毛利: r.訂單毛利 - 運費, 件數, 列: r.列 };
  },

  renderOrders() {
    const list = DB.取訂單();
    const collapsed = this._ordCollapsed();
    const prods = DB.取商品();
    const nameOf = h => { const p = prods.find(x => x.貨號 === h); return p ? p.品名 : h; };
    list.forEach(o => { if (this.訂單狀態序.indexOf(o.狀態) < 0) o.狀態 = '待到貨'; });   // 舊的「可出貨／已寄出」已移除 → 一律歸待到貨（只改顯示）
    const groups = {}; this.訂單狀態序.forEach(s => groups[s] = []);
    list.forEach(o => (groups[o.狀態] || groups['待到貨']).push(o));
    Object.values(groups).forEach(g => g.sort((a, b) => (b.日期 || '').localeCompare(a.日期 || '')));

    // KPI：待到貨件數、可出貨單數、已寄出待收款、本月已收款毛利
    const tot = {}; list.forEach(o => tot[o.id] = this.orderTotals(o));
    const sum = (g, k) => g.reduce((a, o) => a + tot[o.id][k], 0);
    const ym = new Date().toISOString().slice(0, 7);
    const 本月 = groups['已完成'].filter(o => (o.完成日 || o.日期 || '').slice(0, 7) === ym);

    // 預購欠貨統計：待到貨訂單的品項加總 vs 採購中（待處理・已集貨）已訂件數
    const 欠 = {};
    groups['待到貨'].forEach(o => (o.品項 || []).forEach(it => {
      const e = 欠[it.貨號] || (欠[it.貨號] = { 件: 0, 客: [] });
      e.件 += Number(it.數量) || 0; if (e.客.indexOf(o.客人) < 0) e.客.push(o.客人);
    }));
    const 採購中 = {};
    DB.取採購().filter(b => { const s = this._st(b); return s === '待處理' || s === '已集貨'; })
      .forEach(b => (b.品項 || []).forEach(it => 採購中[it.貨號] = (採購中[it.貨號] || 0) + (Number(it.數量) || 0)));
    const 欠rows = Object.keys(欠).sort().map(h => {
      const 已訂 = 採購中[h] || 0, 差 = 欠[h].件 - 已訂;
      return `<tr><td><b>${h}</b>｜${this._esc(nameOf(h))}<br><span class="muted" style="font-size:12px">${欠[h].客.map(c => this._esc(c)).join('、')}</span></td>
        <td class="num">${欠[h].件}</td><td class="num">${已訂 || '<span class="muted">0</span>'}</td>
        <td class="num">${差 > 0 ? `<b class="bad">還差 ${差}</b>` : '<span class="good">✓ 夠</span>'}</td></tr>`;
    }).join('');

    const rowOf = o => {
      const t = tot[o.id], s = o.狀態 || '待到貨';
      const 品 = (o.品項 || []).map(it => `${this._esc(nameOf(it.貨號) || it.品名 || '')}${it.規格 ? ' <span class="muted">' + this._esc(it.規格) + '</span>' : ''} ×${it.數量}`).join('<br>') || '<span class="muted">（尚無品項）</span>';
      const sel = `<select class="o-status" data-id="${o.id}">${this.訂單狀態序.map(x => `<option value="${x}" ${x === s ? 'selected' : ''}>${this.訂單區標[x]}</option>`).join('')}</select>`;
      return `<tr data-osecrow="${s}"${collapsed[s] ? ' hidden' : ''}>
        <td><b>${this._esc(o.客人)}</b><br><span class="muted" style="font-size:11.5px">📅 ${o.日期 || ''}${o.網站訂單號 ? ' ・ 🌐 ' + this._esc(o.網站訂單號) : ''}${o.賣貨便匯出 ? ' ・ ✅已匯出賣貨便' : ''}</span>${o.店號 ? `<br><span class="muted" style="font-size:11.5px">🏪 ${this._esc(o.門市 || '')}（${this._esc(o.店號)}）</span>` : ''}${o.備註 ? `<br><span class="muted" style="font-size:11.5px">📝 ${this._esc(o.備註)}</span>` : ''}</td>
        <td style="font-size:13px">${品}</td>
        <td class="num">${錢(t.金額)}</td>
        <td class="num ${t.毛利 >= 0 ? 'good' : 'bad'}">${錢(t.毛利)}</td>
        <td><div class="row-actions">${sel}
          <button class="btn btn-sm" data-oopen="${o.id}">明細</button>
          <button class="btn btn-sm btn-danger" data-odel="${o.id}">刪</button></div></td></tr>`;
    };
    const rows = this.訂單狀態序.map(s => {
      const g = groups[s], isC = !!collapsed[s];
      return `<tr class="section-head" data-osec="${s}" style="cursor:pointer" title="點一下收合／展開">
          <td colspan="5"><span class="sec-caret">${isC ? '▸' : '▾'}</span> ${this.訂單區標[s]}　<span class="muted">（${g.length}）${isC ? '・已收合，點此展開' : ''}</span></td></tr>`
        + (g.length ? g.map(rowOf).join('')
          : `<tr data-osecrow="${s}"${isC ? ' hidden' : ''}><td colspan="5" class="empty" style="padding:12px">— 此區目前沒有訂單 —</td></tr>`);
    }).join('');

    return `
      <div class="page-head"><h1>711賣貨便訂單</h1></div>
      <div id="web-box"></div>
      <div id="mx-box"></div>
      <div id="cq-box"></div>
      <div class="kpis" style="margin-top:16px">
        <div class="kpi"><div class="label">📤 尚未匯入賣貨便</div><div class="value">${groups['未匯入'].length} 張</div><div class="sub">到「⬇️ 賣貨便匯入檔」下載後自動移到待到貨</div></div>
        <div class="kpi"><div class="label">⏳ 預購待到貨</div><div class="value">${sum(groups['待到貨'], '件數')} 件</div><div class="sub">${groups['待到貨'].length} 張訂單</div></div>
        <div class="kpi"><div class="label">✅ 本月已收款毛利</div><div class="value good">${錢(sum(本月, '毛利'))}</div><div class="sub">營收 ${錢(sum(本月, '金額'))}・${本月.length} 張</div></div>
      </div>
      ${欠rows ? `<div class="card" style="margin-top:16px">
        <h2>📋 預購欠貨統計</h2>
        <div class="muted" style="margin:-6px 0 8px">「待到貨」訂單要給客人的件數，對照採購批次（待處理・已集貨）已訂的件數。</div>
        <div class="table-wrap"><table>
          <thead><tr><th>商品／等貨客人</th><th class="num">客人預訂</th><th class="num">採購中已訂</th><th class="num">狀況</th></tr></thead>
          <tbody>${欠rows}</tbody></table></div></div>` : ''}
      <div class="card" style="margin-top:16px">
        <div class="toolbar"><div class="spacer"></div><button class="btn" id="o-mx" title="把訂單做成賣貨便「訂單匯入」的 Excel，上傳後一次成立多張賣貨便訂單">⬇️ 賣貨便匯入檔</button><button class="btn btn-primary" id="o-add">➕ 新增訂單</button></div>
        <div class="table-wrap"><table class="m-cards m-order">
          <thead><tr><th>客人</th><th>品項</th><th class="num">金額</th><th class="num">毛利</th><th></th></tr></thead>
          <tbody>${rows}</tbody></table></div>
      </div>`;
  },

  afterOrders() {
    if (typeof CustHist !== 'undefined') CustHist.mount();     // 🔎 客人查詢（js/cust-history.js）
    if (typeof WebOrders !== 'undefined') WebOrders.mount();   // 🔔 網站新訂單 ＋ ⬇️ 賣貨便匯入檔（js/web-orders.js）
    document.getElementById('o-add').addEventListener('click', () => this.editOrder(null));
    document.querySelectorAll('[data-oopen]').forEach(b => b.addEventListener('click', () => this.orderDetail(b.dataset.oopen)));
    document.querySelectorAll('[data-odel]').forEach(b => b.addEventListener('click', () => {
      if (!confirm('確定刪除這張訂單？')) return;
      DB.存訂單(DB.取訂單().filter(x => x.id !== b.dataset.odel)); this.go('orders');
    }));
    document.querySelectorAll('.o-status').forEach(sel => sel.addEventListener('change', () => {
      const l = DB.取訂單(), o = l.find(x => x.id === sel.dataset.id);
      if (o) { this._setOrderStatus(o, sel.value); DB.存訂單(l); this.go('orders'); }
    }));
    document.querySelectorAll('#content tr.section-head[data-osec]').forEach(h => h.addEventListener('click', () => {
      const m = this._ordCollapsed(); m[h.dataset.osec] = !m[h.dataset.osec]; this._setOrdCollapsed(m); this.go('orders');
    }));
  },

  _setOrderStatus(o, s) {
    o.狀態 = s;
    if (s === '已完成') { if (!o.完成日) o.完成日 = new Date().toISOString().slice(0, 10); }   // 本月收款統計用
    else delete o.完成日;
  },

  // 新增／編輯訂單抬頭（客人、日期、運費、備註）
  editOrder(id) {
    const list = DB.取訂單();
    const o = id ? list.find(x => x.id === id)
      : { id: 'o' + Date.now(), 客人: '', 日期: new Date().toISOString().slice(0, 10), 狀態: '未匯入', 運費: 0, 備註: '', 品項: [] };
    const 客人們 = [...new Set(list.map(x => x.客人).filter(Boolean))];
    document.getElementById('content').innerHTML = `
      <div class="page-head"><h1>${id ? '編輯訂單' : '新增711賣貨便訂單'}</h1></div>
      <div class="card" style="max-width:560px">
        <div class="field"><label>客人（LINE 暱稱）</label><input id="no-客人" list="no-custlist" value="${this._esc(o.客人)}" placeholder="例：張鬍鬚/阿水" autocomplete="off">
          <datalist id="no-custlist">${客人們.map(c => `<option value="${this._esc(c)}">`).join('')}</datalist></div>
        <div class="field"><label>成立日期</label><input id="no-日期" type="date" value="${o.日期 || ''}"></div>
        <div class="field"><label>狀態</label><select id="no-狀態">${this.訂單狀態序.map(x => `<option value="${x}" ${x === o.狀態 ? 'selected' : ''}>${this.訂單區標[x]}</option>`).join('')}</select></div>
        <div class="field"><label>賣家負擔運費（沒有填 0）</label><input id="no-運費" type="number" min="0" value="${Number(o.運費) || 0}"></div>
        <div class="field"><label>備註（選填）</label><input id="no-備註" value="${this._esc(o.備註)}" placeholder="例：出貨後請通知"></div>
        <h3 style="margin:14px 0 4px;font-size:15px">📦 收件資料（要用「賣貨便匯入檔」才需要填）</h3>
        <div class="field"><label>收件人姓名（取貨時對證件，不能有數字或符號）</label><input id="no-姓名" value="${this._esc(o.姓名 || '')}"></div>
        <div class="field"><label>手機（09 開頭 10 碼）</label><input id="no-手機" inputmode="tel" value="${this._esc(o.手機 || '')}"></div>
        <div class="grid grid-2"><div class="field"><label>7-11 門市店名</label><input id="no-門市" value="${this._esc(o.門市 || '')}"></div>
          <div class="field"><label>店號（6 碼）</label><input id="no-店號" inputmode="numeric" maxlength="6" value="${this._esc(o.店號 || '')}"></div></div>
        ${o.網站訂單號 ? `<div class="muted" style="font-size:12.5px">🌐 網站訂單 ${this._esc(o.網站訂單號)}</div>` : ''}
        <div class="toolbar" style="margin-top:8px">
          <button class="btn btn-primary" id="no-save">${id ? '儲存' : '下一步：加品項 →'}</button>
          <button class="btn" id="no-cancel">取消</button></div>
      </div>`;
    document.getElementById('no-cancel').addEventListener('click', () => id ? this.orderDetail(id) : this.go('orders'));
    document.getElementById('no-save').addEventListener('click', () => {
      const v = k => document.getElementById('no-' + k).value;
      const obj = { ...o, 客人: v('客人').trim(), 日期: v('日期'), 運費: Number(v('運費')) || 0, 備註: v('備註').trim(),
        姓名: v('姓名').trim(), 手機: v('手機').replace(/[\s-]/g, ''), 門市: v('門市').trim().replace(/門市$/, ''), 店號: v('店號').replace(/\s/g, '') };
      if (!obj.客人) return alert('請填客人（LINE 暱稱）');
      this._setOrderStatus(obj, v('狀態'));
      if (id) list[list.findIndex(x => x.id === id)] = obj; else list.push(obj);
      DB.存訂單(list); this.orderDetail(obj.id);
    });
  },

  // 訂單明細：加品項（搜尋商品＋數量＋成交價）、看毛利、切狀態
  orderDetail(id) {
    const list = DB.取訂單();
    const o = list.find(x => x.id === id);
    if (!o) return this.go('orders');
    o.品項 = o.品項 || [];
    const prods = DB.取商品();
    const t = this.orderTotals(o);
    const rows = o.品項.map((it, i) => {
      const p = prods.find(x => x.貨號 === it.貨號) || { 品名: '（主檔找不到）' };
      const r = t.列[i];
      return `<tr><td><b>${it.貨號}</b>｜${p.品牌 ? `<span class="brandtag">${this._esc(p.品牌)}</span> ` : ''}${this._esc(p.品名)}${!(Number(p.進貨USD) > 0) ? ' <span class="pill wait">無成本</span>' : ''}</td>
        <td class="num"><input class="oi-edit" data-f="數量" data-i="${i}" type="text" inputmode="numeric" value="${it.數量}" style="width:56px;text-align:right"></td><td class="num"><input class="oi-edit" data-f="單價" data-i="${i}" type="text" inputmode="decimal" value="${it.單價}" style="width:84px;text-align:right" title="直接改成交單價，可打算式，例：1390*0.95"></td><td class="num">${錢(r.件售價)}</td>
        <td class="num">${錢(r.件成本)}</td><td class="num ${r.件毛利 >= 0 ? 'good' : 'bad'}"><b>${錢(r.件毛利)}</b></td>
        <td><button class="btn btn-sm btn-danger" data-orm="${i}">刪</button></td></tr>`;
    }).join('');
    document.getElementById('content').innerHTML = `
      <div class="page-head"><h1>💬 ${this._esc(o.客人)}</h1>
        <p>📅 ${o.日期 || ''}　${o.備註 ? '📝 ' + this._esc(o.備註) + '　' : ''}<button class="btn btn-sm" id="o-edit">✏️ 編輯客人／日期／運費／收件資料</button></p>
        ${(o.姓名 || o.手機 || o.店號) ? `<p>👤 ${this._esc(o.姓名 || '')}　📱 ${this._esc(o.手機 || '')}　🏪 ${this._esc(o.門市 || '')}（${this._esc(o.店號 || '')}）${o.網站訂單號 ? '　🌐 ' + this._esc(o.網站訂單號) : ''}${o.賣貨便匯出 ? '　✅ 已匯出賣貨便 ' + this._esc(o.賣貨便匯出) : ''}</p>` : ''}</div>
      <div class="kpis">
        <div class="kpi"><div class="label">取貨付款金額</div><div class="value">${錢(t.金額)}</div><div class="sub">${t.件數} 件</div></div>
        <div class="kpi"><div class="label">成本</div><div class="value">${錢(t.成本)}</div><div class="sub">進貨＋空運</div></div>
        <div class="kpi"><div class="label">手續費＋運費</div><div class="value">${錢(t.手續費 + t.運費)}</div><div class="sub">賣貨便 ${錢(t.手續費)}・運費 ${錢(t.運費)}</div></div>
        <div class="kpi"><div class="label">訂單毛利</div><div class="value ${t.毛利 >= 0 ? 'good' : 'bad'}">${錢(t.毛利)}</div></div>
      </div>
      <div id="ch-box"></div>
      <div class="card" style="margin-top:16px">
        <h2>➕ 加入品項</h2>
        <div class="grid grid-3">
          <div class="field" style="position:relative"><label>商品（打貨號或品名搜尋）</label>
            <input id="oi-search" type="text" placeholder="例：LE005 或 NAC" autocomplete="off">
            <input type="hidden" id="oi-prod"><div id="oi-results" class="combo-results"></div></div>
          <div class="field"><label>數量</label><input id="oi-qty" type="number" min="1" value="1"></div>
          <div class="field"><label>成交單價（可打算式，如 1390*0.95）</label><input id="oi-price" type="text" inputmode="decimal" placeholder="選商品後自動帶售價"></div>
        </div>
        <button class="btn btn-primary" id="oi-add">加入</button>
      </div>
      <div class="card">
        <h2>🧾 訂單品項</h2>
        <div class="table-wrap"><table class="m-cards m-oitem">
          <thead><tr><th>商品</th><th class="num">數量</th><th class="num">單價</th><th class="num">小計</th><th class="num">成本</th><th class="num">毛利</th><th></th></tr></thead>
          <tbody>${rows || '<tr><td colspan="7" class="empty">尚無品項</td></tr>'}</tbody></table></div>
      </div>
      <div class="toolbar"><button class="btn" id="o-back">← 回訂單列表</button><div class="spacer"></div>
        <span class="muted" style="margin-right:6px">狀態：</span>
        ${this.訂單狀態序.map(x => `<button class="btn btn-sm ${o.狀態 === x ? 'btn-primary' : ''}" data-osetst="${x}">${this.訂單區標[x]}</button>`).join('')}
      </div>`;

    if (typeof CustHist !== 'undefined') CustHist.mountDetail(o);   // 這位客人的其他訂單／上次成交價
    document.getElementById('o-back').addEventListener('click', () => this.go('orders'));
    document.getElementById('o-edit').addEventListener('click', () => this.editOrder(id));
    document.querySelectorAll('[data-osetst]').forEach(b => b.addEventListener('click', () => {
      this._setOrderStatus(o, b.dataset.osetst); DB.存訂單(list); this.orderDetail(id);
    }));
    // 品項的數量、成交單價直接在表格內改（可打算式），改完即存；不用再「刪掉重加」
    document.querySelectorAll('.oi-edit').forEach(inp => inp.addEventListener('change', () => {
      const it = o.品項[+inp.dataset.i], f = inp.dataset.f; if (!it) return;
      const raw = inp.value.replace(/[×xX]/g, '*').replace(/[,，\s]/g, '');
      let v = NaN; if (/^[\d.+\-*/()]+$/.test(raw)) { try { v = Math.floor(Function('return (' + raw + ')')() + 1e-6); } catch (e) {} }
      if (!(v > 0)) { alert(f + '要填大於 0 的數字（或像 1390*0.95 的算式）'); inp.value = it[f]; return; }
      it[f] = v; DB.存訂單(list); this.orderDetail(id);
    }));
    document.querySelectorAll('[data-orm]').forEach(b => b.addEventListener('click', () => {
      o.品項.splice(+b.dataset.orm, 1); DB.存訂單(list); this.orderDetail(id);
    }));

    // 商品搜尋（同採購明細的操作方式：打字篩選、↑↓ Enter 選）
    const sIn = document.getElementById('oi-search'), hid = document.getElementById('oi-prod');
    const res = document.getElementById('oi-results'), priceIn = document.getElementById('oi-price');
    let act = -1;
    const items = () => [...res.querySelectorAll('.combo-item[data-code]')];
    const choose = el => {
      hid.value = el.dataset.code; sIn.value = el.dataset.code + '｜' + el.dataset.name;
      res.style.display = 'none'; act = -1;
      const p = prods.find(x => x.貨號 === el.dataset.code);
      if (p && 賣場售價(p, '711賣貨便') > 0) priceIn.value = 賣場售價(p, '711賣貨便');   // 預設帶賣貨便售價（賣貨便自己的售價），可再改
    };
    const setAct = i => { const els = items(); if (!els.length) return; act = (i + els.length) % els.length;
      els.forEach((el, k) => el.classList.toggle('active', k === act)); els[act].scrollIntoView({ block: 'nearest' }); };
    const draw = () => {
      const kw = sIn.value.trim().toLowerCase();
      if (!kw) { res.style.display = 'none'; res.innerHTML = ''; act = -1; return; }
      const hit = prods.filter(p => ((p.貨號 || '') + ' ' + (p.品牌 || '') + ' ' + (p.品名 || '') + ' ' + (p.別名 || []).join(' ')).toLowerCase().includes(kw)).slice(0, 40);
      res.innerHTML = hit.length ? hit.map(p => `<div class="combo-item" data-code="${p.貨號}" data-name="${this._esc(p.品名)}"><b>${p.貨號}</b>｜${p.品牌 ? '<span class="brandtag">' + this._esc(p.品牌) + '</span> ' : ''}${this._esc(p.品名)}${Number(p.售價) > 0 ? ' <span class="muted">' + 錢(p.售價) + '</span>' : ''}</div>`).join('')
        : '<div class="combo-item muted">找不到符合的商品</div>';
      res.style.display = 'block'; act = -1;
      items().forEach(el => el.addEventListener('click', () => choose(el)));
    };
    sIn.addEventListener('input', () => { hid.value = ''; draw(); });
    sIn.addEventListener('focus', draw);
    sIn.addEventListener('keydown', e => {
      const vis = res.style.display !== 'none';
      if (e.key === 'ArrowDown') { if (!vis) draw(); setAct(act + 1); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { if (!vis) draw(); setAct(act < 0 ? items().length - 1 : act - 1); e.preventDefault(); }
      else if (e.key === 'Enter') { const els = items(); if (vis && act >= 0 && els[act]) { choose(els[act]); e.preventDefault(); } }
      else if (e.key === 'Escape') res.style.display = 'none';
    });
    document.addEventListener('click', e => { if (e.target !== sIn && !e.target.closest('#oi-results')) res.style.display = 'none'; });

    document.getElementById('oi-add').addEventListener('click', () => {
      let 貨號 = hid.value;
      if (!貨號) { const v = sIn.value.trim(); const hit = prods.find(p => (p.貨號 || '').toLowerCase() === (v.split('｜')[0] || '').trim().toLowerCase()); if (hit) 貨號 = hit.貨號; }
      if (!貨號) { alert('請從搜尋結果點選商品'); sIn.focus(); return; }
      const 數量 = Math.max(1, Math.floor(+document.getElementById('oi-qty').value || 1));
      const raw = priceIn.value.replace(/[×xX]/g, '*').replace(/[,，\s]/g, '');
      if (!/^[\d.+\-*/()]+$/.test(raw)) { alert('請輸入成交單價（數字，或像 1390*0.95 的算式）'); priceIn.focus(); return; }
      let 單價; try { 單價 = Math.floor(Function('return (' + raw + ')')() + 1e-6); } catch (e) { 單價 = NaN; }   // 小數無條件捨去（1390*0.95 → 1320）
      if (!(單價 > 0)) { alert('成交單價算不出來，請再確認'); priceIn.focus(); return; }
      o.品項.push({ 貨號, 數量, 單價 });
      DB.存訂單(list); this.orderDetail(id);
    });
  },

  /* ================= 商品成本表 ================= */
  // 品牌篩選下拉的選項（依實際商品動態產生，含各品牌數量與未分類）
  _brandFilterOptions() {
    const list = DB.取商品();
    const counts = {};
    list.forEach(p => { const b = (p.品牌 || '').trim() || '（未分類）'; counts[b] = (counts[b]||0)+1; });
    const names = Object.keys(counts).sort((a,b) => a==='（未分類）'?1:b==='（未分類）'?-1:a.localeCompare(b));
    const opts = names.map(b => `<option value="${b}">${b}（${counts[b]}）</option>`).join('');
    return `<option value="">全部品牌（${list.length}）</option>${opts}`;
  },
  renderProducts() {
    return `
    <div class="page-head"><h1>商品成本表</h1>
      <p class="m-hide">所有品項的主檔（CC、愛屋、7-11 賣貨便 共用一份成本）。<b>各賣場售價分開</b>，用上方「CC／愛屋／7-11 賣貨便」切換要看哪個賣場；直接在表格內改售價、毛利即時更新，或勾選商品按「💲批次改價」一次漲跌（三個賣場售價各自獨立、改一個不會動到其他賣場；新商品第一次填 CC 售價時，會帶入愛屋、賣貨便＝CC 價，之後各改各的）。賣貨便毛利套「賣場設定」的 7-11 賣貨便手續費率與固定費，不分平日／活動日。毛利可切換「平日／活動日」計算；紅字＝毛利低於 200（含賠錢）。</p></div>
    <div class="hint">目前為示範資料：僅 NAC 有真實成本與售價，其餘待補。填了售價才會算毛利。</div>
    <div class="card">
      <div class="toolbar">
        <div class="seg" id="p-store" role="group" aria-label="切換賣場">
          <button class="btn" data-store="CC">CC</button><button class="btn" data-store="愛屋">愛屋</button><button class="btn" data-store="711賣貨便">7-11 賣貨便</button>
        </div>
        <input class="search" id="p-search" placeholder="搜尋貨號或品名…">
        <select id="p-brand" class="search" style="max-width:200px;flex:0 0 auto">${this._brandFilterOptions()}</select>
        <button class="btn" id="p-mode" title="切換毛利計算：平日／活動日（促銷檔期加收）"></button>
        <button class="btn" id="p-adjust" title="新制（12/11）要維持舊制毛利，各商品售價該漲多少">💰 調價建議</button>
        <button class="btn btn-primary" id="p-pushsite" style="display:none" title="把「賣貨便售價」更新到網站（網站售價＝賣貨便售價、原價＝CC／愛屋較低價）">📤 更新網站價格</button>
        <button class="btn" id="p-aycsv" title="下載愛屋改價清單（貨號、品名、愛屋舊售價、目前售價、漲價、毛利），拿去蝦皮後台改價">⬇️ 愛屋改價清單</button>
        <div class="spacer"></div>
        <button class="btn" id="p-bulk" disabled title="勾選商品後，批次漲價／降價（%、金額或打折）">💲 批次改價</button>
        <button class="btn btn-danger" id="p-delsel" disabled>🗑 刪除選取</button>
        <button class="btn btn-primary" id="p-add">➕ 新增商品</button>
      </div>
      <div id="p-bulk-panel" class="hint p-bulk" style="display:none">
        <b>💲 批次改價</b>　<span id="pb-scope"></span><br>
        <select id="pb-type">
          <option value="pct">漲跌 %</option>
          <option value="amt">漲跌 金額 NT$</option>
          <option value="off">打折（折數）</option>
        </select>
        <select id="pb-dir"><option value="up">漲</option><option value="down">降</option></select>
        <input id="pb-val" type="number" step="any" min="0" placeholder="例：6">
        <span id="pb-unit" class="muted"></span>
        <select id="pb-round" title="算出來有小數時">
          <option value="round">四捨五入到元</option>
          <option value="ceil">無條件進位</option>
          <option value="floor">無條件捨去</option>
        </select>
        <button class="btn btn-primary btn-sm" id="pb-apply" disabled>套用</button>
        <button class="btn btn-sm" id="pb-cancel">取消</button>
        <div id="pb-preview" class="muted" style="margin-top:6px"></div>
      </div>
      <div id="p-adjust-note" class="hint" style="display:none"></div>
      <div class="table-wrap"><table class="p-table m-cards m-chk m-prod">
        <thead><tr>
          <th style="width:32px"><input type="checkbox" id="p-all" title="全選（目前顯示的）"></th>
          <th>貨號</th><th>品名</th>
          <th class="num">進貨USD</th><th class="num">單件成本</th>
          <th class="num p-store-th" id="p-th-price">售價</th><th class="num p-store-th"><span class="p-col-title">毛利</span><br><small class="p-mode-tag muted" style="font-weight:normal"></small></th><th class="sticky-act"></th>
        </tr></thead>
        <tbody id="p-body"></tbody>
      </table></div>
    </div>`;
  },
  // 各賣場售價欄位名（商品物件上）：CC＝售價、愛屋＝愛屋售價、711賣貨便＝賣貨便售價
  _priceField(k) { return k === '愛屋' ? '愛屋售價' : k === '711賣貨便' ? '賣貨便售價' : '售價'; },
  _storeName(k) { return k === '711賣貨便' ? '賣貨便' : k; },
  // 設定某賣場售價（三個賣場各自獨立、不連動）；0／清空＝該賣場未定價
  _setStorePrice(p, k, v) {
    const f = this._priceField(k);
    v = Math.max(0, Math.round(Number(v) || 0));
    if (f === '售價') { p.售價 = v; return; }
    if (v > 0) p[f] = v; else delete p[f];
  },
  // 新商品第一次有 CC 售價時，愛屋／賣貨便還沒定價 → 一次帶入（愛屋＝CC 價、賣貨便＝CC 價）；已定價的不動、之後也不連動
  _fillStores(p) {
    const cc = Number(p.售價) || 0; if (!cc) return;
    if (!(Number(p.愛屋售價) > 0)) p.愛屋售價 = cc;
    if (!(Number(p.賣貨便售價) > 0)) p.賣貨便售價 = 賣貨便預設價(cc);
  },
  // 折數換成倍率：9 → 0.9、85 → 0.85、0.9 → 0.9；不合理（≥1 倍或 ≤0）回 null
  _parseDiscount(v) { v = Number(v); const f = v < 1 ? v : v < 10 ? v / 10 : v / 100; return f > 0 && f < 1 ? f : null; },
  // 指定售價下的毛利（新制、依商品現貨／預購；每件扣一次固定費）
  _up6m(p, 賣場, 新價) { const f = Number(賣場.固定費) || 0; return { 平日: 算單件(p, 賣場, 新價, {}).毛利 - f, 活動: 算單件(p, 賣場, 新價, { 是否活動日: true }).毛利 - f }; },
  _up6(售價) { return Math.ceil(Number(售價) * 1.06 - 1e-9); },
  // 調價建議模式的說明列（比較基準＋需漲價品項數）
  _adjustNote(list, 賣場) {
    let n = { CC: 0, 愛屋: 0 }, priced = 0;
    list.forEach(p => {
      if (!(Number(p.售價) > 0)) return; priced++;
      ['CC','愛屋'].forEach(k => { const a = 賣場[k] && 算賣場調價(p, k, 賣場[k]); if (a && !a.達標) n[k]++; });
    });
    const 說 = k => { const s = 賣場[k]; if (!s) return ''; const a = 算調價({進貨USD:0,重量lb:0,屬性:'現貨'}, s, 1000) || {};
      const 舊固 = 取制(s, '2000-01-01').賣場.固定費 || 0;
      return `${k}：舊 ${百分(a.舊費率)}${舊固 ? '＋$'+舊固 : ''} → 新 ${百分(a.新費率)}${s.固定費 ? '＋$'+s.固定費 : ''}`; };
    return `💰 <b>調價建議</b>（以「活動日」為基準，維持舊制毛利；現貨照算、預購再 +${百分(SPEC.超長備貨加成)}）　現貨費率 ${說('CC')}　｜　${說('愛屋')}<br>
      有售價 ${priced} 項：CC 還有 <b>${n.CC}</b> 項未達標、愛屋 <b>${n.愛屋}</b> 項未達標。毛利格內＝該賣場建議售價（該賣場目前售價已達標／還差多少），下方小字＝毛利 舊（以該賣場舊售價、舊制算）→ 新（目前售價、新制）。各賣場舊售價可在「編輯」修改。`;
  },
  afterProducts() {
    const draw = (kw='', brand='') => {
      const list = DB.取商品();
      const 賣場 = DB.取賣場();
      const 活動 = this._pMode === '活動';
      const 調價 = this._pMode === '調價';
      const body = document.getElementById('p-body');
      const note = document.getElementById('p-adjust-note');
      if (note) { note.style.display = 調價 ? '' : 'none'; if (調價) note.innerHTML = this._adjustNote(list, 賣場); }
      const rows = list.map((p,i)=>({p,i})).filter(({p}) =>
        (!kw || (p.貨號+p.品名).toLowerCase().includes(kw.toLowerCase())) &&
        (!brand || ((p.品牌||'').trim() || '（未分類）') === brand));
      if (!rows.length) { body.innerHTML = `<tr><td colspan="8" class="empty">找不到符合的商品</td></tr>`; updateSel(); return; }
      const 現賣場 = this._pStore;
      const 店 = k => 賣場[k] || (k === '711賣貨便' ? this._ordStore() : {});
      body.innerHTML = rows.map(({p,i}) => {
        const 空運費 = (Number(p.重量lb)||0)*SPEC.空運費_每磅;
        const 成本 = (Number(p.進貨USD)||0)*SPEC.匯率 + 空運費;
        const marginCell = (storeKey) => {
          const 售價 = 賣場售價(p, storeKey);
          if (!售價) return '<td class="num"><span class="muted">—</span></td>';
          if (調價 && 店(storeKey).類型 !== '簡易') {      // 賣貨便（簡易）沒有新舊制 → 調價模式照常顯示毛利
            const a = 算賣場調價(p, storeKey, 店(storeKey));
            if (!a) return '<td class="num"><span class="muted">—</span></td>';
            const up = a.達標 ? `<span class="good">✓ 已達標</span>` : `<span class="bad">還差 +${a.漲價}</span>`;
            const 舊價 = a.基準售價 !== 售價 ? `舊價${a.基準售價}・` : '';
            return `<td class="num"><b>${錢(a.建議售價)}</b> ${up}<br><small class="muted">${p.屬性 === '預購' ? '預購' : '現貨'}・${舊價}毛利 ${錢(a.舊毛利)}→${錢(a.新毛利)}</small></td>`;
          }
          // 新制費率；活動日模式加收促銷檔期費率。每件扣一次該賣場固定費（CC $65）
          const m = 算單件(p, 店(storeKey), 售價, { 是否活動日: 活動 }).毛利 - (Number(店(storeKey).固定費) || 0);
          const cls = m < 200 ? 'bad' : 'good'; // 毛利低於 200 反紅（含賠錢）
          return `<td class="num ${cls}"><b>${錢(m)}</b></td>`;
        };
        // 售價格：表格內直接改，顯示該賣場自己的售價
        const priceCell = k => {
          // 三個賣場一致：格子直接顯示該賣場「實際售價」
          const now = 賣場售價(p, k), old = k === '711賣貨便' ? 0 : 賣場舊售價(p, k);   // 賣貨便不分新舊制、不顯示舊價
          const 折 = (k === '711賣貨便' && now) ? (() => { const ref = [Number(p.售價), Number(p.愛屋售價)].filter(x => x > 0); if (!ref.length) return ''; const r = now / Math.min(...ref); return `<br><small class="muted">折數 ${(Math.round(r*1000)/100).toFixed(1).replace(/\.0$/,'')} 折（蝦皮較低價 ${Math.min(...ref)}）</small>`; })() : '';
          const hint = old && now && old !== now ? `<br><small class="muted">舊 ${old}（${now > old ? '+' : ''}${now - old}）</small>` : '';
          return `<input class="p-price" type="number" min="0" step="1" data-i="${i}" data-k="${k}" value="${now || ''}">${hint}${折}`;
        };
        const brandTag = p.品牌 ? `<span class="brandtag">${p.品牌}</span> ` : '';
        return `<tr>
          <td><input type="checkbox" class="p-chk" data-i="${i}"></td>
          <td class="nowrap"><b>${p.貨號}</b></td><td class="pname">${brandTag}${p.品名}</td>
          <td class="num">${p.進貨USD ? '$'+Number(p.進貨USD).toFixed(2) : '<span class="muted">—</span>'}</td>
          <td class="num">${錢(成本)}</td>
          <td class="num">${priceCell(現賣場)}</td>${marginCell(現賣場)}
          <td class="sticky-act"><div class="row-actions">
            <button class="btn btn-sm" data-edit="${i}">編輯</button>
            <button class="btn btn-sm btn-danger" data-del="${i}">刪</button>
          </div></td></tr>`;
      }).join('');
      body.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click',()=>this.editProduct(+b.dataset.edit)));
      body.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click',()=>{
        if (!confirm('確定刪除此商品？')) return;
        const l = DB.取商品(); l.splice(+b.dataset.del,1); DB.存商品(l); redraw();
      }));
      body.querySelectorAll('.p-chk').forEach(c => c.addEventListener('change', updateSel));
      // 表格內改售價：失焦或 Enter 即存，只改目前這個賣場（三個賣場不連動）
      body.querySelectorAll('.p-price').forEach(inp => inp.addEventListener('change', () => {
        const l = DB.取商品(), p = l[+inp.dataset.i]; if (!p) return;
        this._setStorePrice(p, inp.dataset.k, inp.value);
        if (inp.dataset.k === 'CC') this._fillStores(p);      // 新商品第一次定 CC 價 → 帶入其他賣場（已定價的不動）
        DB.存商品(l);
        const y = window.scrollY; redraw(); window.scrollTo(0, y);
        const back = document.querySelector(`.p-price[data-i="${inp.dataset.i}"][data-k="${inp.dataset.k}"]`);
        if (back) { const tr = back.closest('tr'); tr.classList.add('row-flash'); setTimeout(() => tr.classList.remove('row-flash'), 1500); }
      }));
      body.querySelectorAll('.p-price').forEach(inp => inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); }));
      if (allBox) allBox.checked = false;
      updateSel();
    };
    // 多選：更新「刪除選取」鈕的數量與可用狀態
    const updateSel = () => {
      const n = document.querySelectorAll('.p-chk:checked').length;
      if (delBtn) { delBtn.disabled = !n; delBtn.textContent = n ? `🗑 刪除選取（${n}）` : '🗑 刪除選取'; }
      if (bulkBtn) { bulkBtn.disabled = !n; bulkBtn.textContent = n ? `💲 批次改價（${n}）` : '💲 批次改價'; }
      if (!n && bulkPanel) bulkPanel.style.display = 'none';
      if (typeof bulkPreview === 'function' && bulkPanel && bulkPanel.style.display !== 'none') bulkPreview();
    };
    const bulkBtn = document.getElementById('p-bulk'), bulkPanel = document.getElementById('p-bulk-panel');
    const search = document.getElementById('p-search');
    const brandSel = document.getElementById('p-brand');
    const allBox = document.getElementById('p-all');
    const delBtn = document.getElementById('p-delsel');
    const redraw = () => draw(search.value, brandSel.value);
    // 平日／活動日切換（記在 App._pMode 與 localStorage，換頁、編輯回來、重整都保留）
    const modeBtn = document.getElementById('p-mode');
    if (!this._pMode) this._pMode = localStorage.getItem('p-mode') || '平日';
    const adjBtn = document.getElementById('p-adjust');
    const paintMode = () => {
      if (this._pMode === '漲6') this._pMode = '平日';   // 舊的「愛屋 +6%」模式已移除
      const 活 = this._pMode === '活動', 調 = this._pMode === '調價';
      modeBtn.textContent = 活 ? `🎉 活動日（+${百分(SPEC.活動日加成)}）` : '📅 平日';
      modeBtn.className = 活 ? 'btn btn-primary' : 'btn';
      adjBtn.className = 調 ? 'btn btn-primary' : 'btn';
      // 賣場切換鈕：一次只顯示一個賣場的售價／毛利。賣貨便（簡易賣場）不分平日／活動日、沒有調價建議
      const k = this._pStore, 簡 = k === '711賣貨便', 名 = this._storeName(k);
      storeBox.querySelectorAll('[data-store]').forEach(b => b.className = 'btn' + (b.dataset.store === k ? ' btn-primary' : ''));
      modeBtn.disabled = 簡; adjBtn.disabled = 簡;
      document.getElementById('p-aycsv').style.display = k === '愛屋' ? '' : 'none';
      document.getElementById('p-pushsite').style.display = k === '711賣貨便' ? '' : 'none';
      const cls = { CC: 'p-store-cc', 愛屋: 'p-store-ay', '711賣貨便': 'p-store-711' }[k];
      document.querySelectorAll('.p-store-th').forEach(th => th.className = 'num p-store-th ' + cls);
      document.getElementById('p-th-price').textContent = 名 + ' 售價';
      document.querySelectorAll('.p-col-title').forEach(t => t.textContent = 名 + (調 && !簡 ? ' 建議售價' : ' 毛利'));
      document.querySelectorAll('.p-mode-tag').forEach(t => t.textContent = 簡 ? '無手續費・不分活動日' : (調 ? '新制 活動日' : (活 ? '活動日' : '平日')));
    };
    const setMode = m => { this._pMode = m; localStorage.setItem('p-mode', m); paintMode(); redraw(); };
    // 賣場切換（記在 App._pStore 與 localStorage）
    const storeBox = document.getElementById('p-store');
    if (!this._pStore) this._pStore = localStorage.getItem('p-store') || 'CC';
    storeBox.querySelectorAll('[data-store]').forEach(b => b.addEventListener('click', () => {
      this._pStore = b.dataset.store; localStorage.setItem('p-store', this._pStore);
      paintMode(); redraw(); if (bulkPanel.style.display !== 'none') bulkPreview();
    }));

    // ---- 批次改價：勾選的商品，以目前賣場的售價為基準，漲跌 %／漲跌金額／打折 ----
    const pbType = document.getElementById('pb-type'), pbDir = document.getElementById('pb-dir'), pbVal = document.getElementById('pb-val');
    const pbRound = document.getElementById('pb-round'), pbApply = document.getElementById('pb-apply'), pbPrev = document.getElementById('pb-preview');
    const pickedIdx = () => [...document.querySelectorAll('.p-chk:checked')].map(c => +c.dataset.i);
    // 回傳 新價計算函式；輸入不合法回 null
    const bulkFn = () => {
      const v = Number(pbVal.value), t = pbType.value, up = pbDir.value === 'up';
      if (!(v > 0)) return null;
      const r = Math[pbRound.value] || Math.round;
      const fix = x => r(x - (pbRound.value === 'ceil' ? 1e-9 : pbRound.value === 'floor' ? -1e-9 : 0));
      if (t === 'pct') return x => fix(x * (1 + (up ? v : -v) / 100));
      if (t === 'amt') return x => fix(x + (up ? v : -v));
      const f = this._parseDiscount(v); if (!f) return null;   // 9 → 0.9、85 → 0.85、0.9 → 0.9
      return x => fix(x * f);
    };
    var bulkPreview = () => {
      const t = pbType.value;
      pbDir.style.display = t === 'off' ? 'none' : '';
      pbVal.placeholder = t === 'pct' ? '例：6' : t === 'amt' ? '例：50' : '例：9（＝9 折）';
      document.getElementById('pb-unit').textContent = t === 'pct' ? '%' : t === 'amt' ? '元' : '折';
      const k = this._pStore, 名 = this._storeName(k), list = DB.取商品(), idxs = pickedIdx();
      const f = bulkFn();
      document.getElementById('pb-scope').textContent = `改「${名}」售價，已選 ${idxs.length} 項`
        + '（只改這個賣場，其他賣場不動）';
      if (!f) { pbPrev.textContent = t === 'off' ? '請輸入折數，例：9＝9 折、85＝85 折' : '請輸入數值'; pbApply.disabled = true; return; }
      const ch = idxs.map(i => list[i]).filter(Boolean).map(p => { const 舊 = 賣場售價(p, k); return { p, 舊, 新: 舊 ? Math.max(0, f(舊)) : 0 }; });
      const ok = ch.filter(c => c.舊 > 0), skip = ch.length - ok.length;
      pbPrev.innerHTML = ok.length
        ? `預覽：${ok.slice(0, 5).map(c => `${c.p.貨號} ${c.舊}→<b>${c.新}</b>`).join('、')}${ok.length > 5 ? ` …共 ${ok.length} 項` : ''}`
          + (skip ? `（${skip} 項沒有售價，略過）` : '')
        : '選取的商品都沒有售價，無法改價';
      pbApply.disabled = !ok.length;
    };
    bulkBtn.addEventListener('click', () => {
      bulkPanel.style.display = bulkPanel.style.display === 'none' ? '' : 'none';
      if (bulkPanel.style.display !== 'none') { bulkPreview(); pbVal.focus(); }
    });
    [pbType, pbDir, pbRound].forEach(el => el.addEventListener('change', bulkPreview));
    pbVal.addEventListener('input', bulkPreview);
    pbVal.addEventListener('keydown', e => { if (e.key === 'Enter' && !pbApply.disabled) pbApply.click(); });
    document.getElementById('pb-cancel').addEventListener('click', () => { bulkPanel.style.display = 'none'; });
    pbApply.addEventListener('click', () => {
      const f = bulkFn(); if (!f) return;
      const k = this._pStore, fld = this._priceField(k), l = DB.取商品(), idxs = pickedIdx();
      const ok = idxs.filter(i => l[i] && 賣場售價(l[i], k) > 0);
      if (!ok.length) return;
      if (!confirm(`確定把選取的 ${ok.length} 個商品「${this._storeName(k)}」售價批次修改？\n（${pbPrev.textContent.replace(/^預覽：/, '')}）`)) return;
      ok.forEach(i => { const nv = Math.max(0, f(賣場售價(l[i], k))); this._setStorePrice(l[i], k, nv); });
      DB.存商品(l);
      bulkPanel.style.display = 'none'; pbVal.value = '';
      const y = window.scrollY; redraw(); window.scrollTo(0, y);
      ok.forEach(i => { const c = document.querySelector(`.p-chk[data-i="${i}"]`); if (c) { const tr = c.closest('tr'); tr.classList.add('row-flash'); setTimeout(() => tr.classList.remove('row-flash'), 1500); } });
    });
    modeBtn.addEventListener('click', () => setMode(this._pMode === '活動' ? '平日' : '活動'));
    adjBtn.addEventListener('click', () => setMode(this._pMode === '調價' ? '平日' : '調價'));
    document.getElementById('p-pushsite').addEventListener('click', () => WebOrders.pushPrices());
    document.getElementById('p-aycsv').addEventListener('click', () => {
      const 愛 = DB.取賣場()['愛屋'];
      const rows = DB.取商品().filter(p => 賣場售價(p, '愛屋') > 0).map(p => { const 新 = 賣場售價(p, '愛屋'), 舊 = 賣場舊售價(p, '愛屋') || 新, m = this._up6m(p, 愛, 新);
        return [p.貨號, p.品名, 舊, 新, 新 - 舊, Math.round(m.平日), Math.round(m.活動)].map(v => '"' + String(v).replace(/"/g, '""') + '"').join(','); });
      const csv = '\ufeff貨號,品名,愛屋舊售價,愛屋新售價,漲價,平日毛利,活動日毛利\n' + rows.join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = '愛屋改價清單.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    paintMode();
    search.addEventListener('input', redraw);
    brandSel.addEventListener('change', redraw);
    // 全選：勾選目前顯示的所有列
    allBox.addEventListener('change', () => {
      document.querySelectorAll('.p-chk').forEach(c => c.checked = allBox.checked);
      updateSel();
    });
    // 刪除選取：一次刪掉所有勾選的（依索引由大到小刪，避免位移）
    delBtn.addEventListener('click', () => {
      const idxs = [...document.querySelectorAll('.p-chk:checked')].map(c => +c.dataset.i);
      if (!idxs.length) return;
      if (!confirm(`確定刪除選取的 ${idxs.length} 個商品？此動作無法復原。`)) return;
      const l = DB.取商品();
      idxs.sort((a,b) => b-a).forEach(i => l.splice(i,1));
      DB.存商品(l);
      redraw();
    });
    document.getElementById('p-add').addEventListener('click', () => this.editProduct(-1));
    // 還原上次的檢視（編輯商品後回來，保留搜尋字／品牌篩選／捲動位置）
    if (this._pView) {
      search.value = this._pView.kw || '';
      brandSel.value = this._pView.brand || '';
    }
    draw(search.value, brandSel.value);
    if (this._pView) {
      // go() 最後會 scrollTo(0,0)，所以等它跑完（下一個 frame）再捲回原位，並讓剛編輯的那列閃一下
      const v = this._pView; this._pView = null;
      setTimeout(() => {
        window.scrollTo(0, v.scroll || 0);
        if (v.edited >= 0) {
          const chk = document.querySelector(`.p-chk[data-i="${v.edited}"]`);
          const tr = chk && chk.closest('tr');
          if (tr) {
            const r = tr.getBoundingClientRect();
            if (r.top < 0 || r.bottom > window.innerHeight) tr.scrollIntoView({ block: 'center' }); // 不在畫面內才捲過去
            tr.style.transition = 'background 1.5s'; tr.style.background = '#ffe8d6';
            setTimeout(() => { tr.style.background = ''; }, 1500);
          }
        }
      }, 0);
    }
  },
  editProduct(idx) {
    // 進編輯前記住目前清單的搜尋／篩選／捲動，儲存後回來才停在原處
    const _s = document.getElementById('p-search'), _b = document.getElementById('p-brand');
    if (_s && _b) this._pView = { kw: _s.value, brand: _b.value, scroll: window.scrollY, edited: idx };
    const list = DB.取商品();
    const p = idx>=0 ? list[idx] : { 貨號:'', 品名:'', 進貨USD:0, 重量lb:0, 屬性:'預購', 品牌:'', LEItem:'', 售價:0 };
    const g = (label,val,attr) => `<div class="field"><label>${label}</label><input id="e-${attr}" value="${val}"></div>`;
    // 品牌下拉：內建清單 + 目前值（若不在清單）+ 其他自訂
    const brandList = 品牌選項.slice();
    if (p.品牌 && brandList.indexOf(p.品牌) < 0) brandList.unshift(p.品牌);
    const brandOpts = brandList.map(b => `<option ${p.品牌===b?'selected':''}>${b}</option>`).join('');
    const html = `
      <div class="page-head"><h1>${idx>=0?'編輯商品':'新增商品'}</h1></div>
      <div class="card" style="max-width:560px">
        ${g('貨號', p.貨號, '貨號')}
        <div class="field"><label>品牌</label>
          <select id="e-品牌">
            <option value="">— 選擇品牌 —</option>
            ${brandOpts}
            <option value="__new__">➕ 其他（自訂）</option>
          </select></div>
        ${g('品名', p.品名, '品名')}
        <div class="grid grid-2">
          ${g('進貨成本 USD', p.進貨USD, '進貨USD')}
          ${g('重量 lb', p.重量lb, '重量lb')}
        </div>
        <div class="field"><label>屬性</label>
          <select id="e-屬性">
            <option ${p.屬性==='現貨'?'selected':''}>現貨</option>
            <option ${p.屬性==='預購'?'selected':''}>預購</option>
          </select></div>
        <div class="grid grid-2">
          ${g('CC 售價 NT$（填了才算毛利）', p.售價||0, '售價')}
          ${g('CC 舊售價 NT$（12/11 新制前的售價，調價建議以此算舊毛利；空白＝用目前售價）', p.舊售價||'', '舊售價')}
          ${g('愛屋 售價 NT$（留空＝帶入 CC 價）', 賣場售價(p, '愛屋')||'', '愛屋售價')}
          ${g('愛屋 舊售價 NT$（空白＝跟 CC 舊售價相同）', p.愛屋舊售價||'', '愛屋舊售價')}
          ${g('7-11 賣貨便 售價 NT$（留空＝帶入 CC 價）', 賣場售價(p, '711賣貨便')||'', '賣貨便售價')}
        </div>
        ${g('LE Item#（選填）', p.LEItem||'', 'LEItem')}
        <div class="toolbar" style="margin-top:8px">
          <button class="btn btn-primary" id="e-save">儲存</button>
          <button class="btn" id="e-cancel">取消</button>
        </div>
      </div>`;
    document.getElementById('content').innerHTML = html;
    window.scrollTo(0, 0); // 編輯表單從頂端開始（返回清單時再捲回原位）
    // 品牌選「其他」→ 即時輸入自訂品牌
    const brandSel = document.getElementById('e-品牌');
    brandSel.addEventListener('change', () => {
      if (brandSel.value === '__new__') {
        const nb = (prompt('輸入品牌名稱：') || '').trim();
        if (!nb) { brandSel.value = ''; return; }
        const o = document.createElement('option');
        o.value = nb; o.textContent = nb; o.selected = true;
        brandSel.insertBefore(o, brandSel.firstChild);
      }
    });
    document.getElementById('e-cancel').addEventListener('click',()=>this.go('products'));
    document.getElementById('e-save').addEventListener('click',()=>{
      const v = id => document.getElementById('e-'+id).value;
      const 品牌 = brandSel.value === '__new__' ? '' : brandSel.value;
      const obj = { 貨號:v('貨號').trim(), 品名:v('品名').trim(), 品牌,
        進貨USD:+v('進貨USD')||0, 重量lb:+v('重量lb')||0, 屬性:v('屬性'),
        售價:+v('售價')||0, 舊售價:+v('舊售價')||0, LEItem:v('LEItem').trim(), 別名:(idx>=0?(list[idx].別名||[]):[]) };
      // 三個賣場售價各自獨立；愛屋／賣貨便留空且有 CC 價 → 一次帶入（愛屋＝CC、賣貨便＝CC）
      this._setStorePrice(obj, '愛屋', v('愛屋售價'));
      this._setStorePrice(obj, '711賣貨便', v('賣貨便售價'));
      this._fillStores(obj);
      if (+v('愛屋舊售價') > 0) obj.愛屋舊售價 = +v('愛屋舊售價');
      if (!obj.貨號 || !obj.品名) return alert('貨號與品名必填');
      const l = DB.取商品();
      if (idx>=0) l[idx]=obj; else l.push(obj);
      DB.存商品(l); this.go('products');
    });
  },

  /* ================= 賣場設定 ================= */
  renderStores() {
    const 賣場 = DB.取賣場();
    const cards = Object.keys(賣場).map(k => {
      const s = 賣場[k];
      if (s.類型 === '簡易') {
        return `<div class="card">
          <h2>🏪 ${s.名稱} <span class="brandtag">簡易</span></h2>
          <div class="grid grid-2">
            <div class="field"><label>手續費率（例 0.03＝3%；不收填 0）</label><input id="s-${k}-手續費率" type="number" step="0.001" value="${s.手續費率||0}"></div>
            <div class="field"><label>每筆固定費（NT$）</label><input id="s-${k}-固定費" type="number" value="${s.固定費||0}"></div>
          </div>
          <div class="muted">毛利 = 售價 − 成本 − 售價×手續費率 − 固定費（不套蝦皮那套費用、無預購/活動日加成）</div>
        </div>`;
      }
      const base = 基礎手續費率(s);
      return `<div class="card">
        <h2>🏪 ${s.名稱}</h2>
        <div class="grid grid-2">
          <div class="field"><label>基本服務費（成交手續費＋免運方案%）</label><input id="s-${k}-基本" type="number" step="0.001" value="${s.基本}"></div>
          <div class="field"><label>金流與系統</label><input id="s-${k}-金流" type="number" step="0.001" value="${s.金流}"></div>
          <div class="field"><label>營業稅</label><input id="s-${k}-稅" type="number" step="0.001" value="${s.稅}"></div>
          <div class="field"><label>每筆固定費（NT$）</label><input id="s-${k}-固定費" type="number" value="${s.固定費}"></div>
        </div>
        <div class="muted">基礎手續費率 = 基本+金流+稅 = <b>${百分(base)}</b>（另：預購 +${百分(SPEC.超長備貨加成)}、活動日 +${百分(SPEC.活動日加成)}）
          ${s.舊制 ? `<br>📅 ${SPEC.新制生效日} 前成立的訂單用舊制：基本 ${百分(s.舊制.基本)}、固定費 ${錢(s.舊制.固定費)}、活動日 +${百分(SPEC.舊制活動日加成)}` : ''}</div>
      </div>`;
    }).join('');
    return `
      <div class="page-head"><h1>賣場設定</h1><p>兩個賣場的費率參數。用小數輸入，例如 6% 填 0.06。</p></div>
      ${cards}
      <div class="card" id="promo-card">${this._promoCard()}</div>
      <div class="card">
        <h2>🌐 共用參數</h2>
        <div class="grid grid-2">
          <div class="field"><label>美金匯率（1 USD = ? NT$，浮動可隨時改）</label><input id="s-匯率" type="number" step="0.01" value="${SPEC.匯率}"></div>
          <div class="field"><label>空運費（每磅 NT$）</label><input id="s-空運費" type="number" step="1" value="${SPEC.空運費_每磅}"></div>
        </div>
        <div class="muted">改匯率後，所有商品的成本與毛利會即時重算。另：預購加成 <b>+${百分(SPEC.超長備貨加成)}</b>、活動日加成 <b>+${百分(SPEC.活動日加成)}</b>（${SPEC.新制生效日} 起新制；活動日共 ${DB.取活動日().length} 天）。</div>
      </div>
      <div class="toolbar"><button class="btn btn-primary" id="s-save">儲存設定</button></div>`;
  },
  // 活動日表（賣場設定頁）：依月份列出、標示營業／關店、下一個活動日；點日期切換營業／關店，× 刪除，可新增日期。
  _promoCard() {
    const d0 = new Date();
    const 今天 = `${d0.getFullYear()}-${String(d0.getMonth()+1).padStart(2,'0')}-${String(d0.getDate()).padStart(2,'0')}`;
    const 清單 = DB.取活動日().slice().sort();
    const 營 = DB.取營業活動日();
    const 週 = '日一二三四五六';
    const md = d => { const [y,m,dd] = d.split('-').map(Number); return { y, m, d: dd, w: 週[new Date(y, m-1, dd).getDay()] }; };
    const 未來 = 清單.filter(d => d >= 今天), 過去 = 清單.filter(d => d < 今天);
    const 下一個 = 未來[0];
    const chip = d => {
      const t = md(d), 過 = d < 今天, 開 = 營.indexOf(d) !== -1;
      const 加成 = d < SPEC.新制生效日 ? SPEC.舊制活動日加成 : SPEC.活動日加成;
      const cls = 過 ? 'past' : (開 ? 'open' : 'closed');
      const tag = 過 ? (開 ? '有營業' : '已過') : (開 ? '營業' : '關店');
      return `<span class="promo-chip ${cls}${d === 下一個 ? ' next' : ''}">
        <button class="promo-day" data-d="${d}" title="點一下切換 營業／關店｜手續費 +${百分(加成)}">${t.m}/${t.d}<small>（${t.w}）</small><b>${tag}</b></button><button class="promo-del" data-del="${d}" title="刪除這個活動日">×</button></span>`;
    };
    const 分月 = list => {
      const g = {};
      list.forEach(d => { const k = d.slice(0, 7); (g[k] = g[k] || []).push(d); });
      return Object.keys(g).map(k => `<div class="promo-month"><div class="promo-mlabel">${+k.slice(0,4)}/${+k.slice(5)}<small>${k + '-31' < SPEC.新制生效日 ? '+' + 百分(SPEC.舊制活動日加成) : (k + '-01' >= SPEC.新制生效日 ? '+' + 百分(SPEC.活動日加成) : '')}</small></div><div class="promo-chips">${g[k].map(chip).join('')}</div></div>`).join('');
    };
    let 摘要 = '目前沒有未來的活動日，請在下方新增。';
    if (下一個) {
      const t = md(下一個), 天 = Math.round((new Date(下一個) - new Date(今天)) / 864e5);
      const 開 = 營.indexOf(下一個) !== -1;
      摘要 = `下一個活動日：<b>${t.m}/${t.d}（${t.w}）</b>${天 === 0 ? '就是今天' : `，還有 ${天} 天`}　→　<b class="${開 ? 'good' : 'bad'}">${開 ? '照常營業' : '關店（前一晚開休假模式）'}</b>
        <br>未來共 ${未來.length} 天：營業 ${未來.filter(d => 營.indexOf(d) !== -1).length} 天、關店 ${未來.filter(d => 營.indexOf(d) === -1).length} 天　｜　最後一天 ${md(未來[未來.length-1]).m}/${md(未來[未來.length-1]).d}${未來[未來.length-1].slice(0,4) !== 今天.slice(0,4) ? `（${未來[未來.length-1].slice(0,4)}）` : ''}`;
    }
    return `<h2>📅 蝦皮活動日</h2>
      <div class="hint" style="margin-bottom:12px">${摘要}</div>
      ${分月(未來) || ''}
      ${過去.length ? `<details class="promo-pastbox"><summary>過去的活動日（${過去.length} 天）</summary>${分月(過去)}</details>` : ''}
      <div class="toolbar" style="margin-top:12px">
        <input type="date" id="promo-add" style="max-width:180px">
        <button class="btn" id="promo-add-btn">＋ 新增活動日</button>
      </div>
      <div class="muted">點日期可切換「營業／關店」（只是提醒標記，不影響費用計算）。${SPEC.新制生效日} 起活動日手續費 +${百分(SPEC.活動日加成)}，之前 +${百分(SPEC.舊制活動日加成)}。蝦皮公布新檔期後在這裡新增。</div>`;
  },
  _bindPromo() {
    const box = document.getElementById('promo-card');
    if (!box) return;
    const redraw = () => { box.innerHTML = this._promoCard(); this._bindPromo(); };
    box.querySelectorAll('.promo-day').forEach(b => b.addEventListener('click', () => {
      const d = b.dataset.d, 營 = DB.取營業活動日().slice(), i = 營.indexOf(d);
      if (i === -1) 營.push(d); else 營.splice(i, 1);
      DB.存營業活動日(營.sort()); redraw();
    }));
    box.querySelectorAll('.promo-del').forEach(b => b.addEventListener('click', () => {
      const d = b.dataset.del;
      if (!confirm(`刪除活動日 ${d}？\n（刪除後這天的訂單不再加收活動日手續費）`)) return;
      DB.存活動日(DB.取活動日().filter(x => x !== d));
      const 營 = DB.取營業活動日();
      if (營.indexOf(d) !== -1) DB.存營業活動日(營.filter(x => x !== d));
      redraw();
    }));
    document.getElementById('promo-add-btn').addEventListener('click', () => {
      const d = document.getElementById('promo-add').value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return alert('請先選日期');
      const l = DB.取活動日();
      if (l.indexOf(d) !== -1) return alert('這天已經是活動日');
      DB.存活動日(l.concat(d).sort());
      const 營 = DB.取營業活動日();                       // 新增的活動日預設「營業」（點一下可改關店）
      if (營.indexOf(d) === -1) DB.存營業活動日(營.concat(d).sort());
      redraw();
    });
  },
  afterStores() {
    this._bindPromo();
    document.getElementById('s-save').addEventListener('click',()=>{
      const 賣場 = DB.取賣場();
      Object.keys(賣場).forEach(k=>{
        const fields = 賣場[k].類型 === '簡易' ? ['手續費率','固定費'] : ['基本','金流','稅','固定費'];
        fields.forEach(f=>{
          const el = document.getElementById(`s-${k}-${f}`);
          if (el) 賣場[k][f] = +el.value || 0;
        });
      });
      DB.存賣場(賣場);
      // 共用參數：美金匯率／空運費
      DB.存參數({ 匯率: +document.getElementById('s-匯率').value,
                  空運費_每磅: +document.getElementById('s-空運費').value });
      alert('已儲存'); this.go('stores');
    });
  },

  /* ================= 資料（匯出/匯入/重置） ================= */
  renderData() {
    const url = Cloud.url;
    return `
      <div class="page-head"><h1>資料 / 雲端同步</h1><p>設定雲端後，手機、電腦、國外都會看到同一份資料。沒設定時資料只存在這台裝置。</p></div>
      <div class="card">
        <h2>☁️ 雲端同步</h2>
        <p class="muted" style="margin-bottom:10px">貼上你的 Google Apps Script 網址（安裝步驟見「雲端同步_安裝說明.md」）。設定後任何裝置貼同一組網址即可同步。</p>
        <div class="field"><label>雲端網址（Apps Script Web App URL）</label>
          <input id="cloud-url" value="${url}" placeholder="https://script.google.com/macros/s/.../exec"></div>
        <div class="field"><label>🔐 雲端金鑰（只存在這台裝置；雲端資料有客人個資，沒有金鑰讀不到）</label>
          <input id="cloud-key" type="password" value="${this._esc(Cloud.key)}" placeholder="貼上雲端金鑰" autocomplete="off"></div>
        <div class="toolbar">
          <button class="btn btn-primary" id="cloud-save">儲存並連線</button>
          <button class="btn" id="cloud-test">測試連線</button>
          <button class="btn" id="cloud-link" title="新裝置開這個連結就自動連線，不用再貼網址">📋 複製一鍵連線連結</button>
          <button class="btn btn-danger" id="cloud-off">關閉雲端</button>
          <span class="spacer"></span>
          <span class="muted" id="cloud-state"></span>
        </div>
      </div>
      <div class="card">
        <h2>🛟 從雲端備份還原</h2>
        <p class="muted" style="margin-bottom:10px">雲端每次存檔前會自動留一份備份。萬一資料被誤蓋，點下面任一版本即可救回——<b>手機也能操作</b>。還原前系統會先把「現在的版本」也備份起來，所以還原後還能反悔。</p>
        <div class="toolbar" style="margin-bottom:10px"><button class="btn" id="bk-load">🔄 查看雲端備份</button><span class="muted" id="bk-state"></span></div>
        <div id="bk-list"></div>
      </div>
      ${typeof CC商品目錄 !== 'undefined' ? `
      <div class="card">
        <h2>📥 匯入 CC 商品目錄</h2>
        <p class="muted" style="margin-bottom:10px">從「商品成本-CC」試算表一次帶進 <b>${CC商品目錄.length}</b> 個品項（貨號／品名／進貨USD／售價／重量／品牌）。<b>以貨號為鍵合併，不會覆蓋你已有的商品</b>，只補進缺的。缺的資料（成本、售價等）可日後手動補。</p>
        <p class="muted" style="margin-bottom:10px">⚠️ 若有用雲端，請先確認左下角已顯示「☁️ 已連線」再匯入，匯入後會自動同步回雲端。</p>
        <div class="toolbar"><button class="btn btn-primary" id="d-catalog">匯入 CC 商品目錄</button></div>
      </div>` : ''}
      <div class="card">
        <h2>⬇️ 匯出備份</h2>
        <p class="muted" style="margin-bottom:10px">把所有商品與設定存成一段文字，貼到別的裝置匯入。</p>
        <textarea id="d-out" style="width:100%;height:160px;font-family:monospace;font-size:12px" readonly></textarea>
        <div class="toolbar" style="margin-top:10px"><button class="btn" id="d-copy">複製</button></div>
      </div>
      <div class="card">
        <h2>⬆️ 匯入 / 還原</h2>
        <textarea id="d-in" style="width:100%;height:120px;font-family:monospace;font-size:12px" placeholder="貼上備份文字…"></textarea>
        <div class="toolbar" style="margin-top:10px">
          <button class="btn btn-primary" id="d-import">匯入</button>
          <button class="btn btn-danger" id="d-reset">全部重置為預設</button>
        </div>
      </div>`;
  },
  afterData() {
    const state = document.getElementById('cloud-state');
    document.getElementById('cloud-save').addEventListener('click', async () => {
      Cloud.url = document.getElementById('cloud-url').value;
      Cloud.key = document.getElementById('cloud-key').value;
      if (!Cloud.enabled()) { state.textContent = '請先填網址'; return; }
      state.textContent = '連線中…';
      await Cloud.syncIn(); this.updateCloudBadge();
      state.textContent = Cloud.status === 'ok' ? '✅ 已連線並同步' : Cloud.needKey ? '🔐 金鑰不對，請重新貼上' : '⚠️ 連線失敗，請確認網址';
      if (Cloud.status === 'ok') this.go('calc');
    });
    document.getElementById('cloud-test').addEventListener('click', async () => {
      const u = document.getElementById('cloud-url').value.trim();
      if (!u) { state.textContent = '請先填網址'; return; }
      Cloud.key = document.getElementById('cloud-key').value;
      state.textContent = '測試中…';
      state.textContent = (await Cloud.test(u)) ? '✅ 連線成功' : '⚠️ 連不上，請確認網址與部署權限';
    });
    document.getElementById('cloud-link').addEventListener('click', async () => {
      const u = (Cloud.url || document.getElementById('cloud-url').value).trim();
      if (!u) { state.textContent = '請先填網址'; return; }
      const wk = (localStorage.getItem('shopee_web_key') || '').trim();
      const link = location.origin + location.pathname + '?cloud=' + encodeURIComponent(u)
        + (Cloud.key ? '&ck=' + encodeURIComponent(Cloud.key) : '') + (wk ? '&wk=' + encodeURIComponent(wk) : '');
      try { await navigator.clipboard.writeText(link); state.textContent = '✅ 已複製，新裝置貼到網址列開啟一次即可（此連結含雲端金鑰，請勿公開分享）'; }
      catch (e) { prompt('複製這個連結：', link); }
    });
    document.getElementById('cloud-off').addEventListener('click', () => {
      Cloud.url = ''; Cloud.status = 'off'; this.updateCloudBadge();
      state.textContent = '已關閉雲端，改用本機資料';
    });
    // ---- 雲端備份還原 ----
    const bkState = document.getElementById('bk-state');
    const bkList = document.getElementById('bk-list');
    const loadBk = async () => {
      if (!Cloud.enabled()) { bkState.textContent = '請先設定並連線雲端'; return; }
      bkState.textContent = '讀取中…'; bkList.innerHTML = '';
      const list = await Cloud.listBackups();
      bkState.textContent = '';
      if (!list.length) { bkList.innerHTML = '<p class="muted">目前沒有備份（後端更新後、下次存檔起才會開始留備份）。</p>'; return; }
      bkList.innerHTML = `<div class="table-wrap"><table><thead><tr><th>備份時間</th><th>商品</th><th>採購</th><th></th></tr></thead><tbody>${
        list.map(b => `<tr><td>${this.fmtTime(b.time)}</td><td>${b.商品}</td><td>${b.採購}</td>
          <td><button class="btn btn-sm bk-restore" data-id="${b.id}" data-t="${this.fmtTime(b.time)}" data-n="${b.商品}">還原這版</button></td></tr>`).join('')
      }</tbody></table></div>`;
      bkList.querySelectorAll('.bk-restore').forEach(btn => btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        if (!confirm(`確定還原「${btn.dataset.t}」這一版（${btn.dataset.n} 個商品）？\n現在的版本會先自動備份，還原後仍可反悔。`)) return;
        btn.textContent = '還原中…'; btn.disabled = true;
        try {
          const n = await Cloud.restoreBackup(id);
          this.updateCloudBadge();
          alert(`✅ 已還原：${n} 個商品。`);
          this.go('products');
        } catch (e) { alert('還原失敗：' + e.message); btn.textContent = '還原這版'; btn.disabled = false; }
      }));
    };
    document.getElementById('bk-load').addEventListener('click', loadBk);
    const catBtn = document.getElementById('d-catalog');
    if (catBtn) catBtn.addEventListener('click', () => {
      if (typeof CC商品目錄 === 'undefined') { alert('目錄檔未載入，請重新整理頁面'); return; }
      const list = DB.取商品();
      // 只跟「現有商品」比對去重（凍結快照）：既有的保留，表內不同品項全帶進來。
      // 用貨號＋品名雙鍵，避免重複點擊時重覆匯入。
      const codes = new Set(list.map(p => p.貨號).filter(Boolean));
      const names = new Set(list.map(p => (p.品名 || '').trim()));
      let added = 0, skipped = 0;
      CC商品目錄.forEach(c => {
        const dup = (c.貨號 && codes.has(c.貨號)) || names.has((c.品名 || '').trim());
        if (dup) { skipped++; return; }
        list.push({ 貨號: c.貨號 || '', 品名: c.品名, 進貨USD: c.進貨USD || 0,
          重量lb: c.重量lb || 0, 屬性: c.屬性 || '預購', 品牌: c.品牌 || '',
          售價: c.售價 || 0, 別名: [] });
        this._fillStores(list[list.length - 1]);   // 帶入愛屋／賣貨便初始售價
        added++;
      });
      if (!confirm(`將新增 ${added} 個商品（略過已存在 ${skipped} 個）。確定匯入？`)) return;
      DB.存商品(list);
      alert(`✅ 匯入完成：新增 ${added} 項，略過已存在 ${skipped} 項。` +
            (Cloud.enabled() ? '\n已同步回雲端。' : '\n（目前未連雲端，資料存在本機）'));
      this.go('products');
    });
    document.getElementById('d-out').value = DB.匯出();
    document.getElementById('d-copy').addEventListener('click',()=>{
      navigator.clipboard.writeText(DB.匯出()).then(()=>alert('已複製'));
    });
    document.getElementById('d-import').addEventListener('click',()=>{
      try { DB.匯入(document.getElementById('d-in').value); alert('匯入成功'); this.go('calc'); }
      catch(e){ alert('格式錯誤，無法匯入'); }
    });
    document.getElementById('d-reset').addEventListener('click',()=>{
      if (!confirm('確定清空並還原成預設資料？此動作無法復原。')) return;
      DB.重置(); alert('已重置'); this.go('calc');
    });
  },
};

document.addEventListener('DOMContentLoaded', () => App.start());
