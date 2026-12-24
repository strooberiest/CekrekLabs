// @vitest-environment node
import { EventEmitter } from 'node:events';
import { Readable, Writable } from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPaymentPublicServer } from '../../server/paymentPublicServer.mjs';

const UNPAID_SESSION_ID = 'bp-public-unpaid-regression';

afterEach(() => {
  delete process.env.VITEST_ENFORCE_PAYMENT;
  delete process.env.BOOTH_OPERATOR_PIN;
  fs.rmSync(path.join(process.cwd(), '.booth-runtime', 'sessions', UNPAID_SESSION_ID), {
    recursive: true,
    force: true,
  });
});

function dispatchHttp(server, { method = 'GET', url = '/', body = null }) {
  return new Promise((resolve, reject) => {
    const rawBody = body === null ? '' : JSON.stringify(body);
    const req = Readable.from(rawBody ? [Buffer.from(rawBody)] : []);
    req.method = method;
    req.url = url;
    req.headers = rawBody ? { 'content-type': 'application/json' } : {};
    req.socket = { remoteAddress: '127.0.0.1', encrypted: false };

    const chunks = [];
    const res = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        callback();
      },
    });
    res.statusCode = 200;
    res.setHeader = () => {};
    res.getHeader = () => undefined;
    res.on('finish', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      resolve({ status: res.statusCode, text, json: () => JSON.parse(text) });
    });
    res.on('error', reject);

    if (!(server instanceof EventEmitter)) {
      reject(new Error('Expected http.Server instance'));
      return;
    }
    server.emit('request', req, res);
  });
}

describe('Payment + paid booth public server boundary', () => {
  it('serves booth health while keeping admin and gallery routes closed', async () => {
    const server = createPaymentPublicServer();

    const booth = await dispatchHttp(server, { url: '/api/booth/health' });
    expect(booth.status).toBe(200);
    expect(booth.json()).toMatchObject({ ok: true });

    for (const forbiddenPath of [
      '/api/admin/auth/bootstrap-status',
      '/api/catalog/sync',
      '/api/gallery/not-a-real-token',
    ]) {
      const response = await dispatchHttp(server, { url: forbiddenPath });
      expect(response.status).toBe(404);
    }
  });

  it('exposes PIN-protected operator recovery without opening unrelated APIs', async () => {
    process.env.BOOTH_OPERATOR_PIN = 'test-only-pin';
    const server = createPaymentPublicServer();
    const response = await dispatchHttp(server, {
      method: 'POST',
      url: '/api/payments/operator/recover',
      body: {
        operatorPin: 'wrong-test-pin',
        action: 'list',
      },
    });

    expect(response.status).toBe(403);
    expect(response.json().error).toMatch(/PIN/i);
  });

  it('keeps booth session creation payment-gated', async () => {
    process.env.VITEST_ENFORCE_PAYMENT = 'true';
    const server = createPaymentPublicServer();
    const response = await dispatchHttp(server, {
      method: 'POST',
      url: '/api/booth/print',
      body: {
        sessionId: 'bp-public-unpaid-regression',
        digitalPng: 'data:image/png;base64,iVBORw0KGgo=',
        printSheet4RPng: 'data:image/png;base64,iVBORw0KGgo=',
      },
    });
    expect(response.status).toBe(402);
  });
});