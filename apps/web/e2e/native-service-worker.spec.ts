import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Task 1 (Combined Plan, Phase 1): the minimal service worker.
// Contract under test:
//  - registers from /sw.js and controls the page on second load;
//  - owns exactly two prefix-scoped cache families: erudoza-shell-* and
//    erudoza-smart-search-*; activation deletes ONLY outdated versions
//    within a family whose version changed — foreign caches and the other
//    family are never touched;
//  - navigation requests fall back to the precached shell offline;
//  - a new worker WAITS: the app shows a non-blocking "Update ready"
//    prompt and only reloads after the user taps it.
//
// Simulating a new release (update tests): Playwright's page.route cannot
// intercept service-worker script fetches (verified: 0 route hits), and the
// Miniflare asset server pins each file's ETag at startup, so editing the
// served file in place still answers the browser's update check with 304.
// The honest simulation is a real release flip: stop the fixture server,
// rewrite dist-native/sw.js, restart it — the browser's next update check
// then sees genuinely new bytes from a genuinely new server process.

async function swSource(page: Page): Promise<string> {
  const response = await page.request.get("/sw.js");
  expect(response.ok(), "/sw.js must be served at the app root").toBeTruthy();
  return response.text();
}

function declaredVersion(source: string, constant: string): string {
  const match = source.match(new RegExp(`${constant} = "(v\\d+)"`));
  expect(match, `${constant} must be declared in sw.js`).toBeTruthy();
  return match![1];
}

async function cacheNames(page: Page): Promise<string[]> {
  return page.evaluate(() => caches.keys());
}

async function seedCaches(page: Page, names: string[]) {
  // Seed from a plain asset page on the same origin: no app JS runs there,
  // so no service worker can have activated yet — the seeds provably exist
  // BEFORE the worker's first activation.
  await page.goto("/manifest.webmanifest");
  await page.evaluate(async (cacheNamesToSeed) => {
    for (const name of cacheNamesToSeed) {
      const cache = await caches.open(name);
      await cache.put("/__seed__", new Response(`seed:${name}`));
    }
  }, names);
}

async function waitForActiveWorker(page: Page) {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    if (!registration.active) throw new Error("no active service worker");
  });
}

const DIST_SW_PATH = join(process.cwd(), "dist-native", "sw.js");
let spawnedServer: ChildProcess | null = null;

async function waitForFixtureReady(up: boolean, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch("http://127.0.0.1:8790/ready");
      if (up && response.status === 204) return;
      if (!up && response.status !== 204) return;
    } catch {
      if (!up) return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`fixture server did not become ${up ? "ready" : "down"}`);
}

// Stop the running fixture server, replace the built worker script, and
// start a fresh fixture server — a real release flip (see header note).
// Always leaves a running server behind for the remaining tests.
async function flipFixtureServer(swBody: string) {
  const pidFile = process.env.ERUDOZA_NATIVE_PID_FILE;
  if (pidFile && existsSync(pidFile)) {
    const pid = Number(readFileSync(pidFile, "utf8").trim());
    if (pid) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // Already gone.
      }
    }
  }
  if (spawnedServer) {
    spawnedServer.kill("SIGTERM");
    spawnedServer = null;
  }
  await waitForFixtureReady(false);
  writeFileSync(DIST_SW_PATH, swBody);
  spawnedServer = spawn("node", ["scripts/e2e-native.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env },
    stdio: "ignore",
  });
  await waitForFixtureReady(true);
}

test("(a) worker registers and controls the page on second load", async ({ page }) => {
  const source = await swSource(page);
  const shellVersion = declaredVersion(source, "SHELL_VERSION");

  await page.goto("/");
  await waitForActiveWorker(page);

  await page.reload();
  const controlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
  expect(controlled).toBe(true);

  const names = await cacheNames(page);
  expect(names).toContain(`erudoza-shell-${shellVersion}`);

  // The shell cache holds the precached core plus the warmed entry assets.
  const shellEntries: string[] = await page.evaluate(async (shellName) => {
    const cache = await caches.open(shellName);
    const requests = await cache.keys();
    return requests.map((request) => new URL(request.url).pathname);
  }, `erudoza-shell-${shellVersion}`);
  expect(shellEntries.some((path) => path === "/" || path.endsWith("/index.html"))).toBe(true);
  expect(shellEntries.some((path) => path.startsWith("/assets/"))).toBe(true);
});

