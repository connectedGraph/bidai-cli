import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  BidaiClient,
  SIGN_KEYS,
  buildSortedQuery,
  createBidaiServer,
  resolveApiBase,
  signRequest,
} from '../src/index.js';

test('buildSortedQuery matches frontend qe() lexicographical sorting', () => {
  assert.equal(buildSortedQuery(), '');
  assert.equal(buildSortedQuery({}), '');
  assert.equal(
    buildSortedQuery({ parent_id: -1, page_size: 50, page: 1, ignored: undefined, nil: null }),
    '?page=1&page_size=50&parent_id=-1',
  );
  assert.equal(
    buildSortedQuery({ tag: ['b', 'a'], k: 1 }),
    '?k=1&tag=a&tag=b',
  );
});

test('signRequest matches cloud-spa.js rA() HMAC-SHA1 algorithm', () => {
  const ts = 1764355202; // 1764355202 % 5 === 2
  const nonce = '0123456789abcdef412389abcdef0123';
  const urlPath = '/api/cloud/file/list/?page=1&page_size=50&parent_id=-1';

  const getSig = signRequest({ method: 'GET', urlPath, ts, nonce });
  const expectedGet = crypto
    .createHmac('sha1', SIGN_KEYS[ts % 5])
    .update(`${ts}${nonce}${urlPath}`, 'utf8')
    .digest('hex');

  assert.equal(getSig.ts, String(ts));
  assert.equal(getSig.nonce, nonce);
  assert.equal(getSig.sign, expectedGet);

  const postBody = { file_id_list: [101, 102] };
  const postPath = '/api/cloud/file/delete/';
  const postSig = signRequest({ method: 'POST', urlPath: postPath, body: postBody, ts, nonce });
  const expectedPost = crypto
    .createHmac('sha1', SIGN_KEYS[ts % 5])
    .update(`${ts}${nonce}${postPath}${JSON.stringify(postBody)}`, 'utf8')
    .digest('hex');
  assert.equal(postSig.sign, expectedPost);
});

test('resolveApiBase routes /api/async/* to async and others to sync', () => {
  assert.equal(resolveApiBase('/api/cloud/file/list/'), 'sync');
  assert.equal(resolveApiBase('/api/async/cloud/file/pre-create/'), 'async');
  assert.equal(resolveApiBase('/api/async/cloud/file/pre-create/', 'sync'), 'sync');
});

test('BidaiClient attaches headers, signature and routes to sync/async', async () => {
  const seen: Array<{ url: string; headers: Record<string, string>; body?: string }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    seen.push({
      url: String(input),
      headers: (init?.headers as Record<string, string>) || {},
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    return new Response(JSON.stringify({ data: [{ id: 1, name: 'test.pdf', file_type: 0 }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const client = new BidaiClient({ token: 'tok_demo_123456', fetchImpl: fakeFetch });
  const listRes = await client.listFiles({ parentId: -1, page: 1, pageSize: 20 });
  assert.equal(listRes.items.length, 1);
  assert.equal(seen[0].url, 'https://api.gaojiua.com/release/api/cloud/file/list/?page=1&page_size=20&parent_id=-1');
  assert.equal(seen[0].headers.Authorization, 'Bearer tok_demo_123456');
  assert.equal(seen[0].headers.AppFingerprint, 'bidai');
  assert.equal(seen[0].headers.PlatformName, 'H5');
  assert.ok(seen[0].headers.sign && seen[0].headers.nonce && seen[0].headers.ts);

  await client.createDirectory({ name: 'Notes', parentId: -1 });
  assert.equal(seen[1].url, 'https://api.gaojiua.com/arelease/api/async/cloud/file/create/');
  assert.equal(seen[1].body, JSON.stringify({ file_type: 1, name: 'Notes', parent_id: -1, file_path: [] }));
});

test('HTTP server exposes health, auth guard, and file routes', async () => {
  const fakeFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ data: [{ id: 42, name: 'lecture.pdf', file_type: 0 }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  const client = new BidaiClient({ token: 'tok_demo_999999', fetchImpl: fakeFetch });
  const server = createBidaiServer(client, { apiKey: 'secret-key' });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const health = await fetch(`${baseUrl}/health`).then((r) => r.json() as Promise<Record<string, unknown>>);
    assert.equal(health.ok, true);
    assert.equal(health.authenticated, true);

    const unauth = await fetch(`${baseUrl}/api/files`);
    assert.equal(unauth.status, 401);

    const filesResp = await fetch(`${baseUrl}/api/files?parent_id=-1`, {
      headers: { Authorization: 'Bearer secret-key' },
    });
    assert.equal(filesResp.status, 200);
    const filesJson = (await filesResp.json()) as { ok: boolean; items: Array<{ id: number }> };
    assert.equal(filesJson.ok, true);
    assert.equal(filesJson.items[0].id, 42);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
