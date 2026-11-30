const SHELL_CACHE = "ensayo-obras-shell-v3";
const PAGE_CACHE = "ensayo-obras-pages-v3";
const ASSET_CACHE = "ensayo-obras-assets-v3";
const OFFLINE_URL = "/offline";
const PRECACHE_URLS = ["/", "/obras", OFFLINE_URL, "/manifest.webmanifest", "/brand/logo-mark.png", "/icons/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => ![SHELL_CACHE, PAGE_CACHE, ASSET_CACHE].includes(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  const port = event.ports && event.ports[0];

  if (!data || !Array.isArray(data.urls)) {
    return;
  }

  if (data.type === "warm-cache") {
    event.waitUntil(
      warmCache(data.urls, (message) => port?.postMessage(message))
        .then((result) => port?.postMessage({ type: "done", ok: result.ok, bytes: result.bytes }))
        .catch(() => port?.postMessage({ type: "done", ok: false, bytes: 0 })),
    );
    return;
  }

  if (data.type === "clear-cache") {
    event.waitUntil(
      clearUrls(data.urls)
        .then(() => port?.postMessage({ type: "done", ok: true }))
        .catch(() => port?.postMessage({ type: "done", ok: false })),
    );
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;

  if (isSameOrigin && (isAdminPath(url.pathname) || url.pathname.startsWith("/api/"))) {
    return;
  }

  // Next.js RSC payloads (client navigations / prefetches): network only, never cached.
  if (isRscRequest(request, url)) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(handleNavigationRequest(request));
    return;
  }

  if (shouldCacheAsset(request, url)) {
    event.respondWith(request.headers.has("range") ? handleRangeRequest(request) : handleAssetRequest(request));
  }
});

const WARM_CONCURRENCY = 3;
const NAVIGATION_TIMEOUT_MS = 3500;

/**
 * Fetches and caches each url (3 at a time). Pages are always re-fetched; media already in the asset
 * cache is kept as is. A failed fetch still counts as ok when a cached copy exists.
 * Reports {type:"progress", done, total, url, ok, bytes} per url; resolves {ok, bytes}.
 */
async function warmCache(urls, report) {
  const pageCache = await caches.open(PAGE_CACHE);
  const assetCache = await caches.open(ASSET_CACHE);
  const list = [...new Set(urls.filter((value) => typeof value === "string" && value))];
  const total = list.length;
  let done = 0;
  let totalBytes = 0;
  let allOk = true;
  let cursor = 0;

  async function warmOne(input) {
    let url;

    try {
      url = new URL(input, self.location.origin);
    } catch {
      return { ok: false, bytes: 0 };
    }

    const isSameOrigin = url.origin === self.location.origin;

    if (isSameOrigin && (isAdminPath(url.pathname) || url.pathname.startsWith("/api/"))) {
      return { ok: false, bytes: 0 };
    }

    const isPage = isSameOrigin && isDocumentLikeUrl(url);
    const targetCache = isPage ? pageCache : assetCache;
    const request = new Request(url.toString(), {
      mode: isSameOrigin ? "same-origin" : "no-cors",
      credentials: isSameOrigin ? "include" : "omit",
    });

    if (!isPage) {
      const existing = await targetCache.match(request, { ignoreVary: true });

      if (existing) {
        return { ok: true, bytes: await responseBytes(existing) };
      }
    }

    try {
      const response = await fetch(request);

      if (!isCacheableResponse(response)) {
        throw new Error("bad-response");
      }

      const bytes = await responseBytes(response);
      const html = isPage ? await response.clone().text().catch(() => "") : "";
      await targetCache.put(request, response);
      // A page is only usable offline with its JS/CSS/fonts: cache every /_next/static asset it references.
      const extra = html ? await cachePageAssets(html, assetCache) : 0;
      return { ok: true, bytes: bytes + extra };
    } catch {
      const fallback = await targetCache.match(request, { ignoreVary: true });

      if (fallback) {
        return { ok: true, bytes: await responseBytes(fallback) };
      }

      return { ok: false, bytes: 0 };
    }
  }

  async function worker() {
    while (cursor < list.length) {
      const input = list[cursor];
      cursor += 1;
      let result;

      try {
        result = await warmOne(input);
      } catch {
        result = { ok: false, bytes: 0 };
      }

      done += 1;
      totalBytes += result.bytes;

      if (!result.ok) {
        allOk = false;
      }

      try {
        report({ type: "progress", done, total, url: input, ok: result.ok, bytes: result.bytes });
      } catch {
        // port closed: keep caching anyway
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(WARM_CONCURRENCY, total) }, () => worker()));

  return { ok: allOk, bytes: totalBytes };
}

