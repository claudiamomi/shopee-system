/* ============================================================
 * data.js — 規格 v1 參數 + 本機儲存層
 * 資料層設計成可抽換：現在用 localStorage，之後接雲端只改這一層。
 * ============================================================ */

const SPEC = {
  匯率: 32.5,          // 執行期即時值，開機時由 DB 狀態覆蓋（見 DB._applySpec）→ 可在「賣場設定」改
  空運費_每磅: 150,
  超長備貨加成: 0.03, // 預購才收（新制：備貨2天收2%、3天以上3%；代購備貨都超過3天→維持3%）
  活動日加成: 0.04,   // 訂單成立日=促銷檔期才收（2026-12-11 新制：一般賣家未參加長期蝦幣回饋 +4%）
  舊制活動日加成: 0.02,
  新制生效日: '2026-12-11', // 此日(含)起成立的訂單用新制；之前用 賣場.舊制
  賣貨便預設折扣: 1,        // 新商品第一次帶入賣貨便售價＝CC 售價 × 此值（目前 1＝跟 CC 同價；要打折改 0.9 等）
};
// 2026-12-11 新制遷移標記（存在各蝦皮賣場物件上，雲端舊資料拉下來也會自動遷移）
const 費率版本 = '2026-12';
// 匯率/空運費的預設值（首次使用或舊資料沒有時用這個；之後以使用者設定為準）
const 參數預設 = { 匯率: 32.5, 空運費_每磅: 150 };

// 賣場預設參數（可在「賣場設定」頁修改，改後存 localStorage）
// 類型：'蝦皮'＝套完整蝦皮費用；'簡易'＝毛利=售價−成本−售價×手續費率−固定費
const 賣場預設 = {
  // 新制（2026-12-11起）：保健食品成交手續費 8%（一般賣家）；CC 免運方案二 $65/單；愛屋 免運方案一 6.5% → 基本=8%+6.5%
  CC: { 名稱: 'CC（克勞迪亞）', 類型: '蝦皮', 基本: 0.08, 金流: 0.025, 稅: 0.05, 固定費: 65,
        費率版本, 舊制: { 基本: 0.06, 固定費: 60 } },
  愛屋: { 名稱: '愛屋', 類型: '蝦皮', 基本: 0.145, 金流: 0.025, 稅: 0.01, 固定費: 0,
        費率版本, 舊制: { 基本: 0.12, 固定費: 0 } },
  '711賣貨便': { 名稱: '7-11 賣貨便', 類型: '簡易', 手續費率: 0, 固定費: 0 },
};

// 蝦皮促銷檔期。2026-12 起依官方公告（seller.shopee.tw/edu/article/28804）；12/1 仍適用舊費率 +2%。
const 活動日新制 = [
  '2026-12-01','2026-12-11','2026-12-12','2026-12-17','2026-12-18','2026-12-25',
  '2027-01-01','2027-01-10','2027-01-11','2027-01-17','2027-01-18','2027-01-25',
  '2027-02-01','2027-02-02','2027-02-17','2027-02-18','2027-02-25',
  '2027-03-01','2027-03-02','2027-03-03','2027-03-17','2027-03-18','2027-03-25',
];
const 活動日預設 = [
  '2026-07-07','2026-07-08','2026-07-18','2026-07-25',
  '2026-08-08','2026-08-09','2026-08-18','2026-08-25',
  '2026-09-09','2026-09-10','2026-09-18','2026-09-25',
  '2026-10-10','2026-10-11','2026-10-18','2026-10-25',
  '2026-11-11','2026-11-12','2026-11-18','2026-11-25',
].concat(活動日新制);
// 活動日當天「照常營業」的日子（其餘活動日關店／開休假模式）。只用於賣場設定的活動日表顯示，不影響費用計算。
// 2026-12-11 起兩賣場已調價 → 活動日一律照常營業；新增的活動日也預設營業。
const 營業活動日預設 = 活動日預設.slice();

