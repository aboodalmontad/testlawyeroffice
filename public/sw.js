// sw.js - Unified Service Worker for Offline-First Lawyer Management App
const CACHE_NAME = "lawyer-app-cache-v2026-12-28";

// The list of URLs to cache (App Shell). Will be populated dynamically during build by generate-sw.js.
const urlsToCache = [
  "/",
  "/index.html",
  "/manifest.json",
  "/icon.svg",
  "/apple-touch-icon.png",
  "/pwa-192x192.png",
  "/pwa-512x512.png",
  "/pwa-maskable-512x512.png",
  "/icon-192.jpg",
  "/icon-512.jpg",
  "/logo.jpg",
  "https://fonts.googleapis.com/css2?family=Cairo:wght@600;700;800;900&family=Tajawal:wght@400;500;700;800&display=swap",
  "https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap",
  "https://cdn.tailwindcss.com",
];

function isSensitiveOrBypassedRequest(request, url) {
  // Never cache non-GET requests
  if (request.method !== "GET") return true;

  // Never cache requests carrying auth headers
  if (request.headers && request.headers.has("Authorization")) return true;

  // Never cache Supabase Auth, REST, Storage, Realtime, or local API routes
  if (
    url.hostname.includes("supabase.co") ||
    url.pathname.includes("/auth/v1/") ||
    url.pathname.includes("/rest/v1/") ||
    url.pathname.includes("/storage/v1/") ||
    url.pathname.startsWith("/api/")
  ) {
    return true;
  }

  // Never cache connectivity probe (version.json) or SW itself
  if (
    url.pathname.endsWith("/version.json") ||
    url.pathname === "version.json" ||
    url.pathname.endsWith("sw.js")
  ) {
    return true;
  }

  // Bypass Vite dev/HMR assets
  if (
    url.pathname.includes("@vite") ||
    url.pathname.includes("?import") ||
    url.pathname.includes("__vite_ping") ||
    url.pathname.endsWith(".ts") ||
    url.pathname.endsWith(".tsx")
  ) {
    return true;
  }

  return false;
}

function isCacheableResponse(response) {
  if (!response) return false;
  if (response.status !== 200 && response.type !== "opaque") return false;
  const cacheControl = (response.headers?.get("Cache-Control") || "").toLowerCase();
  if (cacheControl.includes("no-store") || cacheControl.includes("private")) {
    return false;
  }
  return true;
}

self.addEventListener("install", (event) => {
  self.skipWaiting();

  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const uniqueUrls = Array.from(new Set(urlsToCache));
      await Promise.all(
        uniqueUrls.map(async (url) => {
          try {
            const req = new Request(url, {
              mode: url.startsWith("http") ? "cors" : "same-origin",
              credentials: url.startsWith("http") ? "omit" : "same-origin",
            });
            const response = await fetch(req);
            if (isCacheableResponse(response)) {
              await cache.put(url, response.clone());
            }
          } catch (error) {
            console.warn(`SW precache skipped for ${url}:`, error);
          }
        })
      );
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames.map((cacheName) => {
            if (cacheName !== CACHE_NAME) {
              return caches.delete(cacheName);
            }
            return Promise.resolve();
          })
        )
      )
      .then(() => self.clients.claim())
    // Note: intentionally do NOT broadcast RELOAD_PAGE_NOW so offline lawyers are never interrupted mid-work.
  );
});

async function matchAppShellFallback(request) {
  const candidates = [request, "/index.html", "./index.html", "/"];
  for (const candidate of candidates) {
    const match = await caches.match(candidate);
    if (match) return match;
  }
  return new Response(
    '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>مكتب المحامي</title></head><body style="font-family:Tajawal,sans-serif;text-align:center;padding:48px"><h2>التطبيق غير متصل بالإنترنت</h2><p>يرجى فتح التطبيق مرة واحدة مع وجود اتصال بالإنترنت لتجهيزه للعمل دون اتصال.</p></body></html>',
    {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    }
  );
}

