import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TabLock } from '../../extension/lib/tab-lock.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('tasks for one tab run one after another, in order', async () => {
  const lock = new TabLock();
  const log = [];
  const task = (name, ms) => async () => {
    log.push(`${name} start`);
    await sleep(ms);
    log.push(`${name} end`);
    return name;
  };
  const results = await Promise.all([lock.run(1, task('a', 20)), lock.run(1, task('b', 1)), lock.run(1, task('c', 5))]);
  assert.deepEqual(results, ['a', 'b', 'c']);
  assert.deepEqual(log, ['a start', 'a end', 'b start', 'b end', 'c start', 'c end']);
});

test('tasks for different tabs do not wait for each other', async () => {
  const lock = new TabLock();
  const log = [];
  const slow = lock.run(1, async () => {
    await sleep(30);
    log.push('tab 1');
  });
  const fast = lock.run(2, async () => {
    log.push('tab 2');
  });
  await Promise.all([slow, fast]);
  assert.deepEqual(log, ['tab 2', 'tab 1']);
});

test('a failing task rejects but does not block the next one', async () => {
  const lock = new TabLock();
  const failed = lock.run(1, async () => {
    throw new Error('boom');
  });
  const next = lock.run(1, async () => 'still runs');
  await assert.rejects(failed, /boom/);
  assert.equal(await next, 'still runs');
});

test('forgets a tab once its work is done', async () => {
  const lock = new TabLock();
  await Promise.all([lock.run(1, () => sleep(5)), lock.run(2, () => sleep(1))]);
  await sleep(0);
  assert.equal(lock.size, 0);
});
