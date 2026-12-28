import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI_APPLY_MAX_PHOTO_BYTES,
  AI_APPLY_MAX_RESUME_BYTES,
  AiApplyStop,
  createAiApplyTransport,
} from '../ai-apply-helpers.js';

const transport = () => createAiApplyTransport({
  timing: { resumeTimeoutMs: 1000 },
  getSettings: async () => ({ apiBase: 'https://jobs.test', connectionToken: 'fixture-token' }),
});

const context = () => ({ runId: 'run-1', runnerId: 'runner-1', packet: {} });

for (const [method, role, contentType, maxBytes, errorMessage] of [
  ['photoFile', 'photo', 'image/png', AI_APPLY_MAX_PHOTO_BYTES, 'The photo is empty or too large.'],
  ['resumeFile', 'resume', 'application/pdf', AI_APPLY_MAX_RESUME_BYTES, 'The résumé file is empty or too large.'],
]) {
  test(`${role} attachments retain scoped authorization and are cached per run`, async (t) => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      requests.push({ url, options });
      return new Response(Uint8Array.of(1, 2, 3), {
        headers: { 'Content-Type': contentType, 'Content-Disposition': 'attachment; filename="upload.bin"' },
      });
    });
    const ctx = context();
    const client = transport();
    const attachment = await client[method](ctx);
    assert.deepEqual(attachment, { role, name: 'upload.bin', type: contentType, base64: 'AQID' });
    assert.strictEqual(await client[method](ctx), attachment);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, `https://jobs.test/api/extension/v1/ai-apply/runs/run-1/${role}`);
    assert.equal(requests[0].options.credentials, 'omit');
    assert.equal(requests[0].options.headers.Authorization, 'Bearer fixture-token');
    assert.equal(requests[0].options.headers['X-AI-Apply-Runner-Id'], 'runner-1');
  });

  for (const size of [0, maxBytes + 1]) {
    test(`${role} attachments reject ${size ? 'oversized' : 'empty'} downloads`, async (t) => {
      t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array(size)));
      const ctx = context();
      await assert.rejects(transport()[method](ctx), { status: 413, message: errorMessage });
      assert.equal(ctx[method], undefined);
    });
  }

  test(`${role} attachment conflicts cancel the run`, async (t) => {
    t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 409 }));
    const ctx = context();
    await assert.rejects(transport()[method](ctx), AiApplyStop);
    assert.equal(ctx.canceled, true);
  });

  test(`F101: ${role} rejects oversized Content-Length upfront without reading the stream`, async (t) => {
    let bodyRead = false;
    t.mock.method(globalThis, 'fetch', async () => ({
      ok: true,
      status: 200,
      headers: new Headers({
        'Content-Type': contentType,
        'Content-Length': String(maxBytes + 1024),
      }),
      body: {
        getReader() {
          bodyRead = true;
          throw new Error('must not start reading stream when Content-Length exceeds maxBytes');
        },
      },
      async arrayBuffer() {
        bodyRead = true;
        return new ArrayBuffer(0);
      },
    }));
    const ctx = context();
    await assert.rejects(transport()[method](ctx), { status: 413, message: errorMessage });
    assert.equal(bodyRead, false);
    assert.equal(ctx[method], undefined);
  });

  test(`F101: ${role} aborts streaming download as soon as chunks exceed maxBytes`, async (t) => {
    let canceled = false;
    let chunksServed = 0;
    const chunkSize = Math.ceil(maxBytes / 2) + 16;
    const stream = new ReadableStream({
      pull(controller) {
        chunksServed += 1;
        controller.enqueue(new Uint8Array(chunkSize));
      },
      cancel() {
        canceled = true;
      },
    });
    t.mock.method(globalThis, 'fetch', async () => new Response(stream, {
      status: 200,
      headers: { 'Content-Type': contentType },
    }));
    const ctx = context();
    await assert.rejects(transport()[method](ctx), { status: 413, message: errorMessage });
    assert.equal(canceled, true, 'reader canceled stream once maxBytes exceeded');
    assert.ok(chunksServed <= 3, `stopped immediately on the chunk crossing maxBytes (served ${chunksServed})`);
  });
}

test('F093 & F094: heartbeat returns immediately on stop/deadline, and postFinish clears pendingFinish on 400/404 but retains on 503', async (t) => {
  let state = {};
  let fetchCalls = 0;
  let nextStatus = 400;
  t.mock.method(globalThis, 'fetch', async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ error: 'err' }), { status: nextStatus });
  });
  const nowRef = { value: 10_000 };
  const client = createAiApplyTransport({
    timing: { heartbeatMs: 1_000, requestTimeoutMs: 1_000, finishRetryMs: 1 },
    now: () => nowRef.value,
    sleep: async () => {},
    runnerId: async () => 'runner-1',
    getSettings: async () => ({ apiBase: 'https://jobs.test', connectionToken: 'fixture-token' }),
    readState: async () => state,
    writeState: async (patch) => {
      state = { ...state, ...patch };
      return state;
    },
  });

  // F093: heartbeat skips network call when stopped, canceled, closedByUser, or past deadline.
  for (const flags of [
    { stopRequested: true },
    { canceled: true },
    { closedByUser: true },
    { deadline: 9_000 },
  ]) {
    await client.heartbeat({
      runId: 'run-1',
      runnerId: 'runner-1',
      lastHeartbeat: 0,
      deadline: 20_000,
      ...flags,
    });
  }
  assert.equal(fetchCalls, 0, 'heartbeat made zero network calls when stopped/canceled/expired');

  // F094: 400/404 clears pendingFinish instead of wedging recovery forever.
  for (const terminalCode of [400, 404]) {
    nextStatus = terminalCode;
    state = { pendingFinish: { runId: 'run-1', body: { outcome: 'failed', runnerId: 'runner-1' } } };
    const delivered = await client.postFinish('run-1', { outcome: 'failed', runnerId: 'runner-1' });
    assert.deepEqual(delivered, { status: terminalCode, run: null }, 'settled: never retried');
    assert.equal(state.pendingFinish, null, `terminal ${terminalCode} clears pendingFinish`);
  }

  // F094: 503 retains pendingFinish for retry.
  nextStatus = 503;
  state = {};
  const retryDelivered = await client.postFinish('run-1', { outcome: 'submitted', runnerId: 'runner-1' });
  assert.equal(retryDelivered, false);
  assert.equal(state.pendingFinish?.runId, 'run-1', 'retryable 503 retains pendingFinish');
});

test('transport surfaces RFC 7807 Problem detail and code on non-2xx responses', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    new Response(
      JSON.stringify({
        type: 'https://linearbits.com/problems/apply-rate-limit',
        title: 'Too Many Requests',
        status: 429,
        detail: 'Daily application limit reached.',
        code: 'daily_limit',
        request_id: 'req-429',
      }),
      { status: 429, headers: { 'Content-Type': 'application/problem+json' } },
    ),
  );
  const client = createAiApplyTransport({
    timing: { requestTimeoutMs: 1000 },
    getSettings: async () => ({ apiBase: 'https://jobs.test', connectionToken: 'fixture-token' }),
  });
  await assert.rejects(
    client.request('/ai-apply/status'),
    (error) => {
      assert.equal(error.status, 429);
      assert.equal(error.message, 'Daily application limit reached.');
      assert.equal(error.code, 'daily_limit');
      return true;
    },
  );
});
