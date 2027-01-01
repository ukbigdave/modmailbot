const assert = require("node:assert/strict");
const test = require("node:test");

// Load the real Thread and Knex queries without reading the operator's config.
require.cache[require.resolve("../src/cfg")] = {
  loaded: true,
  exports: { token: "offline", extraIntents: [], dbType: "sqlite", sqliteOptions: { filename: ":memory:" } },
};
const bot = require("../src/bot");
const db = require("../src/knex");
const Thread = require("../src/data/Thread");
const { THREAD_MESSAGE_TYPE: type } = require("../src/data/constants");

const userId = "100000000000000001";
const dmId = "100000000000000002";

test.before(async () => {
  await db.schema.createTable("blocked_users", table => table.string("user_id"));
  await db.schema.createTable("thread_messages", table => {
    table.increments("id");
    table.string("thread_id");
    table.integer("message_type");
    table.string("dm_message_id");
    table.datetime("created_at").defaultTo(db.fn.now());
  });
});
test.after(() => db.destroy());

function addMessage(thread, messageType, id) {
  return db("thread_messages").insert({ thread_id: thread.id, message_type: messageType, dm_message_id: id });
}

test("a staff-opened thread with only an inbox header does not fetch previous DMs", async t => {
  const thread = new Thread({ id: "new", user_id: userId });
  await addMessage({ id: "older" }, type.FROM_USER, dmId);
  await addMessage(thread, type.SYSTEM, null);
  const openDM = t.mock.method(bot, "getDMChannel", async () => ({ getMessages: async () => [] }));
  await thread.recoverDowntimeMessages();
  assert.equal(openDM.mock.callCount(), 0);
});

for (const id of [null, "", "invalid", "00000000000000000", "012345678901234567", "18446744073709551616"]) {
  test(`skip a reply with missing or malformed DM ID ${JSON.stringify(id)}`, async t => {
    const thread = new Thread({ id: "pending-" + id, user_id: userId });
    await addMessage(thread, type.TO_USER, id);
    const openDM = t.mock.method(bot, "getDMChannel", async () => ({ getMessages: async () => [] }));
    await thread.recoverDowntimeMessages();
    assert.equal(openDM.mock.callCount(), 0);
  });
}

test("recovery forwards only this user's new DMs in order and alerts once", async t => {
  const thread = new Thread({ id: "active", user_id: userId });
  await addMessage(thread, type.FROM_USER, "100000000000000000");
  await addMessage(thread, type.SYSTEM_TO_USER, dmId);
  await addMessage(thread, type.CHAT, null);
  const first = { id: "100000000000000003", author: { id: userId } };
  const second = { id: "100000000000000005", author: { id: userId } };
  const getMessages = t.mock.fn(async () => [second, { author: { id: "bot" } }, first]);
  t.mock.method(bot, "getDMChannel", async () => ({ getMessages }));
  const notice = t.mock.method(thread, "postSystemMessage", async () => {});
  const reply = t.mock.method(thread, "receiveUserReply", async () => {});

  await thread.recoverDowntimeMessages();
  assert.deepEqual(getMessages.mock.calls.map(call => call.arguments), [[50, null, dmId, null]]);
  assert.equal(notice.mock.callCount(), 1);
  assert.deepEqual(reply.mock.calls.map(call => call.arguments), [[first, false], [second, true]]);
});

test("blocked users are skipped even with a valid DM ID", async t => {
  const thread = new Thread({ id: "blocked", user_id: "blocked-user" });
  await db("blocked_users").insert({ user_id: thread.user_id });
  await addMessage(thread, type.FROM_USER, dmId);
  t.mock.method(bot, "getDMChannel", () => assert.fail("unexpected DM lookup"));
  await thread.recoverDowntimeMessages();
});
