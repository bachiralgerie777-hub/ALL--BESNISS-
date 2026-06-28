// ==========================================
// Service Worker - للعمل بدون إنترنت
// ==========================================

const CACHE_VERSION = 'pos-pro-v1.0.0';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
const DATA_CACHE = `${CACHE_VERSION}-data`;

const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/main.css',
  './css/print.css',
  './js/app.js',
  './js/db.js',
  './js/sync.js',
  './js/auth.js',
  './js/i18n.js',
  './js/utils.js',
  './js/views/dashboard.js',
  './js/views/pos.js',
  './js/views/products.js',
  './js/views/inventory.js',
  './js/views/customers.js',
  './js/views/suppliers.js',
  './js/views/purchases.js',
  './js/views/reports.js',
  './js/views/settings.js',
  './js/views/users.js',
  './js/views/audit.js',
  './locales/ar.json',
  './locales/en.json',
  './locales/fr.json',
  'https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js',
  'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js',
  'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js',
  'https://cdn.jsdelivr.net/npm/jspdf-autotable@3.5.31/dist/jspdf.plugin.autotable.min.js',
  'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
  'https://fonts.googleapis.com/css2?family=Cairo:wght@300;400;600;700&family=Inter:wght@400;500;600;700&display=swap'
];

// ===== التثبيت =====
self.addEventListener('install', (event) => {
  console.log('[SW] Installing...');
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(cache => {
        console.log('[SW] Caching static assets');
        return cache.addAll(STATIC_ASSETS.map(url => new Request(url, { cache: 'reload' })));
      })
      .then(() => self.skipWaiting())
      .catch(err => console.error('[SW] Cache failed:', err))
  );
});

// ===== التفعيل =====
self.addEventListener('activate', (event) => {
  console.log('[SW] Activating...');
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.filter(key => !key.startsWith(CACHE_VERSION))
          .map(key => {
            console.log('[SW] Deleting old cache:', key);
            return caches.delete(key);
          })
      );
    }).then(() => self.clients.claim())
  );
});

// ===== اعتراض الطلبات =====
self.addEventListener('fetch', (event) => {
  const { request } = event;
  
  // طلبات POST/PUT/DELETE -> شبكة فقط
  if (request.method !== 'GET') {
    event.respondWith(
      fetch(request).catch(() => {
        return new Response(JSON.stringify({
          error: 'offline',
          message: 'لا يوجد اتصال - سيتم المزامنة لاحقاً',
          queued: true
        }), { 
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        });
      })
    );
    return;
  }
  
  const url = new URL(request.url);
  
  // استراتيجية Network First للـ API
  if (url.pathname.includes('/api/') || url.pathname.includes('/sync')) {
    event.respondWith(networkFirst(request));
    return;
  }
  
  // Cache First للأصول الثابتة
  if (STATIC_ASSETS.some(a => request.url.includes(a) || url.pathname === a)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  
  // Cache First للخطوط و المكتبات الخارجية
  if (url.origin !== location.origin) {
    event.respondWith(cacheFirst(request));
    return;
  }
  
  // الشبكة أولاً مع السقوط للـ cache
  event.respondWith(networkFirst(request));
});

// ===== استراتيجيات الكاش =====

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(RUNTIME_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    return new Response('Offline', { status: 503 });
  }
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(RUNTIME_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    const cached = await caches.match(request);
    if (cached) {
      console.log('[SW] Serving from cache:', request.url);
      return cached;
    }
    return new Response(JSON.stringify({
      error: 'offline',
      message: 'لا يوجد اتصال'
    }), { 
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

// ===== مزامنة الخلفية =====
self.addEventListener('sync', (event) => {
  console.log('[SW] Background sync:', event.tag);
  if (event.tag === 'sync-data') {
    event.waitUntil(syncPendingData());
  }
});

async function syncPendingData() {
  const clients = await self.clients.matchAll();
  clients.forEach(client => {
    client.postMessage({ type: 'sync-started' });
  });
  
  // إخطار العملاء لإجراء المزامنة
  clients.forEach(client => {
    client.postMessage({ type: 'sync-complete', time: Date.now() });
  });
}

// ===== الرسائل =====
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') {
    self.skipWaiting();
  }
  if (event.data && event.data.type === 'cache-data') {
    caches.open(DATA_CACHE).then(cache => {
      cache.put(event.data.url, new Response(JSON.stringify(event.data.payload)));
    });
  }
});

// ===== Push Notifications =====
self.addEventListener('push', (event) => {
  if (!event.data) return;
  const data = event.data.json();
  const options = {
    body: data.body,
    icon: './icons/icon-192.png',
    badge: './icons/icon-72.png',
    vibrate: [100, 50, 100],
    data: data.url || './',
    actions: data.actions || []
  };
  event.waitUntil(
    self.registration.showNotification(data.title || 'إشعار', options)
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.notification.data));
});