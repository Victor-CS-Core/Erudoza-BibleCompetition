// @vitest-environment node
import { expect, it } from "vitest";
import { createNativeTestApp, TEST_ORG, TEST_USER } from "../test-runtime";
import { pbkdf2Sync, randomBytes } from "node:crypto";

// Regression suite for store:onboarding-invitations/last-owner-check-then-act-race.
// A barrier on the owner-count SELECT (via the harness's beforeD1Statement
// hook) forces the interleaving the finding describes: both Owners' guards
// observe a count of 2 before either UPDATE runs. The conditional UPDATE
// must then let exactly one of the two mutations apply, leaving one active
// Owner. Per plan §5b this test must FAIL against the unfixed tree in the
// hand-off environment (both mutations apply, zero Owners remain); the fix
// commit is provisional until that sequencing check passes.

let armed = false;
let arrivals = 0;
let gate!: Promise<void>;
let openGate!: () => void;
// The gate is single-use: once resolved it stays resolved, so each test must
// install a fresh one — a shared resolved gate silently disables the barrier
// for every later test in the file (the second case then serializes and can
// pass even against the unfixed code).
function resetBarrier() {
  arrivals = 0;
  gate = new Promise<void>((resolve) => (openGate = resolve));
}
resetBarrier();
async function barrier(sql: string) {
  if (!armed || !sql.startsWith("SELECT COUNT(*)") || !sql.includes("role='Owner'")) return;
  arrivals++;
  if (arrivals >= 2) openGate();
  // Release on both arrivals; the timeout only guards against a hang if a
  // request errors before reaching its count query.
  await Promise.race([gate, new Promise((resolve) => setTimeout(resolve, 15000))]);
}

const post = (app: Awaited<ReturnType<typeof createNativeTestApp>>, path: string, data: unknown) =>
  app.fetch(`/api/v1${path}`, { method: "POST", headers: { Origin: "https://erudoza.test", "Content-Type": "application/json" }, body: JSON.stringify(data) });

async function createOwner(app: Awaited<ReturnType<typeof createNativeTestApp>>, userName: string, password: string) {
  const salt = randomBytes(16), hash = `pbkdf2:${salt.toString("base64")}:${pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("base64")}`;
  const userId = crypto.randomUUID();
  await app.db.prepare("INSERT INTO Users(id,org_id,user_name,display_name,kind,role,password_hash,credential_version) VALUES(?,?,?,?,?,?,?,?)")
    .bind(userId, TEST_ORG, userName, userName, "Adult", "Owner", hash, "v1").run();
  return userId;
}
async function loginAs(app: Awaited<ReturnType<typeof createNativeTestApp>>, userName: string, password: string) {
  const response = await post(app, "/auth/login", { identifier: userName, password });
  expect(response.status).toBe(200);
  return response.headers.get("set-cookie")!.split(";")[0];
}
async function activeOwners(app: Awaited<ReturnType<typeof createNativeTestApp>>) {
  const row = await app.db.prepare("SELECT COUNT(*) AS c FROM Users WHERE org_id=? AND kind='Adult' AND role='Owner' AND active=1").bind(TEST_ORG).first<{ c: number }>();
  return row?.c ?? 0;
}

async function setup() {
  const app = await createNativeTestApp({ beforeD1Statement: barrier });
  // Exactly two active Owners in the org: the seeded test user steps down to
  // Admin so owners A and B are the only ones.
  await app.db.prepare("UPDATE Users SET role='Admin' WHERE id=?").bind(TEST_USER).run();
  const a = await createOwner(app, "owner-a", "Testing!567890");
  const b = await createOwner(app, "owner-b", "Testing!567890");
  const cookieA = await loginAs(app, "owner-a", "Testing!567890");
  const cookieB = await loginAs(app, "owner-b", "Testing!567890");
  expect(await activeOwners(app)).toBe(2);
  return { app, a, b, cookieA, cookieB };
}

it("two Owners concurrently demoting each other leave exactly one active Owner", async () => {
  const { app, a, b, cookieA, cookieB } = await setup();
  try {
    resetBarrier(); armed = true;
    const patch = (cookie: string, userId: string) => app.fetch(`/api/v1/organizations/${TEST_ORG}/coaches/${userId}/role`, { method: "PATCH", headers: { Origin: "https://erudoza.test", "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ role: "Admin" }) });
    const [resA, resB] = await Promise.all([patch(cookieA, b), patch(cookieB, a)]);
    armed = false;
    expect([resA.status, resB.status].sort()).toEqual([200, 403]);
    expect(await activeOwners(app)).toBe(1);
  } finally { await app.runtime.dispose(); }
}, 120_000);

it("two Owners concurrently removing each other leave exactly one active Owner", async () => {
  const { app, a, b, cookieA, cookieB } = await setup();
  try {
    resetBarrier(); armed = true;
    const remove = (cookie: string, userId: string) => app.fetch(`/api/v1/organizations/${TEST_ORG}/coaches/${userId}`, { method: "DELETE", headers: { Origin: "https://erudoza.test", Cookie: cookie } });
    const [resA, resB] = await Promise.all([remove(cookieA, b), remove(cookieB, a)]);
    armed = false;
    expect([resA.status, resB.status].sort()).toEqual([204, 403]);
    expect(await activeOwners(app)).toBe(1);
  } finally { await app.runtime.dispose(); }
}, 120_000);