// 商品種子（好運0720 已驗證品項；僅 NAC 有真實成本，其餘待補）
const 商品種子 = [
  { 貨號:'LE005', 品名:'N-Acetyl-L-Cysteine (NAC)', 進貨USD:6.62, 重量lb:0.19, 屬性:'預購', 品牌:'Life Extension', LEItem:'01534', 售價:480 },
  { 貨號:'LE075', 品名:'L-Arginine Caps',            進貨USD:0, 重量lb:0, 屬性:'預購', 品牌:'Life Extension', LEItem:'01624' },
  { 貨號:'LE020', 品名:'Super Omega-3 Fish Oil',     進貨USD:0, 重量lb:0, 屬性:'預購', 品牌:'Life Extension', LEItem:'01986' },
  { 貨號:'LE116', 品名:'Cognitex Alpha GPC',         進貨USD:0, 重量lb:0, 屬性:'預購', 品牌:'Life Extension', LEItem:'02321' },
  { 貨號:'LE019', 品名:'Bone Restore',               進貨USD:0, 重量lb:0, 屬性:'預購', 品牌:'Life Extension', LEItem:'01726' },
  { 貨號:'LE084', 品名:'Super Ubiquinol CoQ10 100mg',進貨USD:0, 重量lb:0, 屬性:'預購', 品牌:'Life Extension', LEItem:'01426' },
  { 貨號:'LE018', 品名:'Bone Restore Elite w/ K2',   進貨USD:0, 重量lb:0, 屬性:'預購', 品牌:'Life Extension', LEItem:'02416' },
  { 貨號:'LE055', 品名:'MacuGuard Ocular w/ Saffron',進貨USD:0, 重量lb:0, 屬性:'預購', 品牌:'Life Extension', LEItem:'01992' },
  { 貨號:'LE009', 品名:'Super Absorbable Tocotrienols',進貨USD:0, 重量lb:0, 屬性:'預購', 品牌:'Life Extension', LEItem:'01400' },
  { 貨號:'LE014', 品名:'Super Bio-Curcumin Turmeric',進貨USD:0, 重量lb:0, 屬性:'預購', 品牌:'Life Extension', LEItem:'00407' },
];

// 採購批次：起始為空，實際批次由「待確認」確認後產生（模擬機器人讀信流程）
const 採購種子 = [];

// 待確認佇列種子：= 機器人讀好運0720 出貨信解析出的結果（真信實測，21項）
// 正式上線時這裡由 Apps Script 機器人寫入；此為示範，讓你先體驗確認流程。
const 待確認種子 = [
  {
    id: 'p0720',
    來源: 'Life Extension',
    Order: '28620733', Customer: '17115455',
    日期: '2026-07-20', 追蹤碼: '1Z2794930332164100', 運送方式: 'UPS',
    建議批次名: '好運0720',
    收信時間: '2026-07-21',
    品項: [
      { 品名:'N-Acetyl-L-Cysteine (NAC)', Item:'01534', 單價USD:6.75, 數量:12 },
      { 品名:'L-Arginine Caps', Item:'01624', 單價USD:12.15, 數量:1 },
      { 品名:'Super Omega-3 EPA/DHA Fish Oil, Sesame Lignans & Olive Extract', Item:'01986', 單價USD:18.00, 數量:1 },
      { 品名:'Cognitex® Alpha GPC', Item:'02321', 單價USD:14.40, 數量:1 },
      { 品名:'Sea-Iodine™', Item:'01740', 單價USD:3.60, 數量:1 },
      { 品名:'Bone Restore', Item:'01726', 單價USD:9.90, 數量:1 },
      { 品名:'Super Ubiquinol CoQ10 with Enhanced Mitochondrial Support™', Item:'01426', 單價USD:25.20, 數量:2 },
      { 品名:'Bone Restore Elite with Super Potent K2', Item:'02416', 單價USD:23.40, 數量:2 },
      { 品名:'SAMe', Item:'02174', 單價USD:31.50, 數量:3 },
      { 品名:'MacuGuard® Ocular Support with Saffron', Item:'01992', 單價USD:10.80, 數量:6 },
      { 品名:'Super Ubiquinol CoQ10 with PQQ', Item:'01733', 單價USD:20.25, 數量:5 },
      { 品名:'Super Absorbable Tocotrienols', Item:'01400', 單價USD:13.50, 數量:12 },
      { 品名:'Glycemic Guard™', Item:'02122', 單價USD:19.32, 數量:1 },
      { 品名:'Cortisol-Stress Balance', Item:'02312', 單價USD:20.70, 數量:1 },
      { 品名:'PalmettoGuard® Saw Palmetto, Nettle Root and Beta-Sitosterol', Item:'01790', 單價USD:12.60, 數量:13 },
      { 品名:'Super Carnosine', Item:'02020', 單價USD:21.00, 數量:1 },
      { 品名:'Optimized Ashwagandha', Item:'00888', 單價USD:4.99, 數量:2 },
      { 品名:'Rhodiola Extract', Item:'00889', 單價USD:10.13, 數量:1 },
      { 品名:'Testosterone Elite', Item:'02500', 單價USD:23.40, 數量:6 },
      { 品名:'Magnesium Glycinate', Item:'02535', 單價USD:10.58, 數量:24 },
      { 品名:'Super Bio-Curcumin® Turmeric Extract', Item:'00407', 單價USD:15.00, 數量:1 },
    ],
  },
];