test("(b) a foreign cache seeded before activation survives activation untouched", async ({ page }) => {
  await seedCaches(page, ["transformers-cache"]);

  await page.goto("/");
  await waitForActiveWorker(page);

  const names = await cacheNames(page);
  expect(names).toContain("transformers-cache");
  const seedBody = await page.evaluate(async () => {
    const cache = await caches.open("transformers-cache");
    const response = await cache.match("/__seed__");
    return response ? response.text() : null;
  });
  expect(seedBody).toBe("seed:transformers-cache");
});

test("(c) an old erudoza-shell-v1 cache is deleted when the current shell activates", async ({ page }) => {
  const source = await swSource(page);
  const shellVersion = declaredVersion(source, "SHELL_VERSION");
  test.skip(shellVersion === "v1", "current shell is v1; nothing older to clean");

  await seedCaches(page, ["erudoza-shell-v1"]);
  await page.goto("/");
  await waitForActiveWorker(page);

  const names = await cacheNames(page);
  expect(names).not.toContain("erudoza-shell-v1");
  expect(names).toContain(`erudoza-shell-${shellVersion}`);
});

test("(d) cross-family safety: a shell cleanup never touches the smart-search family", async ({ page }) => {
  const source = await swSource(page);
  const smartVersion = declaredVersion(source, "SMART_SEARCH_VERSION");

  // Seed BOTH an outdated shell cache (will be cleaned by shell activation)
  // and smart-search caches — including an outdated smart-search version,
  // which a shell-family cleanup must leave completely intact.
  await seedCaches(page, [
    "erudoza-shell-v1",
    `erudoza-smart-search-${smartVersion}`,
    "erudoza-smart-search-v0",
  ]);
  await page.goto("/");
  await waitForActiveWorker(page);

  const names = await cacheNames(page);
  expect(names).not.toContain("erudoza-shell-v1");
  expect(names).toContain(`erudoza-smart-search-${smartVersion}`);
  expect(names).toContain("erudoza-smart-search-v0");
  const seedBody = await page.evaluate(async (name) => {
    const cache = await caches.open(name);
    const response = await cache.match("/__seed__");
    return response ? response.text() : null;
  }, `erudoza-smart-search-${smartVersion}`);
  expect(seedBody).toBe(`seed:erudoza-smart-search-${smartVersion}`);
});

test("(d2) cross-family safety (reverse): a smart-search cleanup never touches the shell family", async ({ page }) => {
  const source = await swSource(page);
  const shellVersion = declaredVersion(source, "SHELL_VERSION");
  const smartVersion = declaredVersion(source, "SMART_SEARCH_VERSION");
  const nextSmart = `v${Number(smartVersion.slice(1)) + 99}`;
  const bumped = source.replace(
    new RegExp(`SMART_SEARCH_VERSION = "${smartVersion}"`),
    `SMART_SEARCH_VERSION = "${nextSmart}"`,
  );
  expect(bumped).not.toBe(source);

  await page.goto("/");
  await waitForActiveWorker(page);
  await page.reload(); // controlled by the current worker
  await page.evaluate(() => {
    (window as unknown as { __swMarker?: string }).__swMarker = "still-here";
  });

  // Seed a stray OUTDATED shell cache after the current worker activated.
  // A smart-search-family cleanup must leave the whole shell family —
  // current and stray versions alike — completely intact.
  await page.evaluate(async () => {
    const stray = await caches.open("erudoza-shell-v0");
    await stray.put("/__seed__", new Response("seed:erudoza-shell-v0"));
  });

  try {
    // Ship a release that changes ONLY the smart-search version.
    await flipFixtureServer(bumped);
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await registration?.update();
    });

    // Same update contract: the new worker waits for the user's tap.
    await expect(page.getByText("Update ready — tap to reload")).toBeVisible();
    await page.getByRole("button", { name: "Reload" }).click();
    // Wait for the controllerchange reload to finish before evaluating in
    // the page again (an evaluate mid-navigation loses its context).
    await page.waitForFunction(() => {
      const w = window as unknown as { __swMarker?: string };
      return w.__swMarker === undefined;
    });
    await waitForActiveWorker(page);
    // The smart-search family WAS reaped: the new version exists and its
    // previous version is gone once the bumped worker has activated.
    await expect
      .poll(async () => {
        const current = await cacheNames(page);
        return (
          current.includes(`erudoza-smart-search-${nextSmart}`) &&
          !current.includes(`erudoza-smart-search-${smartVersion}`)
        );
      })
      .toBe(true);

    const names = await cacheNames(page);
    // The shell family was NOT reaped: current version and the stray
    // outdated version both survive, seed content byte-for-byte intact.
    expect(names).toContain(`erudoza-shell-${shellVersion}`);
    expect(names).toContain("erudoza-shell-v0");
    const seedBody = await page.evaluate(async () => {
      const cache = await caches.open("erudoza-shell-v0");
      const response = await cache.match("/__seed__");
      return response ? response.text() : null;
    });
    expect(seedBody).toBe("seed:erudoza-shell-v0");
  } finally {
    // Restore the shipped worker script for the remaining tests.
    await flipFixtureServer(source);
  }
});

