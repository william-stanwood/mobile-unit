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
