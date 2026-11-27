import { once } from "node:events";
import assert from "node:assert/strict";
import { writeFile, mkdir } from "node:fs/promises";
import { createRelay } from "../server/http.js";
import { RelayClient, abortableDelay, opId } from "../src/transport.js";
import { Synchronizer } from "../src/sync.js";
import type { LocalPlayback, PlayerAdapter } from "../src/player-adapter.js";
import type { Snapshot, Track } from "../shared/protocol.js";

const abort = new AbortController();
const delay = (ms: number) => abortableDelay(ms, abort.signal);
const track = (id: string): Track => ({ trackId: id, albumId: "1", title: "QA", artist: "QA", durationMs: 180000, cover: "" });
class TimedPlayer implements PlayerAdapter {
  state: LocalPlayback = { track: null, positionMs: 0, playing: false, rate: 1, ready: true };
  at = performance.now();
  listeners = new Set<() => void>();
  sample() {
    const now = performance.now();
    if (this.state.playing) this.state.positionMs += now - this.at;
    this.at = now;
    return structuredClone(this.state);
  }
  change(patch: Partial<LocalPlayback>) { this.sample(); Object.assign(this.state, patch); for (const listener of this.listeners) listener(); }
  async read() { await delay(15); const value = this.sample(); await delay(15); return value; }
  async load(value: Track) { this.change({ ready: false }); await delay(180); this.change({ track: value, positionMs: 0, ready: true, playing: true }); }
  async seek(ms: number) { await delay(80); this.change({ positionMs: ms }); }
  async playing(value: boolean) { await delay(45); this.change({ playing: value }); }
  subscribe(wake: () => void) { this.listeners.add(wake); return () => { this.listeners.delete(wake); }; }
}
const { server } = createRelay();
server.listen(0, "127.0.0.1"); await once(server, "listening");
const origin = "http://127.0.0.1:" + (server.address() as { port: number }).port;
const wire = [40, 80, 120].map(latency => async (url: string, init?: RequestInit) => {
  await delay(latency); const response = await fetch(url, init); await delay(latency); return response;
});
const clients = wire.map(fetcher => new RelayClient(origin, fetcher, abort.signal));
const players = clients.map(() => new TimedPlayer());
const syncs: Synchronizer[] = [];
const jobs: Promise<unknown>[] = [];
const errors: string[] = [];
const latest: Snapshot[] = [];
const timings: { action: string; convergenceMs: number }[] = [];
const drifts: number[] = [];
const until = async (condition: () => boolean) => {
  const deadline = performance.now() + 10000;
  while (!condition()) { if (performance.now() > deadline) throw new Error("Convergence deadline exceeded"); await delay(25); }
};
try {
  clients[0].session = (await clients[0].call("rooms", { name: "QA-A" })).session!;
  const invitation = await clients[0].action({ type: "invite", profile: false, opId: opId() });
  for (let i = 1; i < 3; i++) clients[i].session = (await clients[i].call("join", { name: "QA-" + i, invite: invitation.invite })).session!;
  players[0].change({ track: track("123"), positionMs: 10000, playing: true });
  for (let i = 0; i < 3; i++) {
    syncs[i] = new Synchronizer(clients[i], players[i], { thresholdMs: 250, cooldownMs: 1500, seed: i === 0, status: () => {}, notice: () => {} });
    latest[i] = (await clients[i].call("snapshot")).snapshot;
    syncs[i].accept(latest[i]);
    jobs.push(syncs[i].run(abort.signal));
    jobs.push((async () => {
      while (!abort.signal.aborted) {
        try {
          const result = await clients[i].call("poll?after=" + latest[i].revision);
          latest[i] = result.snapshot; syncs[i].accept(result.snapshot);
        } catch (error) { if (!abort.signal.aborted) errors.push(String(error)); return; }
      }
    })());
  }
  const aligned = (leader: number) => {
    const host = players[leader].sample();
    return players.every(player => {
      const state = player.sample();
      return state.track?.trackId === host.track?.trackId && state.playing === host.playing && Math.abs(state.positionMs - host.positionMs) < 250;
    });
  };
  await until(() => aligned(0));
  const change = async (name: string, leader: number, patch: Partial<LocalPlayback>) => {
    const start = performance.now(); players[leader].change(patch);
    await until(() => aligned(leader));
    timings.push({ action: name, convergenceMs: Math.round(performance.now() - start) });
  };
  await change("pause", 0, { playing: false });
  await change("seek-while-paused", 0, { positionMs: 55000 });
  await change("resume", 0, { playing: true });
  await change("track-change", 0, { track: track("456"), positionMs: 0 });
  const handoff = await clients[0].action({ type: "handoff", targetId: clients[1].session!.memberId, opId: opId() });
  for (const sync of syncs) sync.accept(handoff.snapshot);
  await until(() => latest.every(snapshot => snapshot.hostId === clients[1].session!.memberId && snapshot.hostReady));
  await change("new-host-track", 1, { track: track("789"), positionMs: 2000 });
  for (let i = 0; i < 30; i++) {
    const host = players[1].sample();
    for (const j of [0, 2]) drifts.push(Math.abs(players[j].sample().positionMs - host.positionMs));
    await delay(25);
  }
  drifts.sort((a, b) => a - b);
  const result = { method: "three live HTTP clients, simulated clocks/players (not real audio)",
    oneWayNetworkDelayMs: [40, 80, 120], nativeReadRoundTripMs: 30, nativeSeekDelayMs: 80,
    timings, sampleCount: drifts.length, p95DriftMs: Math.round(drifts[Math.floor(drifts.length * .95)]), maxDriftMs: Math.round(drifts.at(-1)!) };
  assert.equal(errors.length, 0, errors.join("\n"));
  assert.ok(result.p95DriftMs <= 250, JSON.stringify(result));
  await mkdir(".shots", { recursive: true }); await writeFile(".shots/sync-latency.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  abort.abort(); for (const sync of syncs) sync.stop();
  await Promise.allSettled(jobs); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
}
