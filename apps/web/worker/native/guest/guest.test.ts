// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNativeTestApp, TEST_ORG } from "../test-runtime";

let app: Awaited<ReturnType<typeof createNativeTestApp>>;
beforeEach(async () => { app = await createNativeTestApp(); }, 30_000);
afterEach(async () => { await app?.runtime.dispose(); });

const ORIGIN = { Origin: "https://erudoza.test" };
async function startGuest(extraBody?: unknown) {
  return app.fetch("/api/v1/guest/sessions", {
    method: "POST",
    headers: { ...ORIGIN, "Content-Type": "application/json" },
    body: extraBody === undefined ? undefined : JSON.stringify(extraBody),
  });
}
async function guestCode(): Promise<string> {
  const response = await startGuest();
  expect(response.status).toBe(201);
  const body = await response.json() as { playerCode: string; expiresAt: string };
  expect(typeof body.playerCode).toBe("string");
  expect(body.playerCode.length).toBeGreaterThanOrEqual(6);
  const expiry = Date.parse(body.expiresAt);
  expect(expiry).toBeGreaterThan(Date.now());
  expect(expiry).toBeLessThanOrEqual(Date.now() + 24 * 3600_000 + 60_000);
  return body.playerCode;
}
const asGuest = (code: string) => ({ ...ORIGIN, Authorization: `Bearer ${code}` });
const asGuestCookie = (code: string) => ({ ...ORIGIN, Cookie: `__Host-erudoza.session=${code}` });

describe("guest session issuance", () => {
  it("issues a player code with no personal information and no account session", async () => {
    const usersBefore = await app.db.prepare("SELECT COUNT(*) AS n FROM Users").first<{ n: number }>();
    const sessionsBefore = await app.db.prepare("SELECT COUNT(*) AS n FROM Sessions").first<{ n: number }>();
    const response = await startGuest();
    expect(response.status).toBe(201);
    expect(response.headers.get("set-cookie")).toBeNull();
    const body = await response.json() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["expiresAt", "playerCode"]);
    expect((await app.db.prepare("SELECT COUNT(*) AS n FROM Users").first<{ n: number }>())!.n).toBe(usersBefore!.n);
    expect((await app.db.prepare("SELECT COUNT(*) AS n FROM Sessions").first<{ n: number }>())!.n).toBe(sessionsBefore!.n);
  });

  it("rejects issuance requests carrying unexpected fields", async () => {
    const response = await startGuest({ email: "kid@example.com", name: "Kid" });
    expect(response.status).toBe(400);
  });

  it("stores only the hash of the player code, never the code itself", async () => {
    const code = await guestCode();
    const rows = await app.db.prepare("SELECT * FROM GuestSessions").all<Record<string, unknown>>();
    expect(rows.results.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(rows.results)).not.toContain(code);
  });

  it("denies an unknown code and a missing code", async () => {
    expect((await app.fetch("/api/v1/guest/questions", { headers: ORIGIN })).status).toBe(401);
    expect((await app.fetch("/api/v1/guest/questions", { headers: asGuest("ZZZZZZZZ") })).status).toBe(401);
  });

  it("denies an expired code and deletes its row", async () => {
    const code = await guestCode();
    await app.db.prepare("UPDATE GuestSessions SET expires_at=?").bind(Date.now() - 1000).run();
    expect((await app.fetch("/api/v1/guest/questions", { headers: asGuest(code) })).status).toBe(401);
    const rows = await app.db.prepare("SELECT COUNT(*) AS n FROM GuestSessions").first<{ n: number }>();
    expect(rows!.n).toBe(0);
  });

  it("rate-limits issuance per IP: the 21st issuance in an hour is a 429", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await startGuest()).status).toBe(201);
    }
    expect((await startGuest()).status).toBe(429);
  }, 30_000);

  it("rate-limits failed code attempts per IP while a valid code keeps working", async () => {
    const code = await guestCode();
    for (let i = 0; i < 30; i++) {
      expect((await app.fetch("/api/v1/guest/questions", { headers: asGuest("ZZZZZZZZ") })).status).toBe(401);
    }
    // The 31st failed attempt trips the budget instead of returning a 401.
    expect((await app.fetch("/api/v1/guest/questions", { headers: asGuest("ZZZZZZZZ") })).status).toBe(429);
    // Successful authentication is never charged, so the real code still works.
    expect((await app.fetch("/api/v1/guest/questions", { headers: asGuest(code) })).status).toBe(200);
  }, 30_000);
});

