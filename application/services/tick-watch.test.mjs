import test from 'node:test';
import assert from 'node:assert/strict';

import { createTickWatch } from './tick-watch.js';

function watch(options = {}) {
  let time = 0;
  const lines = [];
  let context = 'idle';
  const tickWatch = createTickWatch({ now: () => time, log: { warn: line => lines.push(line) }, context: () => context, ...options });
  return {
    lines,
    setContext: value => { context = value; },
    step: ms => { time += ms; tickWatch.tick(); },
  };
}

test('healthy ticks log nothing', () => {
  const run = watch();
  for (let index = 0; index < 1000; index += 1) {
    run.step(50);
  }
  assert.deepEqual(run.lines, []);
});

test('slow ticks are gathered and reported once, with the context at the worst one', () => {
  const run = watch({ slowMs: 250, reportEveryMs: 10000 });
  run.step(50);
  run.setContext('building ice_caves@74 writing 120/884');
  run.step(900);
  run.setContext('idle');
  run.step(300);
  for (let index = 0; index < 400; index += 1) {
    run.step(50);
  }
  assert.equal(run.lines.length, 1);
  assert.match(run.lines[0], /^Slow ticks: 2 in the last 1\d s, worst 900 ms, 1100 ms behind; at the worst: building ice_caves@74 writing 120\/884$/);
});

test('the first tick never counts, and a failing context is reported, not thrown', () => {
  const lines = [];
  let time = 100000;
  const tickWatch = createTickWatch({ now: () => time, log: { warn: line => lines.push(line) }, context: () => { throw new Error('boom'); }, reportEveryMs: 1000 });
  tickWatch.tick();
  time += 600;
  tickWatch.tick();
  time += 2000;
  tickWatch.tick();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /worst 2000 ms.*context failed: Error: boom/);
});