// 示範資料版本：改動 seed 時 +1，使用者本機舊資料會自動換新（開發期用；接雲端後以雲端為準）
const STATE_VERSION = 13;

// 品牌下拉選項（可在編輯頁選「其他」自訂新增）
const 品牌選項 = ['Life Extension', 'NusaPure', 'Nutricost', 'Sparkle Wellness',
  'Advantage Nutrition Forte', 'Primaforce', 'Standard Process', 'Now Foods'];

// ---------- 儲存層（唯一對外介面，之後接雲端只改這裡）----------
const DB = {
  KEY: 'shopee_cost_v1',

  _read() {
    try { return JSON.parse(localStorage.getItem(this.KEY)) || null; }
    catch (e) { return null; }
  },
  _write(state) { localStorage.setItem(this.KEY, JSON.stringify(state)); },

  // 主資料（不含待確認）＝雲端 A1 儲存的內容
  _mainData() { const s = this.init(); return { 商品: s.商品, 賣場: s.賣場, 活動日: s.活動日, 營業活動日: s.營業活動日, 採購: s.採購, 訂單: s.訂單 || [], 匯率: s.匯率, 空運費_每磅: s.空運費_每磅 }; },
  // 雲端拉下來時：覆蓋主資料，但保留本機待確認交由 _setPendingLocal 處理
  _overwriteMain(data) {
    const s = this.init();
    if (data.商品) s.商品 = data.商品;
    if (data.賣場) s.賣場 = data.賣場;
    if (data.活動日) s.活動日 = data.活動日;
    if (Array.isArray(data.營業活動日)) s.營業活動日 = data.營業活動日;
    if (data.採購) s.採購 = data.採購;
    if (data.訂單) s.訂單 = data.訂單;
    if (typeof data.匯率 === 'number') s.匯率 = data.匯率;
    if (typeof data.空運費_每磅 === 'number') s.空運費_每磅 = data.空運費_每磅;
    this._normalize(s); // 雲端來的舊資料補上 711／類型／品牌／匯率等新欄位
    this._applySpec(s); // 套用雲端的匯率
    this._write(s);
  },
  _setPendingLocal(list) { const s = this.init(); s.待確認 = list || []; this._write(s); },
  // 剔除待確認裡「訂單號已出現在某採購批次『來源』欄」的項目（確認匯入時來源欄會帶 Order#）
  _dropImported(list) {
    const srcs = (this.init().採購 || []).map(b => String(b.來源 || ''));
    return (list || []).filter(p => {
      const o = String(p.Order || '').trim();
      if (o.length < 4) return true;
      const re = new RegExp('(^|[^A-Za-z0-9])' + o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^A-Za-z0-9])');
      return !srcs.some(s => re.test(s));
    });
  },
  // 某一段資料變動後推雲端（只推這一段，Cloud 會先抓雲端最新、只覆蓋這段，避免蓋掉別段）
  // section: '商品' | '賣場' | '活動日' | '採購' | '訂單' | 'params'
  _push(section, value) { if (typeof Cloud !== 'undefined') Cloud.scheduleOut(section, value); },

  // 初始化：首次使用（或示範資料版本過舊）灌入預設值
  init() {
    let s = this._read();
    let dirty = false;
    if (!s || s._v !== STATE_VERSION) {
      s = {
        _v: STATE_VERSION,
        商品: 商品種子.slice(),
        賣場: JSON.parse(JSON.stringify(賣場預設)),
        活動日: 活動日預設.slice(),
        營業活動日: 營業活動日預設.slice(),
        採購: JSON.parse(JSON.stringify(採購種子)),
        待確認: JSON.parse(JSON.stringify(待確認種子)),
        匯率: 參數預設.匯率,
        空運費_每磅: 參數預設.空運費_每磅,
      };
      dirty = true;
    }
    if (this._normalize(s)) dirty = true;
    this._applySpec(s); // 把匯率/空運費套進 SPEC，讓 calc 立即用最新值
    if (dirty) this._write(s);
    return s;
  },

  // 把狀態裡的匯率/空運費套進 SPEC（執行期即時值）
  _applySpec(s) {
    if (typeof s.匯率 === 'number' && s.匯率 > 0) SPEC.匯率 = s.匯率;
    if (typeof s.空運費_每磅 === 'number' && s.空運費_每磅 >= 0) SPEC.空運費_每磅 = s.空運費_每磅;
  },

  // 相容轉換：舊版/雲端資料補上新欄位（不動既有值），確保 711、賣場類型、品牌等存在
  _normalize(s) {
    let changed = false;
    s.賣場 = s.賣場 || {};
    Object.keys(賣場預設).forEach(k => {
      if (!s.賣場[k]) { s.賣場[k] = JSON.parse(JSON.stringify(賣場預設[k])); changed = true; }      // 補上缺的賣場（如 711）
      else if (!s.賣場[k].類型) { s.賣場[k].類型 = 賣場預設[k].類型 || '蝦皮'; changed = true; }    // 補上類型
    });
    (s.商品 || []).forEach(p => {
      if (p.品牌 === undefined) { p.品牌 = ''; changed = true; }
      if (!p.別名) { p.別名 = []; changed = true; }
    });
    if (!s.待確認) { s.待確認 = []; changed = true; }
    if (!Array.isArray(s.營業活動日)) { s.營業活動日 = 營業活動日預設.slice(); changed = true; }
    if (!Array.isArray(s.訂單)) { s.訂單 = []; changed = true; }                            // 客服訂單（LINE@）
    if (typeof s.匯率 !== 'number') { s.匯率 = 參數預設.匯率; changed = true; }            // 舊資料補匯率
    if (typeof s.空運費_每磅 !== 'number') { s.空運費_每磅 = 參數預設.空運費_每磅; changed = true; }
    if (this._migrateFee(s)) changed = true;
    return changed;
  },

  // 2026-12-11 蝦皮新制遷移（一次性）：
  // 賣場：把目前值存成「舊制」（12/11 前的訂單用），再把仍是舊預設值的欄位換成新制；使用者自訂過的值不動。
  // 活動日：清單沒有 2026-12-11 → 拿掉 2026-12 以後的舊日期、換上官方新檔期。
  // 遷移後排程推雲端（雲端若仍是舊資料，下次拉下來會再遷移一次，結果相同）。
  _migrateFee(s) {
    const 改 = {};
    const 新舊 = { CC: { 舊基本: 0.06, 舊固定: 60 }, 愛屋: { 舊基本: 0.12, 舊固定: 0 } };
    Object.keys(新舊).forEach(k => {
      const m = s.賣場 && s.賣場[k];
      if (!m || m.類型 === '簡易' || m.費率版本 === 費率版本) return;
      const 新 = 賣場預設[k], d = 新舊[k];
      m.舊制 = { 基本: Number(m.基本) || 0, 固定費: Number(m.固定費) || 0 };
      if (Math.abs((Number(m.基本) || 0) - d.舊基本) < 1e-9) m.基本 = 新.基本;
      if ((Number(m.固定費) || 0) === d.舊固定) m.固定費 = 新.固定費;
      m.費率版本 = 費率版本;
      改.賣場 = true;
    });
    // 舊售價快照：沒有這個欄位的商品，把當下售價記成舊售價（調價建議的基準，之後改售價基準不動）
    (s.商品 || []).forEach(p => {
      if (p.舊售價 === undefined) { p.舊售價 = Number(p.售價) || 0; 改.商品 = true; }
    });
    if (Array.isArray(s.活動日) && s.活動日.indexOf('2026-12-11') === -1) {
      s.活動日 = s.活動日.filter(x => x < '2026-12-01').concat(活動日新制);
      改.活動日 = true;
    }
    if (改.賣場 || 改.活動日 || 改.商品) {
      setTimeout(() => {
        // 只有已同步才推；未同步就略過（雲端拉下來時 _overwriteMain 會再遷移一次並推上去）
        if (typeof Cloud === 'undefined' || !Cloud.enabled() || !Cloud.synced) return;
        const cur = this._read() || s;
        if (改.賣場) this._push('賣場', cur.賣場);
        if (改.活動日) this._push('活動日', cur.活動日);
        if (改.商品) this._push('商品', cur.商品);   // cur 是剛從雲端拉下來的商品（已同步才會走到這）
      }, 3000);
      return true;
    }
    return false;
  },

  取商品() { return this.init().商品; },
  存商品(list) { Net.guard(); const s = this.init(); s.商品 = list; this._write(s); this._push('商品', list); },

  取賣場() { return this.init().賣場; },
  存賣場(obj) { Net.guard(); const s = this.init(); s.賣場 = obj; this._write(s); this._push('賣場', obj); },

  取活動日() { return this.init().活動日; },
  存活動日(list) { Net.guard(); const s = this.init(); s.活動日 = list; this._write(s); this._push('活動日', list); },
  取營業活動日() { return this.init().營業活動日 || []; },
  存營業活動日(list) { Net.guard(); const s = this.init(); s.營業活動日 = list; this._write(s); this._push('營業活動日', list); },

  // 共用參數：美金匯率（浮動，可隨時改）／空運費。改後套進 SPEC、存檔、推雲端。
  取匯率() { return this.init().匯率; },
  取空運費() { return this.init().空運費_每磅; },
  存參數(obj) {
    Net.guard();
    const s = this.init();
    if (obj && Number(obj.匯率) > 0) s.匯率 = Number(obj.匯率);
    if (obj && Number(obj.空運費_每磅) >= 0) s.空運費_每磅 = Number(obj.空運費_每磅);
    this._applySpec(s); this._write(s); this._push('params', { 匯率: s.匯率, 空運費_每磅: s.空運費_每磅 });
  },

  取採購() { const s = this.init(); return s.採購 || (s.採購 = JSON.parse(JSON.stringify(採購種子)), this._write(s), s.採購); },
  存採購(list) { Net.guard(); const s = this.init(); s.採購 = list; this._write(s); this._push('採購', list); },

  // 客服訂單（LINE@ 溝通、7-11 賣貨便取貨付款寄出）
  取訂單() { const s = this.init(); return s.訂單 || (s.訂單 = [], this._write(s), s.訂單); },
  存訂單(list) { Net.guard(); const s = this.init(); s.訂單 = list; this._write(s); this._push('訂單', list); },

  取待確認() { const s = this.init(); return s.待確認 || (s.待確認 = [], this._write(s), s.待確認); },
  存待確認(list) { Net.guard(); const s = this.init(); s.待確認 = list; this._write(s); if (typeof Cloud !== 'undefined') Cloud.setPending(list); },

  // 判斷本機是不是「真實資料」而非剛灌入的預設種子（給雲端初始化上傳當守門員用）。
  // 商品數與種子不同、或已有採購批次，就當作真實資料。
  hasRealData() {
    const s = this.init();
    if ((s.商品 || []).length !== 商品種子.length) return true;
    if ((s.採購 || []).length !== 採購種子.length) return true;
    if ((s.訂單 || []).length) return true;
    return false;
  },

  // 匯出 / 匯入（跨裝置搬資料的暫時方案，雲端接上前先用這個）
  匯出() { return JSON.stringify(this.init(), null, 2); },
  匯入(json) { Net.guard(); const s = JSON.parse(json); this._write(s); return s; },
  重置() { Net.guard(); localStorage.removeItem(this.KEY); return this.init(); },
};

