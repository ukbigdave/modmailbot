const assert = require("node:assert/strict");
const test = require("node:test");
const Eris = require("eris");

test("a forwarded DM preserves the snapshot and its source channel", () => {
  const client = new Eris.Client("offline");
  client.on("error", err => { throw err; });
  const packet = {
    op: 0,
    t: "MESSAGE_CREATE",
    d: {
      id: "100000000000000001",
      channel_id: "100000000000000002",
      author: { id: "100000000000000003", username: "sender", discriminator: "0" },
      message_reference: { type: 1, channel_id: "100000000000000004", message_id: "100000000000000005" },
      message_snapshots: [{ message: { type: 0, content: "forwarded text", attachments: [], embeds: [] } }],
    },
  };
  const forwarded = new Eris.Message(packet.d, client);
  const snapshot = forwarded.messageSnapshots[0].message;
  assert.equal(snapshot.id, packet.d.message_reference.message_id);
  assert.equal(snapshot.channel.id, packet.d.message_reference.channel_id);
  assert.equal(snapshot.cleanContent, "forwarded text");
  assert.equal(forwarded.channel.id, packet.d.channel_id);
});

test("a dispatch failure is logged and the shard processes the next dispatch", t => {
  const shard = new Eris.Shard(0, new Eris.Client("offline"));
  const log = t.mock.method(console, "error", () => {});
  const events = [];
  shard.wsEvent = packet => {
    events.push(packet.t);
    if (events.length === 1) throw new Error("fixture");
  };
  shard.onPacket({ op: 0, t: "MESSAGE_CREATE", s: 1 });
  shard.onPacket({ op: 0, t: "MESSAGE_UPDATE", s: 2 });
  assert.deepEqual(events, ["MESSAGE_CREATE", "MESSAGE_UPDATE"]);
  assert.equal(log.mock.callCount(), 1);
  assert.match(log.mock.calls[0].arguments[0], /MESSAGE_CREATE/);
});
