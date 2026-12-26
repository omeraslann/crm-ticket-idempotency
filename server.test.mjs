import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from './server.mjs';

async function setup(t, options) {
  const app = await startDemo(options);
  t.after(() => app.close());
  async function post({ key = 'one', client = 'shop', body = 'Delivery', path = '' } = {}) {
    const headers = {};
    if (client !== null) headers['X-Client'] = client;
    if (key !== null) headers['Idempotency-Key'] = key;
    const response = await fetch(app.url + path, {
      method: 'POST', headers, body, signal: AbortSignal.timeout(10000)
    });
    return { status: response.status, ...await response.json() };
  }
  return { post, count: app.count, url: app.url };
}

for (const key of [null, 'retry']) {
  test(key ? 'lost response with a key' : 'lost response without a key', async t => {
    const { post, count } = await setup(t, { dropFirstResponse: true });
    await assert.rejects(post({ key }), e => e.cause?.code === 'UND_ERR_SOCKET');
    assert.equal(count(), 1);
    const retry = await post({ key });
    assert.equal(retry.status, key ? 200 : 201);
    assert.equal(count(), key ? 1 : 2);
  });
}

test('changed subject conflicts and leaves the original intact', async t => {
  const { post, count } = await setup(t);
  const first = await post();
  assert.equal(first.status, 201);
  assert.equal((await post({ body: 'Return' })).status, 409);
  assert.deepEqual(await post(), { status: 200, id: first.id });
  assert.equal(count(), 1);
});

test('different keys and different clients represent separate operations', async t => {
  const { post, count } = await setup(t);
  const rows = [await post(), await post({ key: 'two' }), await post({ client: 'other' })];
  assert.ok(rows.every(r => r.status === 201));
  assert.equal(new Set(rows.map(r => r.id)).size, 3);
  assert.equal(count(), 3);
});

test('100 concurrent submissions return one ID', async t => {
  const { post, count } = await setup(t);
  const rows = await Promise.all(Array.from({ length: 100 }, () => post()));
  assert.equal(rows.filter(r => r.status === 201).length, 1);
  assert.equal(rows.filter(r => r.status === 200).length, 99);
  assert.ok(rows.every(r => Number.isInteger(r.id) && r.id === rows[0].id));
  assert.equal(count(), 1);
});

test('invalid input and unsupported routes never write', async t => {
  const { post, count, url } = await setup(t);
  for (const input of [{ client: null }, { key: '' }, { body: ' ' }]) {
    assert.equal((await post(input)).status, 400);
  }
  assert.equal((await post({ body: 'x'.repeat(1025) })).status, 413);
  assert.equal((await post({ path: '/unknown' })).status, 404);
  const get = await fetch(url);
  assert.equal(get.status, 405);
  await get.text();
  assert.equal(count(), 0);
});