/* ---------- 雲端同步層（用 Google 試算表 + Apps Script Web App 當後端）----------
 * 設計：整包 JSON 同步（單人跨自己裝置，最後寫入者為準）。
 * 沒設定網址時完全不啟用，系統照常用本機資料。
 */
const Cloud = {
  URLKEY: 'shopee_cloud_url',
  status: 'off', // off | ok | error | syncing
  // ⭐ 安全旗標：只有「這台這次確實從雲端同步成功過」才會是 true。
  // 沒同步成功前一律禁止把本機資料推上雲端 → 空的/舊的裝置永遠蓋不掉雲端。
  synced: false,
  _timer: null,

  // 內建預設網址：任何裝置開網頁就自動連線。2026-12-20 起雲端加了金鑰（資料含客人個資），金鑰另存在各裝置（見 KEYKEY）。
  // 手動按「關閉雲端」才會停用（存 'off'）。換網址：直接改這裡或在設定頁貼新的。
  DEFAULT_URL: 'https://script.google.com/macros/s/AKfycbyK4VNe7fYjl2FFkEh2OQ7bq1iVT4Wam-xvNH2fJMrW1RmTkpw_MwYuC_HIPA74zX7C/exec',
  get url() {
    const v = localStorage.getItem(this.URLKEY);
    if (v === 'off') return '';
    return v || this.DEFAULT_URL;
  },
  set url(v) { v ? localStorage.setItem(this.URLKEY, v.trim()) : localStorage.setItem(this.URLKEY, 'off'); },
  enabled() { return !!this.url; },

  // 🔐 雲端金鑰：雲端資料含客人姓名／手機，後端設了金鑰後，沒帶金鑰的裝置讀不到也存不了。
  //    金鑰只存在這台瀏覽器（不寫在程式裡，因為程式碼是公開的），新裝置開一次「一鍵連線連結」就會存好。
  KEYKEY: 'shopee_cloud_key',
  get key() { return (localStorage.getItem(this.KEYKEY) || '').trim(); },
  set key(v) { v ? localStorage.setItem(this.KEYKEY, String(v).trim()) : localStorage.removeItem(this.KEYKEY); },
  needKey: false,                                   // 後端回「需要金鑰」→ 畫面提示貼金鑰
  _get(extra) { return this.url + '?t=' + Date.now() + (extra || '') + (this.key ? '&key=' + encodeURIComponent(this.key) : ''); },
  _checkKey(j) {
    if (j && j.needKey) { this.needKey = true; this.status = 'error'; throw new Error('需要雲端金鑰'); }
    if (j && j.ok) this.needKey = false;
    return j;
  },

  // 開機同步：拉主資料覆蓋本機、拉待確認佇列；雲端若空且本機有真實資料才初始化上傳。
  // ⚠️ 冷啟動（Apps Script 睡著）喚醒常需 30-60 秒，故多次重試＋較長等待（總撐約 60-90 秒），
  //    避免誤判「連不上」而擋住存檔（那會造成「改了又被雲端蓋回」）。單次 fetch 加 25 秒逾時保護。
  async syncIn(retries = 6) {
    if (!this.enabled()) { this.status = 'off'; this.synced = false; return; }
    if (!navigator.onLine) {                                  // 沒網路 → 不空等，直接用上次同步的資料（唯讀）
      this.status = 'error';
      if (!(this._pending && Object.keys(this._pending).length)) this.synced = false;
      if (typeof App !== 'undefined' && App.updateCloudBadge) App.updateCloudBadge();
      return;
    }
    this.status = 'syncing';
    if (typeof App !== 'undefined' && App.updateCloudBadge) App.updateCloudBadge();
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const ctrl = new AbortController();
        const to = setTimeout(() => ctrl.abort(), 25000);          // 單次最多等 25 秒（容忍冷啟動慢）
        const r = await fetch(this._get(), { method: 'GET', signal: ctrl.signal });
        clearTimeout(to);
        const j = await r.json();
        if (j && j.needKey) { this.needKey = true; break; }   // 金鑰不對 → 重試也沒用，直接停
        this.needKey = false;
        if (j && j.ok) {
          if (j.data && j.data.商品) {
            DB._overwriteMain(j.data);                       // 雲端有資料 → 覆蓋本機
          } else if (DB.hasRealData()) {
            await this._post('saveData', DB._mainData());    // 雲端空、但本機是真實資料 → 初始化上傳
          }
          // ⚠️ 雲端空且本機只是預設種子 → 什麼都不做（不拿種子去初始化，避免假初始化）
          const 待確認 = DB._dropImported(j.pending || []);   // 待確認以雲端為準，但剔除「訂單號已在採購批次裡」的殘留（已確認過又被機器人重讀）
          DB._setPendingLocal(待確認);
          if (待確認.length !== (j.pending || []).length) this.setPending(待確認); // 順手清掉雲端的殘留
          this._rememberBase(j.data);                        // 記下雲端現有的批次／訂單 id（合併時判斷「別處新增」vs「本機刪除」）
          this._lastSync = Date.now(); Net.markSync();
          this.status = 'ok';
          this.synced = true;                                // ✅ 這台已與雲端對齊，之後才准推雲端
          return;
        }
      } catch (e) { if (e instanceof TypeError) { Net.onFail(); } console.warn(`雲端拉取失敗（第 ${attempt + 1} 次）`, e); }
      if (attempt < retries) await new Promise(res => setTimeout(res, Math.min(3000 + attempt * 2000, 10000))); // 遞增等待喚醒冷啟動
    }
    this.status = 'error'; this.synced = false;              // 幾次都失敗 → 維持未同步，禁止推雲端
  },

  // 分段上傳（防抖）：只記錄「這次改動的段」，flush 時才抓雲端最新、疊上改動段再存回。
  // section: '商品' | '賣場' | '活動日' | '採購' | '訂單' | 'params'
  scheduleOut(section, value) {
    if (!this.enabled()) return;
    this._pending = this._pending || {};
    this._pending[section] = value;               // 先記下這次改動（即使還沒同步，稍後按重試才有東西可補推）
    // ⭐ 防護一：這台還沒成功同步過雲端，就絕不「自動」推上去（避免空的/舊的蓋掉雲端好資料）。
    if (!this.synced) {
      console.warn('尚未與雲端同步成功，暫不自動上傳本機變更，避免覆蓋雲端資料。');
      this.status = 'error';
      if (typeof App !== 'undefined' && App.updateCloudBadge) App.updateCloudBadge();
      if (typeof App !== 'undefined' && App.toastUnsynced) App.toastUnsynced(); // ⭐ 存檔時跳出醒目提示：這次改動還沒上雲端
      return;
    }
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._flush(), 800);
  },

  // 使用者在「未同步提示」按重試：先確認雲端連得上、且雲端有正確資料 → 才允許把「本機這次改動」補推上去。
  // 用 push（疊到雲端最新後存回），不是 pull，所以不會把剛做的改動蓋掉。連不上就回 false，改動仍安全留在本機。
  async retryPush() {
    if (!this.enabled()) return false;
    this.status = 'syncing';
    if (typeof App !== 'undefined' && App.updateCloudBadge) App.updateCloudBadge();
    try {
      const r = await fetch(this._get(), { method: 'GET' });
      const j = this._checkKey(await r.json());
      if (!(j && j.ok && j.data && j.data.商品)) throw new Error('雲端無正確回應');
      this.synced = true;                          // 確認連得上且雲端有資料 → 這台已可安全上傳
    } catch (e) {
      this.status = 'error';
      if (typeof App !== 'undefined' && App.updateCloudBadge) App.updateCloudBadge();
      console.warn('重試上傳：仍連不上雲端', e);
      return false;
    }
    await this._flush();                            // 把本機這次改動疊到雲端最新後存回
    return this.status !== 'error';
  },

  // ⭐ 防護二（分段合併）：抓雲端最新 → 只覆蓋本機這次改動的段 → 存回。
  // 這樣「只改採購」就不會把雲端的商品售價蓋掉。抓不到雲端就不硬存，稍後重試。
  async _flush() {
    if (!this.enabled() || !this.synced) return;
    const pend = this._pending || {}; this._pending = {};
    if (!Object.keys(pend).length) return;
    this.status = 'syncing'; if (typeof App !== 'undefined' && App.updateCloudBadge) App.updateCloudBadge();
    try {
      const r = await fetch(this._get(), { method: 'GET' });
      const j = this._checkKey(await r.json());
      if (!(j && j.ok && j.data && j.data.商品)) throw new Error('讀雲端最新失敗');
      const d = j.data;
      if (pend.商品) d.商品 = pend.商品;
      if (pend.賣場) d.賣場 = pend.賣場;
      if (pend.活動日) d.活動日 = pend.活動日;
      if (pend.營業活動日) d.營業活動日 = pend.營業活動日;
      // ⭐ 防護三（逐筆合併）：採購／訂單不整包蓋，雲端有、本機沒有的批次
      //    若是「別的分頁／裝置後來新增的」就保留，只有本機上次同步時看過、後來刪掉的才真的刪。
      //    （2026-12-17 事故：開了好幾天的舊分頁改 1207 狀態，整包上傳把 1214、1215 四批蓋掉）
      if (pend.採購) d.採購 = this._mergeById(pend.採購, d.採購, '採購');
      if (pend.訂單) d.訂單 = this._mergeById(pend.訂單, d.訂單, '訂單');
      if (pend.params) { d.匯率 = pend.params.匯率; d.空運費_每磅 = pend.params.空運費_每磅; }
      await this._post('saveData', d);
      if (this.status === 'error') throw new Error('存檔失敗');
      this._rememberBase(d); this._lastSync = Date.now(); Net.markSync();
      // 合併後雲端比本機多（別處新增的批次）→ 寫回本機並重畫，畫面才看得到
      if ((pend.採購 && d.採購.length !== pend.採購.length) || (pend.訂單 && d.訂單.length !== pend.訂單.length)) {
        DB._overwriteMain({ 採購: d.採購, 訂單: d.訂單 });
        if (typeof App !== 'undefined' && App.view && App.go) App.go(App.view);
      }
    } catch (e) {
      // 抓不到雲端最新 → 改動放回佇列、稍後重試，絕不用本機整包硬蓋雲端
      this._pending = Object.assign({}, pend, this._pending || {});
      this.status = 'error'; if (typeof App !== 'undefined' && App.updateCloudBadge) App.updateCloudBadge();
      if (this.needKey) { console.warn('雲端金鑰不對，改動先留在這台，補好金鑰後按重試上傳'); if (typeof App !== 'undefined' && App.toastUnsynced) App.toastUnsynced(); return; }
      console.warn('分段同步失敗，3 秒後重試', e);
      clearTimeout(this._timer); this._timer = setTimeout(() => this._flush(), 3000);
    }
  },
  _base: {},
  _rememberBase(data) {
    ['採購', '訂單'].forEach(k => { this._base[k] = new Set(((data && data[k]) || []).map(r => r && r.id).filter(Boolean)); });
  },
  // 本機版本為主（含本機的修改與新增）＋雲端獨有且本機從沒看過的（別處新增）
  _mergeById(local, cloud, key) {
    const base = this._base[key] || new Set();
    const have = new Set((local || []).map(r => r && r.id));
    const extra = (cloud || []).filter(r => r && r.id && !have.has(r.id) && !base.has(r.id));
    if (extra.length) console.warn(`[同步] ${key}：保留雲端上別處新增的 ${extra.length} 筆`, extra.map(r => r.名稱 || r.id));
    return (local || []).concat(extra);
  },

  // 待確認佇列上傳（確認/丟棄後即時寫回雲端）
  setPending(list) {
    if (!this.enabled()) return;
    this._post('setPending', list);
  },

  async _post(action, payload) {
    if (!this.enabled()) return;
    this.status = 'syncing'; if (typeof App !== 'undefined' && App.updateCloudBadge) App.updateCloudBadge();
    try {
      // text/plain 避開 CORS 預檢；Apps Script 讀 e.postData.contents 解析
      const r = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, payload, key: this.key }),
      });
      // 讀回應：金鑰不對要知道（以前不看回應，存檔被拒也會顯示成功）。讀不到回應就照舊當成功。
      let j = null; try { j = await r.json(); } catch (e) { /* 讀不到回應 */ }
      if (j && j.needKey) { this.needKey = true; throw new Error('需要雲端金鑰'); }
      if (j && j.ok === false) throw new Error(j.error || '雲端回報失敗');
      this.status = 'ok';
    } catch (e) { this.status = 'error'; console.warn('雲端上傳失敗', e); }
    if (typeof App !== 'undefined' && App.updateCloudBadge) App.updateCloudBadge();
  },

  // 手動再抓一次（收信後想立刻看新待確認）
  async refresh() { await this.syncIn(); },

  // ---- 雲端備份 / 還原（後端每次存檔前自動留一份，這裡負責列出與還原）----
  async listBackups() {
    if (!this.enabled()) return [];
    try {
      const r = await fetch(this._get('&action=listBackups'));
      const j = this._checkKey(await r.json());
      return (j && j.ok && Array.isArray(j.backups)) ? j.backups : [];
    } catch (e) { console.warn('列出備份失敗', e); return []; }
  },
  async getBackup(id) {
    const r = await fetch(this._get('&action=getBackup&id=' + encodeURIComponent(id)));
    const j = this._checkKey(await r.json());
    return (j && j.ok) ? j.data : null;
  },
  // 還原：把某份備份覆蓋本機，再推回雲端成為最新版（後端會先把「現在的版本」也備份起來，所以可反悔）。
  async restoreBackup(id) {
    const data = await this.getBackup(id);
    if (!data || !data.商品) throw new Error('讀不到這份備份的內容');
    DB._overwriteMain(data);
    this.synced = true;                          // 已用選定版本對齊，允許推雲端
    await this._post('saveData', DB._mainData());
    return (data.商品 || []).length;
  },

  // 測試連線
  async test(url) {
    try {
      const r = await fetch(url + '?t=' + Date.now() + (this.key ? '&key=' + encodeURIComponent(this.key) : ''), { method: 'GET' });
      const j = await r.json();
      return !!(j && j.ok);
    } catch (e) { return false; }
  },
};
