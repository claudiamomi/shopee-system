/* ============================================================
 * sw.js — 主畫面 App 的「離線外殼」
 * ・有網路：一律抓最新版；網路太慢（4 秒沒回應）才先用上次存的
 * ・沒網路：用上次完整存好的畫面打開
 * ・只存程式檔（頁面／樣式／程式／圖示），絕不存雲端資料、客人資料或金鑰
 * ・平常改版不用動這個檔：清單是從 index.html 自動讀出來的
 * ============================================================ */
const PREFIX = 'shopee-shell-';            // 同網域還有 LifeExtension 網站，只管自己的快取
const CACHE = PREFIX + 'v1';
const SCOPE = self.registration.scope;     // …/shopee-system/
const INDEX = SCOPE;                       // 首頁固定存這個網址（一鍵連線連結帶的金鑰不會被存進快取）
const WAIT = 4000;

// 30 秒抓不到就放棄（下次開再試），免得安裝一直卡住
const fresh = url => fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined });

// 把首頁＋它用到的本站檔案「整組」存好才換新，不會出現新頁面配舊程式
async function saveShell(res) {
  const html = await res.clone().text();
  const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => new URL(m[1], SCOPE).href)
    .filter(u => u.startsWith(SCOPE) && u !== SCOPE);
  const got = await Promise.all([...new Set(urls)].map(async u => {
    const r = await fresh(u);
    if (r.status === 404) return null;      // cc-catalog.js 只在本機有，網站上本來就 404
    if (!r.ok) throw new Error(u + ' ' + r.status);
    return [u, new Response(await r.blob(), { headers: r.headers })];   // 先整個讀完，才不會很多檔案同時卡住連線
  }));
  const cache = await caches.open(CACHE), keep = new Set([INDEX]);
  for (const g of got) if (g) { await cache.put(g[0], g[1]); keep.add(g[0]); }
  await cache.put(INDEX, res);
  for (const k of await cache.keys()) if (!keep.has(k.url)) await cache.delete(k);
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(fresh(INDEX).then(r => { if (!r.ok) throw new Error('首頁 ' + r.status); return saveShell(r); }));
});

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || req.cache === 'no-store' || !req.url.startsWith(SCOPE)) return;   // 雲端、字型、其他網站都不碰
  const path = url.href.slice(SCOPE.length).split('?')[0];
  const isPage = req.mode === 'navigate' && (path === '' || path === 'index.html');
  if (!isPage && !/^(css|js|icons)\/|^manifest\.webmanifest$/.test(path)) return;

  const net = isPage ? fresh(INDEX) : fetch(req);
  if (isPage) e.waitUntil(net.then(r => r.ok ? saveShell(r.clone()) : null).catch(() => {}));
  e.respondWith((async () => {
    const cached = () => caches.open(CACHE).then(c => c.match(isPage ? INDEX : req.url));
    let timer;
    const slow = new Promise(res => { timer = setTimeout(() => res(null), WAIT); });
    try {
      const r = await Promise.race([net, slow]);
      if (r && (r.ok || r.status === 404)) return r;
      return (await cached()) || r || await net;
    } catch (err) {
      return (await cached()) || Response.error();
    } finally { clearTimeout(timer); }
  })());
});
