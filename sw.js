/* eslint-disable no-restricted-globals */
/**
 * Offline-First PWA Service Worker for Bé Học Lớp 1
 * Strategy:
 *  - Pre-cache App Shell + core mascot/UI/math SVG assets on install
 *  - Persistent STORY_AUDIO_CACHE (survives app version bumps) for on-demand Neural TTS `.m4a` stories,
 *    with full HTTP 206 Range synthesis so iOS Safari `<audio>` plays offline reliably.
 *  - Cache-First for all static assets (SVG, JS, CSS, JSON) to guarantee zero Lie-Fi lag mid-question
 *  - Fast network-with-timeout (2.5s) + cached shell fallback for navigation requests
 *  - On-demand PRECACHE_LESSON & PRECACHE_STORY_AUDIO message handlers
 */

const SHELL_CACHE = 'be-hoc-lop-1-shell-v61';
const RUNTIME_CACHE = 'be-hoc-lop-1-runtime-v61';
const STORY_AUDIO_CACHE = 'be-hoc-lop-1-story-audio-v4';
const TTS_AUDIO_CACHE = 'be-hoc-lop-1-tts-audio-v4';
const ACTIVE_CACHES = new Set([SHELL_CACHE, RUNTIME_CACHE, STORY_AUDIO_CACHE, TTS_AUDIO_CACHE]);

const SCOPE_URL = new URL(self.registration.scope);
const SCOPE_PATH = SCOPE_URL.pathname.endsWith('/')
  ? SCOPE_URL.pathname
  : `${SCOPE_URL.pathname}/`;
const resolveScoped = (relPath) => new URL(relPath.replace(/^\/+/, ''), SCOPE_URL).href;
const SCOPED_INDEX_URL = resolveScoped('index.html');
const SCOPED_ROOT_URL = resolveScoped('');

const APP_SHELL_URLS = [
  '',
  'index.html',
  'manifest.webmanifest',
  'assets/svg/mascot/mascot-pikachu-rig.svg',
  'assets/svg/ui/ghost-guiding-hand.svg',
  'assets/svg/ui/icon-lightbulb.svg',
  'assets/svg/ui/icon-speaker.svg',
  'assets/svg/ui/icon-star.svg',
  'assets/svg/ui/phone-rotate-90deg.svg',
  'img/math/apple-red.svg',
  'img/math/basket-wood.svg',
  'img/math/cube-blue.svg',
  'img/math/cube-yellow.svg',
  'img/math/cupcake-strawberry.svg',
  'img/math/number-bond-card.svg',
  'img/math/plate-big-small.svg',
  'img/math/ten-frame-10.svg',
].map(resolveScoped);

