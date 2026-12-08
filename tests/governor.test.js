// Unit tests for the ?detfps=auto rate governor (no browser needed).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../js/governor.js');

test('governor: battery caps the rate when low and not charging', async () => {
  const { RateGovernor } = await load();
  const g = new RateGovernor({ maxFps: 10 });
  assert.equal(g.cap, 10);
  g.setBattery(0.25, false);
  assert.deepEqual([g.cap, g.reason], [5, 'BATTERY']);
  g.setBattery(0.1, false);
  assert.equal(g.cap, 3);
  g.setBattery(0.1, true);
  assert.deepEqual([g.cap, g.reason], [10, '']);
});

test('governor: sustained slow passes (heat) step the cap down, recovery steps it back up', async () => {
  const { RateGovernor } = await load();
  const g = new RateGovernor({ maxFps: 10 });
  let t = 0;
  const run = (ms, seconds) => {
    for (let i = 0; i < seconds * 10; i++) g.noteInference(ms, (t += 100));
  };
  run(80, 5); // cool: best ~80 ms
  assert.equal(g.cap, 10);
  run(100, 20); // 1.25x: not hot
  assert.equal(g.cap, 10);
  run(160, 5); // hot, but not for 10 s yet
  assert.equal(g.cap, 10);
  run(160, 8);
  assert.deepEqual([g.cap, g.reason], [8, 'HEAT']);
  run(160, 40); // keeps stepping down, never below 3
  assert.equal(g.cap, 3);
  run(85, 20); // cooled, but recovery needs 30 s
  assert.equal(g.cap, 3);
  run(85, 15);
  assert.equal(g.cap, 5);
  run(85, 200);
  assert.deepEqual([g.cap, g.reason], [10, '']);
});

test('governor: a phone already hot at start is caught using the best kept from an earlier visit', async () => {
  const { RateGovernor } = await load();
  let t = 0;
  const run = (g, ms, seconds) => {
    for (let i = 0; i < seconds * 10; i++) g.noteInference(ms, (t += 100));
  };
  // Without a kept best, a phone that is slow from the first pass looks normal.
  const fresh = new RateGovernor({ maxFps: 10 });
  run(fresh, 160, 30);
  assert.equal(fresh.cap, 10);
  // With one (80 ms from a cool visit), the same passes read as heat.
  const g = new RateGovernor({ maxFps: 10 });
  g.remember(80);
  run(g, 160, 12);
  assert.deepEqual([g.cap, g.reason], [8, 'HEAT']);
  // Kept value: a faster visit replaces it; a slower one moves it 20% of the way.
  assert.equal(g.toKeep(200), g.sessionBest);
  assert.ok(Math.abs(g.toKeep(80) - (80 * 0.8 + 160 * 0.2)) < 0.5, String(g.toKeep(80)));
  assert.equal(new RateGovernor().toKeep(80), null); // too few passes to say
});
