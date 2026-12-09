import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinWaitingRoom } from '../index.js';

function sockets() {
  const urls = [];
  class WS { constructor(u) { urls.push(u); } send() {} close() {} }
  return { urls, WS };
}

const fetch = async () => new Response(JSON.stringify({}), { status: 503 });

test('the default host sends the socket through the edge', async () => {
  const { urls, WS } = sockets();
  const r = joinWaitingRoom({ key: 'k1', room: 'drop', storage: null, WebSocket: WS, fetch });
  await new Promise((res) => setTimeout(res, 10));
  r.leave();
  assert.ok(urls[0].startsWith('wss://ws-edge.hibira.io/app/k1?'), urls[0]);
  assert.match(urls[0], /client=hibira-waiting-room/);
});

test('a custom host keeps its own socket host', async () => {
  const { urls, WS } = sockets();
  const r = joinWaitingRoom({ key: 'k1', room: 'drop', host: 'http://localhost:8080', storage: null, WebSocket: WS, fetch });
  await new Promise((res) => setTimeout(res, 10));
  r.leave();
  assert.ok(urls[0].startsWith('ws://localhost:8080/app/k1?'), urls[0]);
});

test('a code that skips the line takes the pass at once', async () => {
  const { WS } = sockets();
  const calls = [];
  const f = async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : null;
    calls.push({ url, body });
    if (url.endsWith('/join')) return new Response(JSON.stringify({ room: 'drop', state: 'open', admitted: 0, issued: 0, waiting: 0, admit_per_minute: 1, channel: 'c', at: 1, ticket: 'T', number: 0, priority: true }), { status: 201 });
    if (url.endsWith('/pass')) return new Response(JSON.stringify({ pass: 'P', number: 0, expires_at: 'x' }), { status: 200 });
    return new Response('{}', { status: 503 });
  };
  const turn = await new Promise((resolve) => {
    joinWaitingRoom({ key: 'k1', room: 'drop', code: 'PRESS2026', storage: null, WebSocket: WS, fetch: f, onTurn: resolve });
  });
  assert.equal(turn.pass, 'P');
  assert.deepEqual(calls[0].body, { code: 'PRESS2026' });
  assert.deepEqual(calls[1].body, { ticket: 'T' });
});

test('a refused code in an invite-only room reaches onError with its code', async () => {
  const { WS } = sockets();
  const f = async () => new Response(JSON.stringify({ error: 'code_used_up', message: 'used' }), { status: 403 });
  const err = await new Promise((resolve) => {
    joinWaitingRoom({ key: 'k1', room: 'drop', code: 'X', storage: null, WebSocket: WS, fetch: f, onError: resolve });
  });
  assert.equal(err.code, 'code_used_up');
});
