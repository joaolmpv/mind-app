// Suba este número a cada deploy (ver README) — é o que faz o service worker antigo
// perceber que há uma versão nova e trocar de cache em vez de continuar servindo o código
// antigo pro usuário que já tinha o app instalado.
const APP_VERSION = 'v5';
const CACHE_NAME = `agenda-cache-${APP_VERSION}`;

const URLS_TO_CACHE = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './css/app.css',
  './js/main.js',
  './js/pure.js',
  './js/firebase.js',
  './js/store.js',
  './js/migration.js',
  './js/download.js',
  './js/tasks.js',
  './js/goals.js',
  './js/calendar.js',
  './js/review.js',
  './js/connections.js',
  './js/capture.js',
  './js/ui.js'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(URLS_TO_CACHE))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network-first: busca na rede, guarda a resposta boa no cache e devolve; se a rede falhar
// (offline), cai pro que tiver em cache. Usado pro HTML/JS/CSS do próprio app — assim quem
// está online sempre recebe a versão mais nova, e quem está offline ainda abre o app.
async function networkFirst(req){
  try{
    const res = await fetch(req);
    if(res && res.ok){
      const cache = await caches.open(CACHE_NAME);
      cache.put(req, res.clone());
    }
    return res;
  }catch(err){
    const cached = await caches.match(req);
    if(cached) return cached;
    throw err;
  }
}

// Cache-first: só vai pra rede se não tiver em cache ainda. Usado só pra ícones e manifest —
// arquivos que praticamente nunca mudam, onde não vale a pena esperar a rede toda vez.
async function cacheFirst(req){
  const cached = await caches.match(req);
  if(cached) return cached;
  const res = await fetch(req);
  if(res && res.ok){
    const cache = await caches.open(CACHE_NAME);
    cache.put(req, res.clone());
  }
  return res;
}

self.addEventListener('fetch', event => {
  const req = event.request;
  // Só intercepta GETs do próprio app; deixa Firebase Auth/Firestore (gstatic,
  // googleapis, canal de streaming do Firestore) e qualquer outra origem passarem direto
  // pela rede.
  if(req.method !== 'GET' || new URL(req.url).origin !== self.location.origin){
    return;
  }

  const pathname = new URL(req.url).pathname;
  const isNavigation = req.mode === 'navigate';
  const isAppCode = /\.(html|js|css)$/.test(pathname);
  const isStaticAsset = /\.(png|jpg|jpeg|svg|webp|ico)$/.test(pathname) || pathname.endsWith('manifest.json');

  if(isStaticAsset){
    event.respondWith(cacheFirst(req));
  }else{
    // Navegação (./) e arquivos próprios HTML/JS/CSS — e, por padrão, qualquer outro GET
    // same-origin não previsto acima — sempre network-first.
    event.respondWith(networkFirst(req));
  }
});