test("update flow: new worker waits, prompt is non-blocking, tap reloads into the new shell", async ({ page }) => {
  const source = await swSource(page);
  const shellVersion = declaredVersion(source, "SHELL_VERSION");
  const smartVersion = declaredVersion(source, "SMART_SEARCH_VERSION");
  const nextShell = `v${Number(shellVersion.slice(1)) + 1}`;
  const bumped = source.replace(
    new RegExp(`SHELL_VERSION = "${shellVersion}"`),
    `SHELL_VERSION = "${nextShell}"`,
  );
  expect(bumped).not.toBe(source);

  await page.goto("/");
  await waitForActiveWorker(page);
  await page.reload(); // controlled by the current worker
  await page.evaluate(() => {
    (window as unknown as { __swMarker?: string }).__swMarker = "still-here";
  });

  try {
    // Ship the next release: restart the fixture with the bumped worker.
    await flipFixtureServer(bumped);
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await registration?.update();
    });

    // The prompt appears; the page does NOT reload on its own.
    await expect(page.getByText("Update ready — tap to reload")).toBeVisible();
    const marker = await page.evaluate(
      () => (window as unknown as { __swMarker?: string }).__swMarker,
    );
    expect(marker).toBe("still-here");
    // The new worker is installed but WAITING (its cache exists from
    // install — that is normal); the old worker still controls the page
    // and its shell cache is untouched until the tap.
    const waiting = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return registration?.waiting !== null && registration?.waiting !== undefined;
    });
    expect(waiting).toBe(true);
    const namesBeforeTap = await cacheNames(page);
    expect(namesBeforeTap).toContain(`erudoza-shell-${shellVersion}`);

    // Tap → SKIP_WAITING → reload on controllerchange → new shell active,
    // old shell cache deleted, smart-search family untouched.
    await page.getByRole("button", { name: "Reload" }).click();
    await page.waitForFunction(() => {
      const w = window as unknown as { __swMarker?: string };
      return w.__swMarker === undefined;
    });
    await waitForActiveWorker(page);
    await expect
      .poll(() => cacheNames(page))
      .toContain(`erudoza-shell-${nextShell}`);
    const namesAfterTap = await cacheNames(page);
    expect(namesAfterTap).not.toContain(`erudoza-shell-${shellVersion}`);
    expect(namesAfterTap).toContain(`erudoza-smart-search-${smartVersion}`);
  } finally {
    // Restore the shipped worker script for the remaining tests.
    await flipFixtureServer(source);
  }
});

