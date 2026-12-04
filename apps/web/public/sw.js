/* Erudoza service worker — Task 1 of the Combined Plan (Phase 1).
 *
 * One minimal worker serving two jobs: the offline app shell and, later,
 * the on-device smart-search model cache (Task 11). Plain static file, no
 * Workbox, no build-step generation.
 *
 * Cache-ownership contract (standing rule, 2026-11-14): this worker owns
 * exactly two prefix-scoped cache families —
 *   erudoza-shell-         the app shell
 *   erudoza-smart-search-  the AI model cache (reserved; nothing cached yet)
 * Activation deletes ONLY outdated versions inside a family whose version
 * actually changed in this worker release. Foreign caches (any other name)
 * and the other family are never touched: a shell bump leaves every
 * smart-search cache byte-for-byte intact, and vice versa.
 *
 * Update contract: a new worker WAITS. It never calls skipWaiting on
 * install; the only path to skipWaiting is the page posting
 * { type: "SKIP_WAITING" } after the user taps the update prompt.
 *
 * Data contract: API responses are never intercepted or cached — nothing
 * containing student data is ever stored by this worker.
 */

const SHELL_VERSION = "v3";
const SMART_SEARCH_VERSION = "v1";

const SHELL_CACHE = `erudoza-shell-${SHELL_VERSION}`;
const SMART_SEARCH_CACHE = `erudoza-smart-search-${SMART_SEARCH_VERSION}`;
const FAMILY_PREFIXES = [
  { family: "shell", prefix: "erudoza-shell-", current: SHELL_CACHE, version: SHELL_VERSION },
  { family: "smart-search", prefix: "erudoza-smart-search-", current: SMART_SEARCH_CACHE, version: SMART_SEARCH_VERSION },
];

// Records which family versions the last activated worker ran, so cleanup
// can tell which family actually changed. Stored inside the shell cache.
const META_KEY = "/__erudoza_sw_meta__";

// Small cleaned app-shell core. Entry JS/CSS are content-hashed, so they
// are warmed into the shell cache at activation (see warmShellAssets).
const SHELL_CORE = ["/", "/index.html", "/manifest.webmanifest", "/brand/erudoza-mark.png"];

function familyOf(cacheName) {
  for (const entry of FAMILY_PREFIXES) {
    if (cacheName.startsWith(entry.prefix)) return entry;
  }
  return null;
}

async function readActivatedVersions() {
  for (const name of await caches.keys()) {
    const entry = familyOf(name);
    if (!entry || entry.family !== "shell") continue;
    try {
      const cache = await caches.open(name);
      const response = await cache.match(META_KEY);
      if (response) return await response.json();
    } catch {
      // A damaged meta record just means "no record": fall through to the
      // safe default (only the shell family is considered changed).
    }
  }
  return null;
}

async function writeActivatedVersions() {
  const shell = await caches.open(SHELL_CACHE);
  await shell.put(
    META_KEY,
    new Response(
      JSON.stringify({ shell: SHELL_VERSION, "smart-search": SMART_SEARCH_VERSION }),
      { headers: { "Content-Type": "application/json" } },
    ),
  );
}

// Per-family cleanup: delete outdated versions ONLY in families whose
// version changed since the last activation. With no record on file (first
// activation ever), only the shell family is cleaned — the safe direction
// is always "delete less".
//
// VERSION-BUMP DISCIPLINE (load-bearing — read before editing this file):
// because cleanup only reaps a family whose recorded version changed, any
// logic change to this worker MUST bump SHELL_VERSION in the same edit,
// and MUST bump SMART_SEARCH_VERSION as well when the change touches
// smart-search caching. Shipping changed worker logic under an unchanged
// version strands the previous release's caches forever: they are never
// reaped, because as far as this cleanup can tell, that family never
// changed.
async function cleanupOutdatedCaches() {
  const previous = await readActivatedVersions();
  const changedFamilies = new Set();
  if (!previous) {
    changedFamilies.add("shell");
  } else {
    if (previous.shell !== SHELL_VERSION) changedFamilies.add("shell");
    if (previous["smart-search"] !== SMART_SEARCH_VERSION) changedFamilies.add("smart-search");
  }
  for (const name of await caches.keys()) {
    const entry = familyOf(name);
    if (!entry) continue; // foreign cache — never ours to delete
    if (!changedFamilies.has(entry.family)) continue; // other family — intact
    if (name === entry.current) continue; // current version of a changed family
    await caches.delete(name);
  }
}

// Warm the content-hashed entry assets the shell HTML references, so the
// shell is complete offline after the first load.
async function warmShellAssets() {
  try {
    const shell = await caches.open(SHELL_CACHE);
    const index = await shell.match("/index.html");
    if (!index) return;
    const html = await index.text();
    const assetPaths = new Set();
    for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) {
      assetPaths.add(match[1]);
    }
    await Promise.all(
      [...assetPaths].map(async (path) => {
        try {
          await shell.add(path);
        } catch {
          // One missing asset must not fail activation; it can still be
          // cached on first fetch through the fetch handler.
        }
      }),
    );
  } catch {
    // Warming is best-effort; the precached core is the offline guarantee.
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL_CACHE);
      await shell.addAll(SHELL_CORE);
      // Establish the smart-search family (empty for now — Task 11 fills it).
      await caches.open(SMART_SEARCH_CACHE);
      // No skipWaiting: this worker waits until the user accepts the update
      // (or, for the very first worker, until no older worker controls a page).
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await cleanupOutdatedCaches();
      await writeActivatedVersions();
      await warmShellAssets();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    void self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // API responses may contain student data: never intercept, never cache.
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    // Network-first for page loads; any in-app path falls back to the
    // precached shell when the network fails, so a deep link or refresh
    // offline opens the app instead of a browser error page.
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response.ok && (url.pathname === "/" || url.pathname === "/index.html")) {
            const shell = await caches.open(SHELL_CACHE);
            await shell.put("/index.html", response.clone());
          }
          return response;
        } catch {
          const shell = await caches.open(SHELL_CACHE);
          const fallback = await shell.match("/index.html");
          if (fallback) return fallback;
          throw new Error("offline and no shell cached");
        }
      })(),
    );
    return;
  }

  // Same-origin static assets (hashed entry files, icons, manifest):
  // cache-first against the SHELL cache only — never a global caches.match
  // across every cache on the origin, which could serve (or be poisoned
  // by) another family's entries. A miss is fetched once and kept for
  // offline use, but only when the request is static-asset-like; anything
  // else same-origin is a plain network passthrough and is never stored.
  event.respondWith(
    (async () => {
      const shell = await caches.open(SHELL_CACHE);
      const cached = await shell.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && isStaticAsset(url)) {
        await shell.put(request, response.clone());
      }
      return response;
    })(),
  );
});

// What the fetch handler may store in the shell cache: the assets the app
// shell is made of — /assets/ build output, /brand/ imagery, the entry
// document and manifest, and static file extensions wherever they live.
// Deliberately excludes data-like paths (no .json, no extensionless
// routes): those are navigations or API calls, handled above.
const STATIC_EXTENSIONS = [
  ".js", ".mjs", ".css", ".png", ".jpg", ".jpeg", ".gif", ".svg",
  ".webp", ".avif", ".ico", ".woff", ".woff2", ".ttf", ".otf", ".webmanifest",
];

function isStaticAsset(url) {
  const path = url.pathname;
  if (path.startsWith("/assets/") || path.startsWith("/brand/")) return true;
  if (path === "/index.html" || path === "/manifest.webmanifest") return true;
  return STATIC_EXTENSIONS.some((extension) => path.endsWith(extension));
}
