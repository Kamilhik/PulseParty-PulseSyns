import test from "node:test";
import assert from "node:assert/strict";
import { RelayClient } from "../src/transport.js";

test("server clock follows monotonic elapsed time when the computer wall clock jumps", async () => {
  let wall = 1_000_000, mono = 0;
  const relay = new RelayClient("https://rooms.example", async () => {
    mono += 100;
    return Response.json({ snapshot: { version: 1, serverTime: 1_000_100 } });
  }, new AbortController().signal, { wall: () => wall, monotonic: () => mono });
  await relay.call("snapshot");
  assert.equal(relay.rttMs, 100);
  assert.equal(relay.offsetMs, 50);
  const first = relay.now();
  wall += 3_600_000; mono += 20;
  assert.equal(relay.now() - first, 20);
  wall -= 7_200_000; mono += 30;
  assert.equal(relay.now() - first, 50);
});

test("long polling does not treat server wait time as network latency", async () => {
  let mono = 0;
  const relay = new RelayClient("https://rooms.example", async () => {
    mono += 8000;
    return Response.json({ snapshot: { version: 1, serverTime: 9_000 } });
  }, new AbortController().signal, { wall: () => 1000, monotonic: () => mono });
  await relay.call("poll?after=1");
  assert.equal(relay.rttMs, 0);
  assert.equal(relay.offsetMs, 0);
});
