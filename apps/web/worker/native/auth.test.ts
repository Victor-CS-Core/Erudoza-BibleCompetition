// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import { createNativeTestApp, TEST_ORG, TEST_USER } from "./test-runtime";
import { authenticate } from "./auth";
import type { Env } from "./types";
let app: Awaited<ReturnType<typeof createNativeTestApp>>;
beforeAll(async () => { app = await createNativeTestApp(); }, 30_000);
afterAll(async () => { await app?.runtime.dispose(); });
it("rejects anonymous access and foreign origins", async () => {
  expect((await app.fetch("/api/v1/me")).status).toBe(401);
  expect((await app.fetch("/api/v1/auth/login", { method: "POST", headers: { Origin: "https://evil.test" }, body: JSON.stringify({ identifier: "coach", password: "Testing!123" }) })).status).toBe(403);
});
it("accepts compatible PBKDF2 credentials and revokes existing sessions immediately", async () => {
  const login = await app.login();
  expect(login.status).toBe(200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  expect(login.headers.get("set-cookie")).toContain("HttpOnly");
  expect(login.headers.get("set-cookie")).toContain("Secure");
  expect((await app.fetch("/api/v1/me", { headers: { Cookie: cookie } })).status).toBe(200);
  await app.db.prepare("UPDATE Users SET credential_version = 'revoked' WHERE user_name = 'coach'").run();
  expect((await app.fetch("/api/v1/me", { headers: { Cookie: cookie } })).status).toBe(401);
});
it("does not disclose tenant records to authenticated outsiders", async () => {
  const login = await app.login();
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  expect((await app.fetch("/api/v1/organizations/22222222-2222-4222-8222-222222222222", { headers: { Cookie: cookie } })).status).toBe(403);
  expect((await app.fetch("/api/v1/auth/logout", { method: "POST", headers: { Cookie: cookie, Origin: "https://erudoza.test" } })).status).toBe(204);
  expect((await app.fetch("/api/v1/me", { headers: { Cookie: cookie } })).status).toBe(401);
});
it("checks live practice access with one database statement per authentication", async () => {
  const login = await app.login();
  const request = new Request("https://erudoza.test/room", { headers: { Cookie: login.headers.get("set-cookie")!.split(";")[0] } });
  // Count statements while executing the real bound D1 query; no cached/fabricated rows.
  let queries = 0;
  const env = { DB: { prepare(sql: string) {
    const statement = app.db.prepare(sql);
    return { bind(...values: unknown[]) {
      const bound = statement.bind(...values);
      return { first() { queries++; return bound.first(); } };
    } };
  } } } as unknown as Env;
  await app.db.prepare("INSERT INTO Records(kind,id,org_id,data) VALUES('practice-setting',?,?,?)").bind(TEST_ORG, TEST_ORG, '{"enabled":false}').run();
  await expect(authenticate(request, env, TEST_ORG)).rejects.toMatchObject({ status: 403 });
  expect(queries).toBe(1);
  await app.db.prepare("UPDATE Records SET data=? WHERE kind='practice-setting' AND org_id=?").bind('{"enabled":true}', TEST_ORG).run();
  queries = 0;
  expect((await authenticate(request, env, TEST_ORG)).userId).toBe(TEST_USER);
  expect(queries).toBe(1);
  queries = 0;
  await expect(authenticate(request, env, "22222222-2222-4222-8222-222222222222")).rejects.toMatchObject({ status: 403 });
  expect(queries).toBe(1);
  await app.db.prepare("DELETE FROM Records WHERE kind='practice-setting' AND org_id=?").bind(TEST_ORG).run();
  queries = 0;
  expect((await authenticate(request, env, TEST_ORG)).userId).toBe(TEST_USER);
  expect(queries).toBe(1);
});

const DAY = 24 * 3600_000;
async function loginWith(body: Record<string, unknown>) {
  return app.fetch("/api/v1/auth/login", { method: "POST", headers: { Origin: "https://erudoza.test", "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
async function sessionRow(userName: string) {
  return app.db.prepare("SELECT s.expires_at, s.last_seen_at FROM Sessions s JOIN Users u ON u.id = s.user_id WHERE u.user_name = ? ORDER BY s.last_seen_at DESC, s.expires_at DESC LIMIT 1").bind(userName).first<{ expires_at: number; last_seen_at: number }>();
}

it("KRONO-78: remembered adult login gets 7 days; default stays 8 hours; cookie matches server expiry", async () => {
  const before = Date.now();
  const remembered = await loginWith({ identifier: "coach", password: "Testing!123", remember: true });
  expect(remembered.status).toBe(200);
  expect(remembered.headers.get("set-cookie")).toContain("Max-Age=604800");
  const row = await sessionRow("coach");
  expect(row!.last_seen_at).toBeGreaterThanOrEqual(before);
  expect(row!.expires_at - row!.last_seen_at).toBeGreaterThan(7 * DAY - 60_000);
  expect(row!.expires_at - row!.last_seen_at).toBeLessThan(7 * DAY + 60_000);
  const plain = await loginWith({ identifier: "coach", password: "Testing!123" });
  expect(plain.headers.get("set-cookie")).toContain("Max-Age=28800");
  const plainRow = await sessionRow("coach");
  expect(plainRow!.expires_at - plainRow!.last_seen_at).toBeLessThan(8 * 3600_000 + 60_000);
});

it("KRONO-78: remember must be the literal boolean true", async () => {
  const res = await loginWith({ identifier: "coach", password: "Testing!123", remember: "true" });
  expect(res.status).toBe(200);
  expect(res.headers.get("set-cookie")).toContain("Max-Age=28800");
});

it("KRONO-78: remembered student login gets 30 days", async () => {
  await app.db.prepare("INSERT INTO Users(id,org_id,user_name,display_name,kind,role,password_hash,credential_version) SELECT 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', org_id, 'student1', 'Student One', 'Student', 'Student', password_hash, 'v1' FROM Users WHERE user_name = 'coach'").run();
  const res = await loginWith({ identifier: "student1", password: "Testing!123", remember: true });
  expect(res.status).toBe(200);
  expect(res.headers.get("set-cookie")).toContain("Max-Age=2592000");
  const row = await sessionRow("student1");
  expect(row!.expires_at - row!.last_seen_at).toBeGreaterThan(30 * DAY - 60_000);
  expect(row!.expires_at - row!.last_seen_at).toBeLessThan(30 * DAY + 60_000);
});

it("KRONO-78: idle window rejects a session untouched for 15 days and restamps one touched 13 days ago", async () => {
  const login = await loginWith({ identifier: "student1", password: "Testing!123", remember: true });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  await app.db.prepare("UPDATE Sessions SET last_seen_at = ? WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'").bind(Date.now() - 13 * DAY).run();
  expect((await app.fetch("/api/v1/me", { headers: { Cookie: cookie } })).status).toBe(200);
  const restamped = await sessionRow("student1");
  expect(Date.now() - restamped!.last_seen_at).toBeLessThan(60_000);
  await app.db.prepare("UPDATE Sessions SET last_seen_at = ? WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'").bind(Date.now() - 15 * DAY).run();
  expect((await app.fetch("/api/v1/me", { headers: { Cookie: cookie } })).status).toBe(401);
});

it("KRONO-78: live sessions are capped at 10 and the newest login still authenticates", async () => {
  let newestCookie = "";
  for (let i = 0; i < 11; i++) {
    await app.db.prepare("DELETE FROM LoginLimits").run(); // the per-minute login cap is tested elsewhere; isolate the session cap here
    const res = await loginWith({ identifier: "student1", password: "Testing!123", remember: true });
    expect(res.status).toBe(200);
    newestCookie = res.headers.get("set-cookie")!.split(";")[0];
  }
  const count = await app.db.prepare("SELECT COUNT(*) AS n FROM Sessions WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' AND expires_at > ?").bind(Date.now()).first<{ n: number }>();
  expect(count!.n).toBe(10);
  expect((await app.fetch("/api/v1/me", { headers: { Cookie: newestCookie } })).status).toBe(200);
});

it("KRONO-78: a remembered session still dies on credential rotation and on logout", async () => {
  const login = await loginWith({ identifier: "student1", password: "Testing!123", remember: true });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  expect((await app.fetch("/api/v1/me", { headers: { Cookie: cookie } })).status).toBe(200);
  await app.db.prepare("UPDATE Users SET credential_version = 'rotated' WHERE user_name = 'student1'").run();
  expect((await app.fetch("/api/v1/me", { headers: { Cookie: cookie } })).status).toBe(401);
  await app.db.prepare("UPDATE Users SET credential_version = 'v1' WHERE user_name = 'student1'").run();
  const relogin = await loginWith({ identifier: "student1", password: "Testing!123", remember: true });
  const cookie2 = relogin.headers.get("set-cookie")!.split(";")[0];
  expect((await app.fetch("/api/v1/auth/logout", { method: "POST", headers: { Cookie: cookie2, Origin: "https://erudoza.test" } })).status).toBe(204);
  expect((await app.fetch("/api/v1/me", { headers: { Cookie: cookie2 } })).status).toBe(401);
});
