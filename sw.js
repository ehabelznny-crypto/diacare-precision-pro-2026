// DiaCare Service Worker — يعمل بلا إنترنت. استراتيجية: الصفحة وvault.js «الشبكة أولاً بمهلة 3 ثوانٍ ثم المخزَّن»
// (فتصل تحديثاتك تلقائياً عند وجود نت، ويعمل التطبيق كاملاً بدونه). الخطوط والأيقونات «المخزَّن أولاً».
// لا يلمس أي طلب خارج نطاق التطبيق، ولا يخزّن أي بيانات صحية (هي في IndexedDB المشفّرة فقط).
const CACHE = 'diacare-static-v1';
const PRECACHE = [
  './', './index.html', './vault.js', './core/metabolic.js', './app-phase3.css', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png', './icons/apple-touch-icon.png',
  ...['arabic', 'latin'].flatMap(s => [400, 500, 700, 800].map(w => `./fonts/tajawal-${s}-${w}-normal.woff2`)),
];
const FRESH = /(\/|index\.html|vault\.js|metabolic\.js|app-phase3\.css|manifest\.webmanifest)$/;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

async function networkFirst(req, timeoutMs) {
  const cache = await caches.open(CACHE);
  const fromNet = fetch(req).then(res => { if (res && res.ok) cache.put(req, res.clone()); return res; });
  let timer; const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), timeoutMs); });
  try { return await Promise.race([fromNet, timeout]); }
  catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) { fromNet.catch(() => {}); return hit; }
    return fromNet;
  } finally { clearTimeout(timer); }
}
async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res && res.ok) cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(networkFirst(new Request('./index.html'), 3000).catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith((FRESH.test(url.pathname) ? networkFirst(req, 3000) : cacheFirst(req))
    .catch(() => new Response('Offline', { status: 503, statusText: 'Offline' })));
});
