// @vitest-environment node
import { expect, it } from "vitest";
import { createNativeTestApp, TEST_ORG } from "../test-runtime";

// Regression suite for onboarding/accept-direct@claim-not-rechecked-in-batch,
// adopted from the audit's preserved race test (run-1/agents/verifier-auth/
// scratch/race.test.ts) with assertions for the fixed behavior: the claim
// re-verifies the full eligibility predicate (liveInvitation + 20-adult cap)
// inside the batch, so a state change during the password-hash window — or
// an org that reached the adult cap after the invitation was created —
// rejects the accept and creates no account.
// Per plan §5b these tests must FAIL against the unfixed tree in the
// hand-off environment; the fix commit is provisional until that sequencing
// check passes.

const jsonHeaders = (cookie?: string) => ({ Origin: "https://erudoza.test", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) });

function gate() {
  let entered!: () => void, release!: () => void;
  const enteredP = new Promise<void>((r) => (entered = r));
  const releaseP = new Promise<void>((r) => (release = r));
  return { enteredP, release, fn: async () => { entered(); await releaseP; } };
}

async function setup(gateFn?: () => Promise<void>) {
  const app = await createNativeTestApp({ beforePasswordHash: gateFn });
  const owner = (await app.login()).headers.get("set-cookie")!.split(";")[0];
  return { app, owner };
}

async function makeInvite(app: Awaited<ReturnType<typeof createNativeTestApp>>, owner: string, email: string, role = "Owner") {
  const created = await app.fetch(`/api/v1/organizations/${TEST_ORG}/coach-invitations`, { method: "POST", headers: jsonHeaders(owner), body: JSON.stringify({ email, role }) });
  expect(created.status).toBe(201);
  const body = (await created.json()) as { id: string; inviteUrl: string };
  return { id: body.id, token: body.inviteUrl.split("#")[1] };
}

const acceptReq = (app: Awaited<ReturnType<typeof createNativeTestApp>>, token: string) =>
  app.fetch("/api/v1/auth/invitation/accept-direct", { method: "POST", headers: jsonHeaders(), body: JSON.stringify({ token, displayName: "Race Coach", password: "Testing!567890", ageConfirmed: true }) });

const userRow = async (app: Awaited<ReturnType<typeof createNativeTestApp>>, email: string) =>
  app.db.prepare("SELECT id,role,kind,active FROM Users WHERE email=?").bind(email).first();

it("rejects the accept when the invitation is revoked during the password-hash window", async () => {
  const g = gate();
  const { app, owner } = await setup(g.fn);
  try {
    const inv = await makeInvite(app, owner, "revoked@example.com");
    const pending = acceptReq(app, inv.token);
    await g.enteredP; // findInvitation has passed; the hash is parked before the batch
    await app.db.prepare("UPDATE CoachInvitations SET status='revoked',delivered=0 WHERE id=?").bind(inv.id).run();
    g.release();
    const res = await pending;
    expect(res.status).toBe(400);
    expect(await userRow(app, "revoked@example.com")).toBeNull();
  } finally { await app.runtime.dispose(); }
}, 120_000);

it("rejects the accept when the invitation expires during the password-hash window", async () => {
  const g = gate();
  const { app, owner } = await setup(g.fn);
  try {
    const inv = await makeInvite(app, owner, "expired@example.com");
    const pending = acceptReq(app, inv.token);
    await g.enteredP;
    await app.db.prepare("UPDATE CoachInvitations SET expires_at=? WHERE id=?").bind(Date.now() - 1000, inv.id).run();
    g.release();
    const res = await pending;
    expect(res.status).toBe(400);
    expect(await userRow(app, "expired@example.com")).toBeNull();
  } finally { await app.runtime.dispose(); }
}, 120_000);

it("rejects the accept when the org reached the 20-adult cap after the invitation was created", async () => {
  const { app, owner } = await setup();
  try {
    const inv = await makeInvite(app, owner, "cap@example.com", "Admin");
    // Fill the org to the 20-adult cap AFTER the invitation was created
    // (the seeded owner is the first adult; 19 fillers reach the cap).
    for (let i = 0; i < 19; i++) {
      const id = crypto.randomUUID();
      await app.db.prepare("INSERT INTO Users(id,org_id,user_name,display_name,kind,role,password_hash,credential_version) VALUES(?,?,?,?,?,?,?,?)")
        .bind(id, TEST_ORG, `filler${i}@example.com`, `Filler ${i}`, "Adult", "Admin", "x", "v1").run();
    }
    const count = await app.db.prepare("SELECT COUNT(*) AS c FROM Users WHERE org_id=? AND kind='Adult' AND active=1").bind(TEST_ORG).first<{ c: number }>();
    expect(count?.c).toBe(20);
    const res = await acceptReq(app, inv.token);
    expect(res.status).toBe(400);
    expect(await userRow(app, "cap@example.com")).toBeNull();
  } finally { await app.runtime.dispose(); }
}, 120_000);
