// SPDX-License-Identifier: MIT-0
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { test } from 'node:test';
import { settings } from '../dist/config.js';
import { createService } from '../dist/service.js';

test('validates startup settings without exposing their values', () => {
  assert.equal(settings({}).port, 8080);
  assert.equal(
    settings({ PORT: '9000', HTTP_IDLE_TIMEOUT: '1500ms' }).idleTimeout,
    1500,
  );
  assert.throws(() => settings({ PORT: 'secret' }), { message: /^PORT / });
  assert.throws(() => settings({ LOG_LEVEL: 'secret' }), {
    message: /^LOG_LEVEL /,
  });
  assert.throws(
    () => settings({ HTTP_READ_HEADER_TIMEOUT: '20s' }),
    /HTTP_READ_HEADER_TIMEOUT/,
  );
});

test('serves probes and bounds streamed bodies', async (t) => {
  const service = createService(
    settings({ LOG_LEVEL: 'error', HTTP_MAX_BODY_BYTES: '16' }),
  );
  t.after(() => service.drain());
  service.app.post('/test-body', {
    schema: {
      body: {
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string' } },
      },
    },
    handler: async () => ({ ok: true }),
  });
  assert.equal(service.ready(), false);
  await service.app.ready();
  const live = await service.app.inject('/healthz');
  assert.equal(live.statusCode, 200);
  assert.equal(live.body, 'ok\n');
  assert.equal(live.headers['cache-control'], 'no-store');
  assert.equal((await service.app.inject('/readyz')).body, 'ok\n');
  assert.equal((await service.app.inject('/missing')).statusCode, 404);
  assert.equal(
    (await service.app.inject({ method: 'POST', url: '/healthz' })).statusCode,
    405,
  );
  assert.equal(
    (
      await service.app.inject({
        method: 'POST',
        url: '/test-body',
        payload: {},
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await service.app.inject({
        method: 'POST',
        url: '/test-body',
        payload: { name: '1234567890' },
      })
    ).statusCode,
    413,
  );
});

test(
  'correlates concurrent requests and omits sensitive data',
  { timeout: 5000 },
  async (t) => {
    const records = [];
    const ids = new Set();
    const output = new Writable({
      write(chunk, _encoding, callback) {
        const record = JSON.parse(chunk.toString());
        records.push(record);
        if (record.msg === 'request completed') {
          ids.add(record.request_id);
          if (ids.size === 2) this.emit('complete');
        }
        callback();
      },
    });
    const service = createService(settings({}), output);
    t.after(() => service.drain());
    const completed = once(output, 'complete', {
      signal: AbortSignal.timeout(4000),
    });
    const [first, second] = await Promise.all([
      service.app.inject({
        url: '/healthz?token=super-secret',
        headers: {
          'x-request-id': 'test-id',
          authorization: 'Bearer super-secret',
        },
      }),
      service.app.inject({
        url: '/healthz',
        headers: { 'x-request-id': 'invalid id' },
      }),
    ]);
    await completed;
    assert.equal(first.headers['x-request-id'], 'test-id');
    assert.match(second.headers['x-request-id'], /^[a-f0-9-]{36}$/);
    const record = records.find((value) => value.request_id === 'test-id');
    assert.equal(record.route, '/healthz');
    assert.equal(record.status, 200);
    assert.equal(typeof record.duration_ms, 'number');
    assert.doesNotMatch(JSON.stringify(records), /super-secret|invalid id/);
  },
);

test(
  'withdraws readiness and lets an in-flight request finish',
  { timeout: 5000 },
  async (t) => {
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const service = createService(settings({ LOG_LEVEL: 'error' }));
    t.after(() => service.drain());
    service.app.get('/test-drain', async () => {
      started.resolve();
      await release.promise;
      return 'finished';
    });
    const address = await service.app.listen({ port: 0, host: '127.0.0.1' });
    const waiting = fetch(address + '/test-drain');
    try {
      await started.promise;
      const drained = service.drain();
      assert.equal(service.ready(), false);
      release.resolve();
      assert.equal(await (await waiting).text(), 'finished');
      await drained;
    } finally {
      release.resolve();
    }
  },
);

test(
  'stops waiting when an active request exceeds the shutdown deadline',
  { timeout: 5000 },
  async () => {
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const service = createService(
      settings({ LOG_LEVEL: 'error', SHUTDOWN_TIMEOUT: '100ms' }),
    );
    service.app.get('/test-stuck', async () => {
      started.resolve();
      await release.promise;
      return 'finished';
    });
    const address = await service.app.listen({ port: 0, host: '127.0.0.1' });
    const waiting = assert.rejects(fetch(address + '/test-stuck'));
    try {
      await started.promise;
      await assert.rejects(service.drain(), /shutdown deadline exceeded/);
      await waiting;
    } finally {
      release.resolve();
    }
  },
);

test('rejects an oversized chunked request on the real listener', async (t) => {
  const service = createService(
    settings({ LOG_LEVEL: 'error', HTTP_MAX_BODY_BYTES: '16' }),
  );
  t.after(() => service.drain());
  service.app.post('/test-body', async () => ({ ok: true }));
  const address = await service.app.listen({ port: 0, host: '127.0.0.1' });
  const response = await fetch(address + '/test-body', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: Readable.from(['{"name":"', '0123456789', '"}']),
    duplex: 'half',
  });
  assert.equal(response.status, 413);
  await response.arrayBuffer();
});