describe("guest scope: the curated sample set and nothing else", () => {
  it("serves only the curated sample set, in the exact served shape, with no evidence or verse text anywhere", async () => {
    const code = await guestCode();
    const response = await app.fetch("/api/v1/guest/questions", { headers: asGuest(code) });
    expect(response.status).toBe(200);
    const raw = await response.text();
    expect(raw).not.toContain("evidence");
    expect(raw).not.toContain("canonicalText");
    const body = JSON.parse(raw) as { questions: Array<Record<string, unknown>> };
    expect(body.questions.length).toBeGreaterThanOrEqual(1);
    expect(body.questions.length).toBeLessThanOrEqual(10);
    for (const q of body.questions) {
      expect(Object.keys(q).sort()).toEqual(["acceptedAnswerText", "book", "chapter", "citation", "id", "questionText"]);
    }
    // No seed evidence sentence may leak: seed fixtures carry a marker string
    // in their bank evidence that must never appear in a guest payload.
    expect(raw).not.toContain("SEED-EVIDENCE");
  });

  it("serves a single sample question by id and 404s an unknown id", async () => {
    const code = await guestCode();
    const list = await (await app.fetch("/api/v1/guest/questions", { headers: asGuest(code) })).json() as { questions: Array<{ id: string }> };
    const one = await app.fetch(`/api/v1/guest/questions/${list.questions[0].id}`, { headers: asGuest(code) });
    expect(one.status).toBe(200);
    expect((await app.fetch("/api/v1/guest/questions/does-not-exist", { headers: asGuest(code) })).status).toBe(404);
  });

  it("denies the guest code on every signed-in surface: me, org data, bank, study, team rooms", async () => {
    const code = await guestCode();
    const cookie = asGuestCookie(code);
    expect((await app.fetch("/api/v1/me", { headers: cookie })).status).toBe(401);
    expect((await app.fetch(`/api/v1/organizations/${TEST_ORG}`, { headers: cookie })).status).toBe(401);
    expect((await app.fetch(`/api/v1/organizations/${TEST_ORG}/content-packs`, { headers: cookie })).status).toBe(401);
    expect((await app.fetch("/api/v1/study/today", { headers: cookie })).status).toBe(401);
    expect((await app.fetch(`/api/v1/organizations/${TEST_ORG}/practice/rooms`, {
      method: "POST", headers: { ...cookie, "Content-Type": "application/json" }, body: JSON.stringify({}),
    })).status).toBe(401);
    // Bearer form is not an account credential either.
    expect((await app.fetch("/api/v1/me", { headers: asGuest(code) })).status).toBe(401);
  });

  it("denies writes on the guest surface itself", async () => {
    const code = await guestCode();
    const response = await app.fetch("/api/v1/guest/questions", {
      method: "POST", headers: { ...asGuest(code), "Content-Type": "application/json" }, body: JSON.stringify({ answer: "x" }),
    });
    expect([404, 405]).toContain(response.status);
  });

  it("guest activity writes no progress, XP, or any Records rows", async () => {
    const before = await app.db.prepare("SELECT COUNT(*) AS n FROM Records").first<{ n: number }>();
    const code = await guestCode();
    await app.fetch("/api/v1/guest/questions", { headers: asGuest(code) });
    const after = await app.db.prepare("SELECT COUNT(*) AS n FROM Records").first<{ n: number }>();
    expect(after!.n).toBe(before!.n);
    const xpKinds = await app.db.prepare("SELECT COUNT(*) AS n FROM Records WHERE kind LIKE '%attempt%' OR kind LIKE '%mastery%' OR kind LIKE '%xp%'").first<{ n: number }>();
    expect(xpKinds!.n).toBe(0);
  });
});