self.addEventListener("fetch", (event) => {
  let url;
  try {
    url = new URL(event.request.url);
  } catch {
    return;
  }

  if (isSensitiveOrBypassedRequest(event.request, url)) {
    return;
  }

  // Handle Cross-Origin requests securely (only fonts & Tailwind CDN)
  const isCrossOrigin = url.origin !== self.location.origin;
  const allowedOrigins = [
    "cdn.tailwindcss.com",
    "fonts.googleapis.com",
    "fonts.gstatic.com",
  ];
  const isAllowedOrigin = allowedOrigins.some((origin) =>
    url.hostname.includes(origin)
  );
  if (isCrossOrigin && !isAllowedOrigin) {
    return;
  }

  // Navigation requests: Network first with timeout (4s) to handle flaky/lie-fi connections, then cached App Shell fallback
  if (event.request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const controller =
          typeof AbortController !== "undefined" ? new AbortController() : null;
        const timeoutId = controller
          ? setTimeout(() => controller.abort(), 4000)
          : null;
        try {
          const response = await fetch(
            event.request,
            controller ? { signal: controller.signal } : undefined
          );
          if (timeoutId) clearTimeout(timeoutId);
          if (isCacheableResponse(response)) {
            const cache = await caches.open(CACHE_NAME);
            cache.put("/index.html", response.clone()).catch(() => {});
          }
          return response;
        } catch {
          if (timeoutId) clearTimeout(timeoutId);
          return matchAppShellFallback(event.request);
        }
      })()
    );
    return;
  }

  // Static Assets (JS, CSS, Images, Fonts, Manifest): Cache-first with Network Fallback
  event.respondWith(
    (async () => {
      const cachedResponse = await caches.match(event.request, {
        ignoreVary: true,
      });
      if (cachedResponse) {
        return cachedResponse;
      }

      try {
        const networkResponse = await fetch(event.request);
        if (isCacheableResponse(networkResponse)) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(event.request, networkResponse.clone()).catch(() => {});
        }
        return networkResponse;
      } catch {
        return new Response("Offline Resource Unavailable", {
          status: 503,
          statusText: "Offline",
        });
      }
    })()
  );
});

// Background Sync: notify active clients to run Smart Incremental Sync
self.addEventListener("sync", (event) => {
  if (event.tag === "sync-lawyer-data" || event.tag === "periodic-sync-lawyer-data") {
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => {
          client.postMessage({ type: "TRIGGER_BACKGROUND_SYNC", tag: event.tag });
        });
      })
    );
  }
});

// Periodic Background Sync (where supported)
self.addEventListener("periodicsync", (event) => {
  if (event.tag === "periodic-sync-lawyer-data") {
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => {
          client.postMessage({ type: "TRIGGER_BACKGROUND_SYNC", tag: event.tag });
        });
      })
    );
  }
});

// On-demand App Shell cache warming triggered from Settings or after login
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "CACHE_APP_SHELL_NOW") return;

  event.waitUntil(
    (async () => {
      let cachedCount = 0;
      let ok = false;
      try {
        const cache = await caches.open(CACHE_NAME);
        const uniqueUrls = Array.from(new Set(urlsToCache));
        await Promise.all(
          uniqueUrls.map(async (url) => {
            try {
              const existing = await cache.match(url, { ignoreVary: true });
              if (existing) {
                cachedCount += 1;
                return;
              }
              const req = new Request(url, {
                mode: url.startsWith("http") ? "cors" : "same-origin",
                credentials: url.startsWith("http") ? "omit" : "same-origin",
              });
              const response = await fetch(req);
              if (isCacheableResponse(response)) {
                await cache.put(url, response.clone());
                cachedCount += 1;
              }
            } catch {
              // skip individual failures when offline
            }
          })
        );
        ok = cachedCount > 0;
      } catch {
        ok = false;
      }

      if (event.source && typeof event.source.postMessage === "function") {
        event.source.postMessage({
          type: "APP_SHELL_CACHED",
          ok,
          cachedCount,
          cacheName: CACHE_NAME,
        });
      }
    })()
  );
});
