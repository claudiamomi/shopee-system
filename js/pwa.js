/* ============================================================
 * pwa.js — 主畫面 App：離線唯讀、有新版提示、註冊 sw.js
 * 離線時只能看、不能存：離線改的東西之後和雲端合併，容易蓋掉正確資料。
 * ============================================================ */
const Net = {
  LASTKEY: 'shopee_last_sync',
  fail: false,          // 這次開啟後連不上雲端（手機顯示有網路、實際上不通）

  // 現在是否鎖住不能存（雲端關閉＝純本機使用，不鎖）
  locked() {
    if (typeof Cloud === 'undefined' || !Cloud.enabled()) return false;
    return !navigator.onLine || (this.fail && !Cloud.synced);
  },
  // 存檔前的關卡：鎖住就提示並中斷，後面的「已儲存」不會出現，表單打的字會留著
  guard() {
    if (!this.locked()) return;
    this._undo();
    this.toast('離線中，這次沒有存檔。連上網路後再改一次。');
    const e = new Error('離線中，這次沒有存檔'); e.offline = true; throw e;
  },

  onFail() { this.fail = true; this.paint(); if (this._failed) this._failed(); },
  waitFail() { return new Promise(r => { this._failed = r; }); },
  markSync() { this.fail = false; try { localStorage.setItem(this.LASTKEY, Date.now()); } catch (e) {} },
  lastText() {
    const t = Number(localStorage.getItem(this.LASTKEY)); if (!t) return '';
    const d = new Date(t), p = n => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  },

  // 頁面最上方的離線提示
  paint() {
    const bar = document.getElementById('net-bar'); if (!bar) return;
    const off = this.locked(), t = this.lastText();
    bar.hidden = !off;
    if (off) {
      bar.textContent = t ? `離線中，資料可能不是最新（上次同步 ${t}）。目前只能看，不能修改。`
        : '離線中，這台還沒同步過，現在看到的不是你的資料。請連上網路再打開。';
      const w = document.getElementById('sync-warn'); if (w) w.remove();
    }
  },

  toast(text, btn, fn) {
    const old = document.getElementById('net-toast'); if (old) old.remove();
    const d = document.createElement('div'); d.id = 'net-toast'; d.className = 'net-toast'; d.setAttribute('role', 'status');
    const s = document.createElement('span'); s.textContent = text; d.appendChild(s);
    if (btn) { const b = document.createElement('button'); b.className = 'btn btn-sm'; b.textContent = btn; b.onclick = fn; d.appendChild(b); }
    else setTimeout(() => d.remove(), 5000);
    document.body.appendChild(d);
  },

  /* 被擋下時，把剛改的勾選／下拉／格子還原，畫面才不會看起來像改成功 */
  _val(el) { return el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value; },
  _track() {
    document.addEventListener('focusin', e => { if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) e.target._cur = this._val(e.target); });
    document.addEventListener('change', e => {
      const el = e.target; if (!/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
      el._old = el.type === 'checkbox' ? !el.checked : el._cur; el._cur = this._val(el);
    }, true);
  },
  _undo() {
    const ev = window.event, el = ev && ev.type === 'change' && ev.target;
    if (!el || el._old === undefined || el.type === 'file') return;
    if (el.type === 'checkbox' || el.type === 'radio') el.checked = el._old; else el.value = el._old;
    el._cur = el._old;
  },

  // 恢復網路 → 重抓雲端；有還沒傳完的改動就不抓（data.js 會自己重試上傳）
  async back() {
    this.paint();
    if (!Cloud.enabled() || Cloud.status === 'syncing') return;
    if (Cloud._pending && Object.keys(Cloud._pending).length) return;
    await Cloud.syncIn(); App.updateCloudBadge();
    if (!Cloud.synced) return App.maybeShowSyncBanner(App.view);
    const ae = document.activeElement, typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
    if (!typing && App.view === 'purchases' && document.getElementById('b-add')) App.go('purchases');
  },

  // App 常放在背景好幾天不重開 → 切回來時看看有沒有新版
  _checked: Date.now(),
  async checkUpdate() {
    if (!navigator.onLine || Date.now() - this._checked < 10 * 60 * 1000) return;
    this._checked = Date.now();
    try {
      const t = await (await fetch('./?nc=' + Date.now(), { cache: 'no-store' })).text();
      const re = /build (\d+-\d+)/, now = re.exec(document.querySelector('.sidebar-foot').textContent), m = re.exec(t);
      if (m && now && m[1] !== now[1]) this.toast('系統有新版本', '更新', () => {
        if (Cloud._pending && Object.keys(Cloud._pending).length) return alert('還有改動正在上傳，請等幾秒再按更新。');
        location.reload();
      });
    } catch (e) { /* 沒網路就下次再看 */ }
  },

  start() {
    this._track(); this.paint();
    window.addEventListener('offline', () => { this.paint(); App.updateCloudBadge(); });
    window.addEventListener('online', () => this.back());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.checkUpdate(); });
    // 被關卡擋下是預期中的，不用在主控台報錯
    window.addEventListener('error', e => { if (e.error && e.error.offline) e.preventDefault(); });
    window.addEventListener('unhandledrejection', e => { if (e.reason && e.reason.offline) e.preventDefault(); });
    if ('serviceWorker' in navigator && /^http/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(e => console.warn('離線功能沒啟用', e));
  },
};
