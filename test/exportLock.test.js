import assert from 'node:assert/strict';
import test from 'node:test';
import { createExportLock } from '../src/exportLock.js';
import { waitLimits } from '../src/imageWait.js';

const never = () => new Promise(() => {});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('the export lock is released after success and failure', async () => {
  let busy = 0;
  const lock = createExportLock({ onBusy: () => busy++ });
  let finish;
  const first = lock.run('a', () => new Promise((resolve) => { finish = resolve; }));
  await sleep(0);
  await lock.run('a', () => assert.fail('ran twice'));
  assert.equal(busy, 1);
  finish();
  await first;
  assert.equal(lock.busy, false);
  await assert.rejects(lock.run('a', () => { throw new Error('broken'); }), /broken/);
  assert.equal(lock.busy, false);
});

test('an export without progress gives the lock back', async (t) => {
  const saved = waitLimits.stalled;
  waitLimits.stalled = 200;
  t.after(() => { waitLimits.stalled = saved; });
  let stalls = 0;
  const lock = createExportLock({ onStalled: () => stalls++ });
  let job;
  await lock.run('a', (given) => { job = given; return never(); });
  assert.equal(stalls, 1);
  assert.equal(lock.busy, false);
  assert.throws(() => job.step(), /abandoned/);
  let ran = false;
  await lock.run('a', async (next) => {
    for (let i = 0; i < 8; i++) { await sleep(50); next.step(); }
    ran = true;
  });
  assert.ok(ran);
  assert.equal(stalls, 1);
});

test('exporting changed content replaces the running export', async () => {
  const lock = createExportLock();
  let old;
  const first = lock.run('a', (given) => { old = given; return never(); });
  await sleep(0);
  let ran = false;
  await lock.run('b', async () => {
    await first;
    assert.equal(lock.busy, true);
    ran = true;
  });
  assert.ok(ran);
  assert.equal(old.live, false);
  assert.equal(lock.busy, false);
});