test("update prompt can be dismissed without reloading or losing the session", async ({ page }) => {
  const source = await swSource(page);
  const shellVersion = declaredVersion(source, "SHELL_VERSION");
  const nextShell = `v${Number(shellVersion.slice(1)) + 1}`;
  const bumped = source.replace(
    new RegExp(`SHELL_VERSION = "${shellVersion}"`),
    `SHELL_VERSION = "${nextShell}"`,
  );

  await page.goto("/");
  await waitForActiveWorker(page);
  await page.reload();
  await page.evaluate(() => {
    (window as unknown as { __swMarker?: string }).__swMarker = "still-here";
  });

  try {
    await flipFixtureServer(bumped);
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await registration?.update();
    });

    await expect(page.getByText("Update ready — tap to reload")).toBeVisible();
    await page.getByRole("button", { name: "Later" }).click();
    await expect(page.getByText("Update ready — tap to reload")).toBeHidden();
    const marker = await page.evaluate(
      () => (window as unknown as { __swMarker?: string }).__swMarker,
    );
    expect(marker).toBe("still-here");
  } finally {
    await flipFixtureServer(source);
  }
});

test("honest offline gate: the loaded shell reloads offline with zero network requests", async ({ page, context }) => {
  await page.goto("/");
  await waitForActiveWorker(page);
  await page.reload(); // controlled load; shell core precached + assets warmed

  // Let the page finish loading everything it uses (scroll so lazy imagery
  // is fetched through the worker and kept), then wait until the shell
  // cache actually holds the entry assets and the page imagery.
  await page.evaluate(async () => {
    window.scrollTo(0, document.body.scrollHeight);
    await new Promise((resolve) => setTimeout(resolve, 750));
    window.scrollTo(0, 0);
  });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
  // The offline phase also visits /login, so load it once online too —
  // the gate covers pages that were actually loaded (see header note in
  // the assertions below); a first-ever offline visit to a route whose
  // imagery was never fetched is not part of the shell guarantee.
  await page.goto("/login");
  await page.evaluate(async () => {
    window.scrollTo(0, document.body.scrollHeight);
    await new Promise((resolve) => setTimeout(resolve, 750));
    window.scrollTo(0, 0);
  });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
  await page.goto("/");
  const source = await swSource(page);
  const shellVersion = declaredVersion(source, "SHELL_VERSION");
  await expect
    .poll(
      async () =>
        page.evaluate(async (shellName) => {
          const cache = await caches.open(shellName);
          const requests = await cache.keys();
          const paths = requests.map((request) => new URL(request.url).pathname);
          return (
            paths.some((path) => path.startsWith("/assets/") && path.endsWith(".js")) &&
            paths.some((path) => path.endsWith(".webp"))
          );
        }, `erudoza-shell-${shellVersion}`),
      { timeout: 20_000 },
    )
    .toBe(true);

  const networkResponses: { url: string; fromServiceWorker: boolean }[] = [];
  const failedRequests: string[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin === "http://localhost:8789") {
      networkResponses.push({ url: response.url(), fromServiceWorker: response.fromServiceWorker() });
    }
  });
  page.on("requestfailed", (request) => {
    const url = new URL(request.url());
    if (url.origin === "http://localhost:8789") failedRequests.push(request.url());
  });

  await context.setOffline(true);
  try {
    await page.reload();
    // The shell rendered — the app wordmark is on screen with no network.
    await expect(page.getByTestId("erudoza-wordmark")).toBeVisible();

    // Deep-link navigation offline also lands on the shell, not an error page.
    await page.goto("/login");
    await expect(page.getByTestId("erudoza-wordmark")).toBeVisible();
  } finally {
    await context.setOffline(false);
  }

  // Zero SHELL requests reached the network: every same-origin non-API
  // response was served by the service worker and no shell request failed.
  // /api/ calls are the data plane — never cached by design (Task 1 Step 4:
  // the gate covers the shell only; data that was never fetched is not
  // "offline-available"), so they are partitioned out explicitly, not hidden.
  const shellResponses = networkResponses.filter((entry) => !entry.url.includes("/api/"));
  const shellFailures = failedRequests.filter((url) => !url.includes("/api/"));
  expect(shellFailures).toEqual([]);
  expect(shellResponses.length).toBeGreaterThan(0);
  expect(shellResponses.every((entry) => entry.fromServiceWorker)).toBe(true);
});