const OFFLINE_FALLBACK_HTML = `<!doctype html>
<html lang="vi">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Bé Học Lớp 1 — Đang ngoại tuyến</title>
    <style>
      body {
        margin: 0;
        min-height: 100dvh;
        display: grid;
        place-items: center;
        background: #FFFDF7;
        color: #1E293B;
        font-family: system-ui, -apple-system, sans-serif;
        text-align: center;
        padding: 24px;
      }
      .card {
        max-width: 360px;
        background: #FFFFFF;
        border: 2px solid #E2E8F0;
        border-radius: 24px;
        padding: 28px 24px;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.08);
      }
      h1 { font-size: 22px; margin: 0 0 12px; color: #1D6FA5; }
      p { font-size: 16px; line-height: 1.5; margin: 0 0 20px; }
      button {
        min-height: 56px;
        padding: 0 28px;
        border: none;
        border-radius: 16px;
        background: #1D6FA5;
        color: #FFFFFF;
        font-size: 18px;
        font-weight: 700;
        cursor: pointer;
      }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Đang ở chế độ ngoại tuyến</h1>
      <p>Mạng tạm thời chưa sẵn sàng. Bố mẹ kiểm tra kết nối rồi bấm thử lại nhé!</p>
      <button onclick="location.reload()">Thử lại</button>
    </div>
  </body>
</html>`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(
          APP_SHELL_URLS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !ACTIVE_CACHES.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || !Array.isArray(data.urls)) return;

  if (data.type === 'PRECACHE_LESSON' || data.type === 'PRECACHE_STORY_AUDIO') {
    const targetCacheName = data.type === 'PRECACHE_STORY_AUDIO' ? STORY_AUDIO_CACHE : RUNTIME_CACHE;
    const replyPort = event.ports && event.ports[0];
    event.waitUntil(
      caches
        .open(targetCacheName)
        .then((cache) =>
          Promise.allSettled(
            data.urls
              .filter((u) => typeof u === 'string' && u.length > 0)
              .map(async (u) => {
                const req = new Request(u, { method: 'GET' });
                const existing = await cache.match(req);
                if (existing) return;
                const res = await fetch(req);
                if (res && res.status === 200) {
                  await cache.put(req, res);
                }
              })
          )
        )
        .then((results) => {
          const ok = results.every((r) => r.status === 'fulfilled');
          if (replyPort) replyPort.postMessage({ ok });
        })
        .catch(() => {
          if (replyPort) replyPort.postMessage({ ok: false });
        })
    );
  }
});

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Network timeout (Lie-Fi)')), timeoutMs);
    fetch(request)
      .then((response) => {
        clearTimeout(timer);
        resolve(response);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function getRelPath(pathname) {
  return pathname.startsWith(SCOPE_PATH) ? `/${pathname.slice(SCOPE_PATH.length)}` : pathname;
}

function isStoryAudioPath(pathname) {
  const rel = getRelPath(pathname);
  return /^\/audio\/stories(?:-[a-z0-9-]+)?\//.test(rel) && /\.(?:m4a|mp3)$/i.test(rel);
}

function isTtsAudioPath(pathname) {
  const rel = getRelPath(pathname);
  return rel.startsWith('/audio/tts/') && /\.(?:m4a|mp3)$/i.test(rel);
}

function isStaticCacheablePath(pathname) {
  const rel = getRelPath(pathname);
  return (
    rel.startsWith('/assets/') ||
    rel.startsWith('/img/') ||
    rel === '/manifest.webmanifest' ||
    /\.(?:svg|png|webp|jpg|jpeg|js|mjs|css|json|woff2?)$/i.test(rel)
  );
}

/**
 * Build a compliant HTTP 206 Partial Content response from a cached full 200 Response.
 * Required for iOS Safari `<audio>` which always sends `Range: bytes=...` probes.
 */
async function buildRangeResponse(fullResponse, rangeHeader) {
  const buf = await fullResponse.clone().arrayBuffer();
  const total = buf.byteLength;
  const match = /bytes=(\d*)-(\d*)/i.exec(rangeHeader || '');
  if (!match) return fullResponse;

  let start = match[1] ? parseInt(match[1], 10) : 0;
  let end = match[2] ? parseInt(match[2], 10) : total - 1;
  if (Number.isNaN(start)) start = 0;
  if (Number.isNaN(end) || end >= total) end = total - 1;
  if (start > end || start >= total) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${total}` },
    });
  }

  const slice = buf.slice(start, end + 1);
  const headers = new Headers(fullResponse.headers);
  headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
  headers.set('Content-Length', String(slice.byteLength));
  headers.set('Accept-Ranges', 'bytes');
  return new Response(slice, {
    status: 206,
    statusText: 'Partial Content',
    headers,
  });
}

async function handleStoryAudioRequest(request, cacheName = STORY_AUDIO_CACHE) {
  const cache = await caches.open(cacheName);
  const cacheKey = new Request(request.url, { method: 'GET' });
  const rangeHeader = request.headers.get('range');

  const cached = await cache.match(cacheKey);
  if (cached) {
    return rangeHeader ? buildRangeResponse(cached, rangeHeader) : cached;
  }

  try {
    // Fetch full 200 response (without Range) so Cache API accepts & stores it for offline replay
    const fullRes = await fetch(cacheKey);
    if (fullRes && fullRes.status === 200) {
      cache.put(cacheKey, fullRes.clone()).catch(() => {});
      return rangeHeader ? buildRangeResponse(fullRes, rangeHeader) : fullRes;
    }
    return fullRes;
  } catch {
    return new Response('', { status: 503, statusText: 'Offline' });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // 1. Navigation requests: try fast network (anti Lie-Fi 2.5s timeout), fallback to cached shell / offline page
  if (request.mode === 'navigate') {
    event.respondWith(
      fetchWithTimeout(request, 2500)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(SCOPED_INDEX_URL, copy))
              .catch(() => {});
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedIndex =
            (await caches.match(SCOPED_INDEX_URL)) || (await caches.match(SCOPED_ROOT_URL));
          if (cachedIndex) return cachedIndex;
          return new Response(OFFLINE_FALLBACK_HTML, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        })
    );
    return;
  }

  // 2. On-demand Neural TTS story & exercise audio with persistent cache + iOS Safari Range 206 support
  if (isStoryAudioPath(url.pathname)) {
    event.respondWith(handleStoryAudioRequest(request, STORY_AUDIO_CACHE));
    return;
  }
  if (isTtsAudioPath(url.pathname)) {
    event.respondWith(handleStoryAudioRequest(request, TTS_AUDIO_CACHE));
    return;
  }

  // 2b. TTS phrase index JSON: Network-First so newly added voices (e.g. ngoc-linh) are always visible immediately
  if (getRelPath(url.pathname) === '/audio/tts/index.json') {
    event.respondWith(
      fetchWithTimeout(new Request(request.url, { method: 'GET', cache: 'no-cache' }), 2000)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(request.url, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(request.url).then((hit) => hit || new Response('', { status: 503 })))
    );
    return;
  }

  // 3. Cache-First for app shell & static assets (SVG, JS, CSS, JSON)
  if (isStaticCacheablePath(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) {
          return cached;
        }
        return fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
              const copy = networkResponse.clone();
              caches
                .open(RUNTIME_CACHE)
                .then((cache) => cache.put(request, copy))
                .catch(() => {});
            }
            return networkResponse;
          })
          .catch(() => new Response('', { status: 503, statusText: 'Offline' }));
      })
    );
  }
});
