import { afterEach, describe, expect, it, vi } from "vitest";
import swSource from "../../public/sw.js?raw";
import {
  SHELL_CACHE_NAME,
  SHELL_CACHE_PREFIX,
  SMART_SEARCH_CACHE_NAME,
  SMART_SEARCH_CACHE_PREFIX,
  registerServiceWorker,
} from "./serviceWorker";

// The worker script is a plain static file (public/sw.js). These tests load
// its real source and run it against an in-memory Cache Storage so the
// cache-ownership contract is verified against the shipped code, not a copy.

function declared(constant: string): string {
  const match = swSource.match(new RegExp(`${constant} = "([^"]+)"`));
  if (!match) throw new Error(`${constant} not declared in sw.js`);
  return match[1];
}

const SHELL_VERSION = declared("SHELL_VERSION");
const SMART_SEARCH_VERSION = declared("SMART_SEARCH_VERSION");
const SHELL_NAME = `erudoza-shell-${SHELL_VERSION}`;
const SMART_NAME = `erudoza-smart-search-${SMART_SEARCH_VERSION}`;

class FakeCache {
  entries = new Map<string, Response>();
  async put(request: RequestInfo, response: Response) {
    this.entries.set(urlOf(request), response);
  }
  async match(request: RequestInfo) {
    const found = this.entries.get(urlOf(request));
    return found ? found.clone() : undefined;
  }
  async add(url: string) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`add failed for ${url}`);
    await this.put(url, response);
  }
  async addAll(urls: string[]) {
    for (const url of urls) await this.add(url);
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async delete(request: RequestInfo) {
    return this.entries.delete(urlOf(request));
  }
}

function urlOf(request: RequestInfo): string {
  const raw = typeof request === "string" ? request : request.url;
  return new URL(raw, "http://localhost:8789").href;
}

class FakeCacheStorage {
  stores = new Map<string, FakeCache>();
  async open(name: string) {
    let cache = this.stores.get(name);
    if (!cache) {
      cache = new FakeCache();
      this.stores.set(name, cache);
    }
    return cache;
  }
  async keys() {
    return [...this.stores.keys()];
  }
  async delete(name: string) {
    return this.stores.delete(name);
  }
  async match(request: RequestInfo) {
    for (const cache of this.stores.values()) {
      const found = await cache.match(request);
      if (found) return found;
    }
    return undefined;
  }
}

const INDEX_HTML =
  '<html><head><link rel="stylesheet" href="/assets/index-def.css"></head>' +
  '<body><script type="module" src="/assets/index-abc.js"></script></body></html>';

function makeFetch(overrides: Record<string, string> = {}) {
  return vi.fn(async (input: RequestInfo) => {
    const url = urlOf(input);
    const path = new URL(url).pathname;
    if (path in overrides) return new Response(overrides[path], { status: 200 });
    if (path === "/" || path === "/index.html") return new Response(INDEX_HTML, { status: 200 });
    return new Response(`body:${path}`, { status: 200 });
  });
}

type Listener = (event: never) => void;

function loadWorker(source: string, storage: FakeCacheStorage, fetchMock: ReturnType<typeof makeFetch>) {
  const listeners = new Map<string, Listener>();
  const skipWaiting = vi.fn(async () => undefined);
  const claim = vi.fn(async () => undefined);
  const self = {
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    skipWaiting,
    clients: { claim },
    location: { origin: "http://localhost:8789" },
  };
  vi.stubGlobal("caches", storage);
  vi.stubGlobal("fetch", fetchMock);
  new Function("self", source)(self);
  return { listeners, skipWaiting, claim };
}