/** Caches the /_next/static assets referenced by a page's HTML (scripts, styles, fonts, lazy chunks in the RSC payload). */
async function cachePageAssets(html, assetCache) {
  const paths = new Set();
  const pattern = /\/_next\/static\/[^"'\\\s)<>]+/g;
  let match;

  while ((match = pattern.exec(html))) {
    paths.add(match[0]);
  }

  let bytes = 0;

  await Promise.all(
    [...paths].map(async (path) => {
      const url = new URL(path, self.location.origin).toString();

      try {
        if (await assetCache.match(url)) {
          return;
        }

        const response = await fetch(url, { credentials: "same-origin" });

        if (response.ok) {
          bytes += await responseBytes(response);
          await assetCache.put(url, response);
        }
      } catch {
        // best effort: a missing chunk only matters offline
      }
    }),
  );

  return bytes;
}

/** Size from Content-Length, else from the blob of a clone (opaque responses report 0). */
async function responseBytes(response) {
  if (response.type === "opaque") {
    return 0;
  }

  const length = Number(response.headers.get("content-length"));

  if (Number.isFinite(length) && length > 0) {
    return length;
  }

  try {
    const blob = await response.clone().blob();
    return blob.size;
  } catch {
    return 0;
  }
}

async function clearUrls(urls) {
  const targets = urls
    .map((input) => {
      try {
        return new URL(input, self.location.origin).toString();
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  const keys = await caches.keys();

  await Promise.all(
    keys.map(async (key) => {
      const cache = await caches.open(key);
      await Promise.all(targets.map((url) => cache.delete(url, { ignoreVary: true, ignoreSearch: false })));
    }),
  );
}

/** Network first (3.5 s), then the cached page, then /offline. A late network response still refreshes the cache. */
async function handleNavigationRequest(request) {
  const pageCache = await caches.open(PAGE_CACHE);

  const network = fetch(request).then(async (response) => {
    if (response.ok && response.type === "basic" && !response.redirected) {
      const html = await response.clone().text().catch(() => "");
      await pageCache.put(request.url, response.clone());
      if (html) {
        void caches.open(ASSET_CACHE).then((assetCache) => cachePageAssets(html, assetCache));
      }
    }

    return response;
  });
  // Avoid unhandled rejections when the timeout wins and the network later fails.
  network.catch(() => undefined);

  const timeout = new Promise((resolve) => {
    setTimeout(() => resolve(null), NAVIGATION_TIMEOUT_MS);
  });

  try {
    const response = await Promise.race([network, timeout]);

    if (response) {
      return response;
    }
  } catch {
    // network error: fall back below
  }

  const cachedResponse = (await pageCache.match(request.url, { ignoreVary: true })) || (await caches.match(request.url, { ignoreVary: true }));

  if (cachedResponse) {
    return cachedResponse;
  }

  // Nothing cached yet: if it was only slow, keep waiting for the network.
  try {
    return await network;
  } catch {
    const offlineResponse = await caches.match(OFFLINE_URL);
    return offlineResponse || Response.error();
  }
}

async function handleAssetRequest(request) {
  const assetCache = await caches.open(ASSET_CACHE);
  const cachedResponse = await assetCache.match(request);

  if (cachedResponse) {
    void fetchAndCache(request, assetCache);
    return cachedResponse;
  }

  try {
    return await fetchAndCache(request, assetCache);
  } catch {
    return cachedResponse || Response.error();
  }
}

async function handleRangeRequest(request) {
  const assetCache = await caches.open(ASSET_CACHE);
  const cachedResponse = await assetCache.match(request.url, { ignoreVary: true });

  if (!cachedResponse) {
    return fetch(request);
  }

  const rangeHeader = request.headers.get("range");
  const range = parseRangeHeader(rangeHeader);

  if (!range) {
    return cachedResponse;
  }

  const blob = await cachedResponse.blob();
  const start = range.start ?? Math.max(blob.size - (range.end ?? blob.size), 0);
  const end = range.start === undefined ? blob.size - 1 : Math.min(range.end ?? blob.size - 1, blob.size - 1);

  if (start >= blob.size || end < start) {
    return new Response(null, {
      status: 416,
      headers: {
        "Content-Range": `bytes */${blob.size}`,
      },
    });
  }

  const headers = new Headers(cachedResponse.headers);
  const slicedBlob = blob.slice(start, end + 1, headers.get("Content-Type") || undefined);

  headers.set("Accept-Ranges", "bytes");
  headers.set("Content-Length", String(slicedBlob.size));
  headers.set("Content-Range", `bytes ${start}-${end}/${blob.size}`);

  return new Response(slicedBlob, {
    status: 206,
    statusText: "Partial Content",
    headers,
  });
}

async function fetchAndCache(request, cache) {
  const response = await fetch(request);

  if (isCacheableResponse(response)) {
    await cache.put(request, response.clone());
  }

  return response;
}

function shouldCacheAsset(request, url) {
  if (url.origin === self.location.origin) {
    return true;
  }

  return ["image", "audio", "video", "font"].includes(request.destination);
}

function isDocumentLikeUrl(url) {
  return !/\.[a-z0-9]+$/i.test(url.pathname);
}

function isRscRequest(request, url) {
  return request.headers.get("RSC") === "1" || url.searchParams.has("_rsc") || request.headers.has("Next-Router-Prefetch");
}

function isAdminPath(pathname) {
  return pathname.startsWith("/admin") || pathname.startsWith("/api/admin");
}

function parseRangeHeader(rangeHeader) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader || "");

  if (!match) {
    return null;
  }

  const start = match[1] ? Number(match[1]) : undefined;
  const end = match[2] ? Number(match[2]) : undefined;

  if (
    (start === undefined && end === undefined) ||
    (start !== undefined && !Number.isSafeInteger(start)) ||
    (end !== undefined && !Number.isSafeInteger(end))
  ) {
    return null;
  }

  return { start, end };
}

function isCacheableResponse(response) {
  return response.ok || response.type === "opaque";
}
