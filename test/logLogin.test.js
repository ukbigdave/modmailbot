const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs/promises");
const path = require("path");
const os = require("os");
const express = require("express");
const fetch = require("node-fetch");
const { isLogStaff, registerLogRoutes } = require("../src/modules/logLogin");

const userId = "100000000000000001";
const guildId = "100000000000000002";
const member = { roles: ["staff-role"] };
const url = "https://pogo.example";
const log = "/pogo-modmail/test-thread?verbose=1";
const attachment = "/attachments/123/test.txt";

test("PoGo protected routes", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "log-login-"));
  const settingsFile = path.join(dir, "settings.json");
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  function writeSettings(staff, admin) {
    return fs.writeFile(settingsFile, JSON.stringify({ version: 1, guilds: { [guildId]: { roles: { staff, admin } } } }));
  }
  await writeSettings(["staff-role"], ["admin-role"]);
  const guild = { id: guildId, members: new Map([[userId, member]]), shard: { ready: true } };
  let restCalls = 0;
  const bot = { guilds: new Map([[guildId, guild]]), getRESTGuildMember: async (id, target) => {
    assert.equal(id, guildId);
    assert.equal(target, userId);
    restCalls++;
    return member;
  } };
  const login = { clientId: guildId, sessionSecret: "test-only-secret".repeat(3), settingsFile, guildId, logPath: "pogo-modmail" };
  const app = express();
  let exchanges = 0;
  const ok = (_req, res) => res.send("protected content");
  registerLogRoutes(app, { url, logLogin: login }, { logs: ok, attachments: ok }, id => isLogStaff(bot, login, id),
    async (_config, code, callback) => {
      exchanges++;
      assert.equal(code, "mock-code");
      assert.equal(callback, url + "/oauth/discord/callback");
      return userId;
    });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  function get(route, cookieHeader = "") {
    return fetch("http://127.0.0.1:" + server.address().port + route, { headers: { cookie: cookieHeader }, redirect: "manual" });
  }
  function cookie(response, name) {
    const header = response.headers.raw()["set-cookie"].find(line => line.startsWith(name + "="));
    for (const attr of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) assert.ok(header.includes(attr));
    return header.split(";")[0];
  }
  async function begin(route) {
    const response = await get(route);
    assert.equal(response.status, 302);
    const dest = new URL(response.headers.get("location"));
    assert.equal(dest.origin, "https://discord.com");
    assert.equal(dest.searchParams.get("scope"), "identify");
    assert.equal(dest.searchParams.get("redirect_uri"), url + "/oauth/discord/callback");
    return { state: dest.searchParams.get("state"), cookie: cookie(response, "__Host-modmail-state") };
  }

  const pending = await begin(log);
  const other = await begin(attachment);
  assert.notEqual(pending.state, other.state);
  const fileLogin = await get("/oauth/discord/callback?code=mock-code&state=" + other.state, other.cookie);
  assert.equal(fileLogin.status, 303);
  assert.equal(fileLogin.headers.get("location"), new URL(attachment, fileLogin.url).href);
  const callback = "/oauth/discord/callback?code=mock-code&state=" + pending.state;
  for (const wrong of ["", other.cookie, pending.cookie + "x"]) {
    assert.equal((await get(callback, wrong)).status, 403);
  }
  assert.equal(exchanges, 1);
  const response = await get(callback + "&returnTo=https://outside.example", pending.cookie);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), new URL(log, response.url).href);
  const session = cookie(response, "__Host-modmail-session");
  for (const route of [log, "/logs/test-thread", attachment]) {
    const result = await get(route, session);
    assert.equal(result.status, 200);
    assert.match(result.headers.get("cache-control"), /no-store/);
    assert.equal(await result.text(), "protected content");
  }
  assert.equal(restCalls, 0);
  member.roles = [];
  for (const route of [log, attachment]) assert.equal((await get(route, session)).status, 403);
  member.roles = ["admin-role"];
  guild.members.clear();
  assert.equal((await get(log, session)).status, 200);
  assert.equal(restCalls, 1);
  await writeSettings([], []);
  assert.equal((await get(log, session)).status, 403);
  await fs.unlink(settingsFile);
  assert.equal((await get(log, session)).status, 403);
  assert.equal((await get(log, session + "x")).status, 302);
  assert.equal((await get(callback + "&next=//outside.example")).status, 403);
  assert.equal((await get("/logs/%2F%2Foutside.example")).status, 400);
  assert.equal((await get("/logs/%5Coutside.example")).status, 400);
});

test("default routes serve content with login omitted", async t => {
  const app = express();
  const ok = (_req, res) => res.sendStatus(200);
  registerLogRoutes(app, {}, { logs: ok, attachments: ok });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  for (const route of ["/logs/test-thread", attachment]) {
    assert.equal((await fetch("http://127.0.0.1:" + server.address().port + route)).status, 200);
  }
});