async function dispatch(listeners: Map<string, Listener>, type: string, event: Record<string, unknown> = {}) {
  const listener = listeners.get(type);
  if (!listener) throw new Error(`no ${type} listener registered`);
  let pending: Promise<unknown> | undefined;
  const fullEvent = {
    ...event,
    waitUntil: (promise: Promise<unknown>) => {
      pending = promise;
    },
  };
  (listener as (e: unknown) => void)(fullEvent);
  if (pending) await pending;
  return fullEvent;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sw.js cache-ownership contract", () => {
  it("module constants match the worker script", () => {
    expect(SHELL_CACHE_PREFIX).toBe("erudoza-shell-");
    expect(SMART_SEARCH_CACHE_PREFIX).toBe("erudoza-smart-search-");
    expect(SHELL_CACHE_NAME).toBe(SHELL_NAME);
    expect(SMART_SEARCH_CACHE_NAME).toBe(SMART_NAME);
  });

  it("install precaches the shell core, creates the smart-search family empty, and never skipWaiting on install", async () => {
    const storage = new FakeCacheStorage();
    const { listeners, skipWaiting } = loadWorker(swSource, storage, makeFetch());

    await dispatch(listeners, "install");

    expect(skipWaiting).not.toHaveBeenCalled();
    expect(await storage.keys()).toEqual(expect.arrayContaining([SHELL_NAME, SMART_NAME]));
    const shell = await storage.open(SHELL_NAME);
    const shellPaths = (await shell.keys()).map((request) => new URL(request.url).pathname);
    expect(shellPaths).toContain("/index.html");
    const smart = await storage.open(SMART_NAME);
    expect(await smart.keys()).toEqual([]);
  });

  it("activate deletes only the outdated shell cache; foreign and smart-search caches survive untouched", async () => {
    const storage = new FakeCacheStorage();
    for (const name of ["transformers-cache", "erudoza-shell-v1", "erudoza-smart-search-v0", SMART_NAME]) {
      const cache = await storage.open(name);
      await cache.put("/__seed__", new Response(`seed:${name}`));
    }
    const { listeners } = loadWorker(swSource, storage, makeFetch());
    await dispatch(listeners, "install");
    await dispatch(listeners, "activate");

    const names = await storage.keys();
    expect(names).not.toContain("erudoza-shell-v1");
    expect(names).toContain(SHELL_NAME);
    expect(names).toContain("transformers-cache");
    // The smart-search family is completely intact — even its outdated
    // version — because this activation changed only the shell family.
    expect(names).toContain("erudoza-smart-search-v0");
    expect(names).toContain(SMART_NAME);
    const foreign = await storage.open("transformers-cache");
    expect(await (await foreign.match("/__seed__"))!.text()).toBe("seed:transformers-cache");
  });

  it("a smart-search version bump cleans only smart-search; the shell family stays completely intact", async () => {
    const storage = new FakeCacheStorage();
    const first = loadWorker(swSource, storage, makeFetch());
    await dispatch(first.listeners, "install");
    await dispatch(first.listeners, "activate");
    // A stray outdated shell cache appears after the first activation.
    const stray = await storage.open("erudoza-shell-v0");
    await stray.put("/__seed__", new Response("seed:shell-v0"));

    const bumpedSource = swSource.replace(
      `SMART_SEARCH_VERSION = "${SMART_SEARCH_VERSION}"`,
      `SMART_SEARCH_VERSION = "v99"`,
    );
    expect(bumpedSource).not.toBe(swSource);
    const second = loadWorker(bumpedSource, storage, makeFetch());
    await dispatch(second.listeners, "install");
    await dispatch(second.listeners, "activate");

    const names = await storage.keys();
    expect(names).toContain("erudoza-smart-search-v99");
    expect(names).not.toContain(SMART_NAME);
    expect(names).toContain(SHELL_NAME);
    expect(names).toContain("erudoza-shell-v0");
  });

  it("SKIP_WAITING message is the only path to skipWaiting", async () => {
    const storage = new FakeCacheStorage();
    const { listeners, skipWaiting } = loadWorker(swSource, storage, makeFetch());
    await dispatch(listeners, "install");
    expect(skipWaiting).not.toHaveBeenCalled();
    await dispatch(listeners, "message", { data: { type: "SKIP_WAITING" } });
    expect(skipWaiting).toHaveBeenCalledTimes(1);
  });

  it("navigation requests fall back to the precached shell when the network fails", async () => {
    const storage = new FakeCacheStorage();
    const failingFetch = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as ReturnType<typeof makeFetch>;
    const worker = loadWorker(swSource, storage, makeFetch());
    await dispatch(worker.listeners, "install");
    await dispatch(worker.listeners, "activate");

    let responded: Promise<Response> | undefined;
    // Node's Request constructor forbids mode "navigate"; the worker only
    // reads method/mode/url, so a plain stub stands in for the real thing.
    const request = {
      method: "GET",
      mode: "navigate",
      url: "http://localhost:8789/student/deep-route",
    } as unknown as Request;
    vi.stubGlobal("fetch", failingFetch);
    const fetchListener = worker.listeners.get("fetch")!;
    (fetchListener as (e: unknown) => void)({
      request,
      respondWith: (promise: Promise<Response>) => {
        responded = promise;
      },
    });
    expect(responded).toBeDefined();
    const response = await responded!;
    expect(await response.text()).toBe(INDEX_HTML);
  });

  it("API requests are never intercepted or cached", async () => {
    const storage = new FakeCacheStorage();
    const worker = loadWorker(swSource, storage, makeFetch());
    await dispatch(worker.listeners, "install");

    let respondWithCalls = 0;
    const request = new Request("http://localhost:8789/api/v1/practice/bootstrap", { method: "GET" });
    const fetchListener = worker.listeners.get("fetch")!;
    (fetchListener as (e: unknown) => void)({
      request,
      respondWith: () => {
        respondWithCalls += 1;
      },
    });
    expect(respondWithCalls).toBe(0);
    const shell = await storage.open(SHELL_NAME);
    const shellPaths = (await shell.keys()).map((r) => new URL(r.url).pathname);
    expect(shellPaths.some((path) => path.startsWith("/api/"))).toBe(false);
  });
});

describe("registerServiceWorker", () => {
  function stubNavigatorServiceWorker(registration: unknown) {
    Object.defineProperty(window.navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn(async () => registration),
        controller: {},
        addEventListener: vi.fn(),
      },
    });
  }

  afterEach(() => {
    delete (window.navigator as unknown as Record<string, unknown>).serviceWorker;
  });

  it("reports a waiting worker through onUpdateReady and posts SKIP_WAITING only when applied", async () => {
    const waiting = { postMessage: vi.fn(), state: "installed" };
    const registration = {
      waiting,
      active: {},
      installing: null,
      addEventListener: vi.fn(),
    };
    stubNavigatorServiceWorker(registration);

    const onUpdateReady = vi.fn();
    const result = await registerServiceWorker({ onUpdateReady });
    expect(result).toBe(registration);
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
    expect(waiting.postMessage).not.toHaveBeenCalled();

    const apply = onUpdateReady.mock.calls[0][0] as () => void;
    apply();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
  });

  it("does not report an update when no worker is waiting", async () => {
    const registration = { waiting: null, active: {}, installing: null, addEventListener: vi.fn() };
    stubNavigatorServiceWorker(registration);
    const onUpdateReady = vi.fn();
    await registerServiceWorker({ onUpdateReady });
    expect(onUpdateReady).not.toHaveBeenCalled();
  });
});
