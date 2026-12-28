// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleBoothApiRequest } from '../../server/boothService.mjs';
import {
  resetOperatorPinRateLimitForTesting,
  setFintarFetchForTesting,
} from '../../server/paymentService.mjs';
import { createPublicWebhookServer } from '../../server/webhookPublicServer.mjs';

const TEST_WEBHOOK_SECRET = 'whsec_test_cekreklabs_fintar_secret_2026';
const TEST_API_KEY = 'ft_test_cekreklabs_sandbox_key_2026';
const createdOrderIds = [];
const createdSessionIds = [];

function signFintarWebhook(rawBody, secret = TEST_WEBHOOK_SECRET, timestampSec = Math.floor(Date.now() / 1000)) {
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`, 'utf8')
    .digest('hex');
  return `t=${timestampSec},v1=${sig}`;
}

function makeTinyPng() {
  const width = 8;
  const height = 8;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function invokeApi(method, url, bodyOrRaw, headers = {}) {
  const rawPayload =
    typeof bodyOrRaw === 'string'
      ? bodyOrRaw
      : bodyOrRaw
        ? JSON.stringify(bodyOrRaw)
        : '';
  const req = Readable.from(rawPayload ? [Buffer.from(rawPayload, 'utf8')] : []);
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json', ...headers };

  let statusCode = 200;
  let responseBody = '';
  const resHeaders = {};
  const res = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code) {
      statusCode = code;
    },
    setHeader(k, v) {
      resHeaders[k.toLowerCase()] = v;
    },
    write(chunk) {
      if (chunk) responseBody += String(chunk);
    },
    end(chunk) {
      if (chunk) responseBody += String(chunk);
    },
  };

  await handleBoothApiRequest(req, res);
  return {
    statusCode,
    headers: resHeaders,
    raw: responseBody,
    json: responseBody ? JSON.parse(responseBody) : null,
  };
}

describe('Fintar.id Direct API Dynamic QRIS, Signed Webhook Verification & Single-Use Paid Sessions', () => {
  const prevEnv = {};
  const fintarCalls = [];
  const fintarRemoteStore = new Map();
  let txCounter = 0;

  beforeEach(() => {
    resetOperatorPinRateLimitForTesting();
    fintarCalls.length = 0;
    fintarRemoteStore.clear();
    for (const k of [
      'VITEST_ENFORCE_PAYMENT',
      'PAYMENT_ENABLED',
      'FINTAR_MODE',
      'FINTAR_API_KEY',
      'FINTAR_WEBHOOK_SECRET',
      'BASIC_PRICE',
      'PREMIUM_PRICE',
      'PAYMENT_EXPIRY_MINUTES',
      'BOOTH_OPERATOR_PIN',
      'BOOTH_PRINT_MODE',
    ]) {
      prevEnv[k] = process.env[k];
    }

    process.env.VITEST_ENFORCE_PAYMENT = 'true';
    process.env.PAYMENT_ENABLED = 'true';
    process.env.FINTAR_MODE = 'test';
    process.env.FINTAR_API_KEY = TEST_API_KEY;
    process.env.FINTAR_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
    process.env.BASIC_PRICE = '27000';
    process.env.PREMIUM_PRICE = '30000';
    process.env.SESSION_DURATION_SECONDS = '600';
    process.env.OVERTIME_WARNING_SECONDS = '120';
    process.env.OVERTIME_PAYMENT_THRESHOLD_SECONDS = '300';
    process.env.OVERTIME_FEE = '5000';
    process.env.PAYMENT_EXPIRY_MINUTES = '5';
    process.env.BOOTH_OPERATOR_PIN = '1508';
    process.env.BOOTH_PRINT_MODE = 'simulate';

    setFintarFetchForTesting(async (url, init = {}) => {
      const method = (init.method || 'GET').toUpperCase();
      fintarCalls.push({ method, url: String(url), headers: init.headers || {}, body: init.body });

      if (method === 'POST' && String(url).endsWith('/transactions')) {
        const body = JSON.parse(String(init.body || '{}'));
        txCounter += 1;
        const txId = `payreq_sbx_${Date.now()}_${txCounter}`;
        const total = (body.order_items || []).reduce(
          (acc, item) => acc + Number(item.price) * Number(item.quantity || 1),
          0,
        );
        const qrString = `00020101021226670016COM.FINTAR.WWW0118${txId}5405${total}5802ID6304${String(
          1000 + txCounter,
        )}`;
        const expiresAt = new Date(
          Date.now() + Number(body.expires_in_minutes || 5) * 60 * 1000,
        ).toISOString();

        const txRecord = {
          id: txId,
          external_id: body.external_id,
          status: 'pending',
          amount: total,
          currency: 'IDR',
          livemode: false,
          payment_method: 'qris',
          payment: {
            type: 'qr',
            qr_string: qrString,
          },
          instructions: {
            title: 'Pembayaran QRIS Fintar',
            steps: ['Buka aplikasi e-wallet/m-banking', 'Scan QRIS dinamis'],
          },
          expires_at: expiresAt,
        };
        fintarRemoteStore.set(txId, txRecord);

        return {
          ok: true,
          status: 201,
          text: async () => JSON.stringify(txRecord),
          json: async () => txRecord,
        };
      }

      if (method === 'GET' && String(url).includes('/transactions/')) {
        const txId = decodeURIComponent(String(url).split('/transactions/')[1]);
        const found = fintarRemoteStore.get(txId);
        if (!found) {
          return { ok: false, status: 404, json: async () => ({ error: 'not_found' }) };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(found),
          json: async () => found,
        };
      }

      return { ok: false, status: 500, text: async () => '{}' };
    });
  });

  afterEach(() => {
    setFintarFetchForTesting(null);
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  afterAll(() => {
    const ordersDir = path.resolve(process.cwd(), '.booth-runtime', 'payments', 'orders');
    for (const oid of createdOrderIds) {
      fs.rmSync(path.join(ordersDir, `${oid}.json`), { force: true });
    }
    for (const sid of createdSessionIds) {
      fs.rmSync(path.resolve(process.cwd(), '.booth-runtime', 'sessions', sid), {
        recursive: true,
        force: true,
      });
    }
  });

  it('locks package amounts on backend (25000 vs 30000), generates unique dynamic QRIS per transaction, prevents duplicate charges on refresh, and never leaks secrets', async () => {
    const cfgRes = await invokeApi('GET', '/api/payments/config');
    expect(cfgRes.statusCode).toBe(200);
    expect(JSON.stringify(cfgRes.json)).not.toContain(TEST_API_KEY);
    expect(JSON.stringify(cfgRes.json)).not.toContain(TEST_WEBHOOK_SECRET);
    expect(cfgRes.json.packages.BASIC.price).toBe(27000);
    expect(cfgRes.json.packages.PREMIUM.price).toBe(30000);
    expect(cfgRes.json.sessionDurationSeconds).toBe(600);
    expect(cfgRes.json.overtimeWarningSeconds).toBe(120);
    expect(cfgRes.json.overtimePaymentThresholdSeconds).toBe(300);
    expect(cfgRes.json.overtimeFee).toBe(5000);

    // Reject missing/fake empty customer data
    const badCust = await invokeApi('POST', '/api/payments/orders', {
      packageId: 'BASIC',
      customer: { name: 'A' },
    });
    expect(badCust.statusCode).toBe(400);

    // Create BASIC order (even if malicious client sends amount: 1000, backend locks 25000!)
    const basicRes = await invokeApi('POST', '/api/payments/orders', {
      packageId: 'BASIC',
      amount: 1000,
      customer: { name: 'Chalisa', email: 'chalisa@example.com' },
    });
    expect(basicRes.statusCode).toBe(201);
    createdOrderIds.push(basicRes.json.order.orderId);
    expect(basicRes.json.order.amount).toBe(27000);
    expect(basicRes.json.order.qrString).toContain('540527000');

    // Verify Fintar Direct API headers (Bearer key + Idempotency-Key + payment_methods: ["qris"])
    expect(fintarCalls).toHaveLength(1);
    expect(fintarCalls[0].headers.Authorization).toBe(`Bearer ${TEST_API_KEY}`);
    expect(fintarCalls[0].headers['Idempotency-Key']).toMatch(/^idem-CL-BASIC-/);
    expect(JSON.parse(fintarCalls[0].body).payment_methods).toEqual(['qris']);

    // Simulate browser refresh: passing previousOrderId + previousOrderAccessToken reuses pending order (ZERO duplicate Fintar charge!)
    const refreshRes = await invokeApi('POST', '/api/payments/orders', {
      packageId: 'BASIC',
      customer: { name: 'Chalisa', email: 'chalisa@example.com' },
      previousOrderId: basicRes.json.order.orderId,
      previousOrderAccessToken: basicRes.json.orderAccessToken,
    });
    expect(refreshRes.statusCode).toBe(200);
    expect(refreshRes.json.reusedPendingOrder).toBe(true);
    expect(refreshRes.json.order.orderId).toBe(basicRes.json.order.orderId);
    expect(fintarCalls).toHaveLength(1);

    // Create separate PREMIUM order -> unique transaction ID, external ID, and different QRIS string @ 30000!
    const premRes = await invokeApi('POST', '/api/payments/orders', {
      packageId: 'PREMIUM',
      customer: { name: 'Budi Santoso', phone: '081234567890' },
    });
    expect(premRes.statusCode).toBe(201);
    createdOrderIds.push(premRes.json.order.orderId);
    expect(premRes.json.order.amount).toBe(30000);
    expect(premRes.json.order.qrString).not.toBe(basicRes.json.order.qrString);
    expect(premRes.json.order.fintarTransactionId).not.toBe(
      basicRes.json.order.fintarTransactionId,
    );
  });

  it('rejects fake/replayed webhooks, keeps pending orders locked, unlocks automatically on signed payment.paid (succeeded), and prevents reusing a consumed transaction', async () => {
    const createRes = await invokeApi('POST', '/api/payments/orders', {
      packageId: 'PREMIUM',
      customer: { name: 'Riani', email: 'riani@example.com' },
    });
    expect(createRes.statusCode).toBe(201);
    const { order, orderAccessToken } = createRes.json;
    createdOrderIds.push(order.orderId);

    // 1) Unpaid / pending session MUST be blocked from printing (402 Payment Required)
    const pngDataUrl = `data:image/png;base64,${makeTinyPng().toString('base64')}`;
    const unpaidPrint = await invokeApi('POST', '/api/booth/print', {
      sessionId: 'bp-unpaid-attempt-001',
      frameName: 'Test Frame',
      digitalPng: pngDataUrl,
      printSheet4RPng: pngDataUrl,
    });
    expect(unpaidPrint.statusCode).toBe(402);

    // 2) Fake webhook with wrong HMAC signature MUST be rejected (401)
    const validEventObj = {
      id: `evt_paid_${Date.now()}`,
      type: 'payment.paid',
      livemode: false,
      data: {
        payment_request_id: order.fintarTransactionId,
        external_id: order.externalId,
        amount: 30000,
        currency: 'IDR',
        status: 'succeeded',
        paid_at: new Date().toISOString(),
      },
    };
    const rawWebhookBody = JSON.stringify(validEventObj);

    const fakeSigRes = await invokeApi('POST', '/api/webhooks/fintar', rawWebhookBody, {
      'fintar-signature-v1': signFintarWebhook(rawWebhookBody, 'wrong_attacker_secret'),
      'fintar-event-id': validEventObj.id,
    });
    expect(fakeSigRes.statusCode).toBe(401);

    // 3) Replayed webhook outside 5-minute window MUST be rejected (401)
    const oldTs = Math.floor(Date.now() / 1000) - 600;
    const replayRes = await invokeApi('POST', '/api/webhooks/fintar', rawWebhookBody, {
      'fintar-signature-v1': signFintarWebhook(rawWebhookBody, TEST_WEBHOOK_SECRET, oldTs),
      'fintar-event-id': validEventObj.id,
    });
    expect(replayRes.statusCode).toBe(401);

    // 4) Authentic signed `payment.paid` webhook with `status: "succeeded"` unlocks the order!
    const validSig = signFintarWebhook(rawWebhookBody, TEST_WEBHOOK_SECRET);
    const paidWebhookRes = await invokeApi('POST', '/api/webhooks/fintar', rawWebhookBody, {
      'fintar-signature-v1': validSig,
      'fintar-event-id': validEventObj.id,
    });
    expect(paidWebhookRes.statusCode).toBe(200);
    expect(paidWebhookRes.json.deduplicated).toBe(false);

    // 5) Duplicate webhook delivery with same `Fintar-Event-Id` is deduplicated safely
    const dupWebhookRes = await invokeApi('POST', '/api/webhooks/fintar', rawWebhookBody, {
      'fintar-signature-v1': validSig,
      'fintar-event-id': validEventObj.id,
    });
    expect(dupWebhookRes.statusCode).toBe(200);
    expect(dupWebhookRes.json.deduplicated).toBe(true);

    // 6) Order status poll now returns `status: "succeeded"` + single-use `unlockedSession`
    const pollRes = await invokeApi('GET', `/api/payments/orders/${order.orderId}`, null, {
      'x-order-access-token': orderAccessToken,
    });
    expect(pollRes.statusCode).toBe(200);
    expect(pollRes.json.order.status).toBe('succeeded');
    const unlocked = pollRes.json.order.unlockedSession;
    expect(unlocked).toBeTruthy();
    expect(unlocked.paidSessionToken).toBeTruthy();
    createdSessionIds.push(unlocked.sessionId);

    // 7) Booth print API succeeds ONLY with this verified paid session token
    const paidPrint = await invokeApi('POST', '/api/booth/print', {
      sessionId: unlocked.sessionId,
      paymentOrderId: unlocked.orderId,
      paidSessionToken: unlocked.paidSessionToken,
      frameName: 'Paid Strip',
      digitalPng: pngDataUrl,
      printSheet4RPng: pngDataUrl,
    });
    expect(paidPrint.statusCode).toBe(202);

    // 8) Completing the session consumes the payment; attempting to reuse it for a 2nd session FAILS!
    await invokeApi(
      'POST',
      `/api/booth/session/${unlocked.sessionId}/close`,
      {},
      { 'x-booth-session-token': paidPrint.json.sessionToken },
    );

    const verifyAfterClose = await invokeApi('GET', '/api/payments/session/verify', null, {
      'x-payment-order-id': unlocked.orderId,
      'x-payment-session-token': unlocked.paidSessionToken,
    });
    expect(verifyAfterClose.json.valid).toBe(false);
    expect(verifyAfterClose.json.reason).toBe('consumed');

    const reuseAttempt = await invokeApi('POST', '/api/booth/print', {
      sessionId: 'bp-second-session-reuse-attempt',
      paymentOrderId: unlocked.orderId,
      paidSessionToken: unlocked.paidSessionToken,
      frameName: 'Reuse Attempt',
      digitalPng: pngDataUrl,
      printSheet4RPng: pngDataUrl,
    });
    expect(reuseAttempt.statusCode).toBe(409);
  });

  it('quarantines late payments on abandoned/expired orders for PIN-protected operator recovery and isolates public webhook server from all other endpoints', async () => {
    // 1) Customer A starts an order then abandons / lets it get superseded
    const oldOrderRes = await invokeApi('POST', '/api/payments/orders', {
      packageId: 'BASIC',
      customer: { name: 'Pelanggan Lama', phone: '081299998888' },
    });
    const oldOrder = oldOrderRes.json.order;
    createdOrderIds.push(oldOrder.orderId);

    await invokeApi(
      'POST',
      `/api/payments/orders/${oldOrder.orderId}/abandon`,
      {},
      { 'x-order-access-token': oldOrderRes.json.orderAccessToken },
    );

    // Late payment webhook arrives for old abandoned transaction -> saved for operator recovery, NOT auto-unlocked!
    const lateEvent = {
      id: `evt_late_${Date.now()}`,
      type: 'payment.paid',
      livemode: false,
      data: {
        payment_request_id: oldOrder.fintarTransactionId,
        external_id: oldOrder.externalId,
        amount: 27000,
        currency: 'IDR',
        status: 'succeeded',
      },
    };
    const rawLate = JSON.stringify(lateEvent);
    const lateRes = await invokeApi('POST', '/api/webhooks/fintar', rawLate, {
      'fintar-signature-v1': signFintarWebhook(rawLate),
      'fintar-event-id': lateEvent.id,
    });
    expect(lateRes.statusCode).toBe(200);

    const pollAbandoned = await invokeApi('GET', `/api/payments/orders/${oldOrder.orderId}`, null, {
      'x-order-access-token': oldOrderRes.json.orderAccessToken,
    });
    expect(pollAbandoned.json.order.latePaidNeedsRecovery).toBe(true);
    expect(pollAbandoned.json.order.unlockedSession).toBeUndefined();

    // Operator with wrong PIN is rejected (403); valid PIN (1508) recovers the transaction!
    const badPin = await invokeApi('POST', '/api/payments/operator/recover', {
      operatorPin: '0000',
      action: 'unlock',
      orderId: oldOrder.orderId,
    });
    expect(badPin.statusCode).toBe(403);

    const goodPin = await invokeApi('POST', '/api/payments/operator/recover', {
      operatorPin: '1508',
      action: 'unlock',
      externalId: oldOrder.externalId,
    });
    expect(goodPin.statusCode).toBe(200);
    expect(goodPin.json.unlockedSession.packageId).toBe('BASIC');

    // 2) Verify isolated `createPublicWebhookServer()` ONLY exposes /api/webhooks/fintar & /healthz (blocks /api/booth/* & /)
    const pubServer = createPublicWebhookServer();
    const invokePubServer = (method, url) =>
      new Promise((resolve) => {
        const req = Readable.from([]);
        req.method = method;
        req.url = url;
        req.headers = {};
        let code = 200;
        let body = '';
        const res = {
          get statusCode() {
            return code;
          },
          set statusCode(v) {
            code = v;
          },
          setHeader() { },
          end(chunk) {
            if (chunk) body += String(chunk);
            resolve({ status: code, body });
          },
        };
        pubServer.emit('request', req, res);
      });

    const health = await invokePubServer('GET', '/healthz');
    expect(health.status).toBe(200);

    for (const forbiddenPath of ['/', '/frames', '/api/booth/health', '/api/payments/config']) {
      const res = await invokePubServer('GET', forbiddenPath);
      expect(res.status).toBe(404);
    }
  });

  it('mints sessionStartedAt/sessionExpiresAt once on verified payment, ignores duplicate webhooks, and stops timer permanently via POST /api/payments/session/stop-timer', async () => {
    const createRes = await invokeApi('POST', '/api/payments/orders', {
      packageId: 'BASIC',
      customer: { name: 'Timer Tester', email: 'timer@example.com' },
    });
    expect(createRes.statusCode).toBe(201);
    const { order, orderAccessToken } = createRes.json;
    createdOrderIds.push(order.orderId);

    // 1) First signed payment.paid webhook -> activates 10-minute (600s) session immediately
    const evt1 = {
      id: `evt_timer_1_${Date.now()}`,
      type: 'payment.paid',
      livemode: false,
      data: {
        payment_request_id: order.fintarTransactionId,
        external_id: order.externalId,
        amount: 27000,
        currency: 'IDR',
        status: 'succeeded',
      },
    };
    const raw1 = JSON.stringify(evt1);
    const wh1 = await invokeApi('POST', '/api/webhooks/fintar', raw1, {
      'fintar-signature-v1': signFintarWebhook(raw1),
      'fintar-event-id': evt1.id,
    });
    expect(wh1.statusCode).toBe(200);

    const poll1 = await invokeApi('GET', `/api/payments/orders/${order.orderId}`, null, {
      'x-order-access-token': orderAccessToken,
    });
    expect(poll1.statusCode).toBe(200);
    const firstSession = poll1.json.order.unlockedSession;
    expect(firstSession).toBeTruthy();
    expect(firstSession.sessionExpiresAt - firstSession.sessionStartedAt).toBe(600_000);

    // 2) Duplicate webhook with different event ID must NOT reset sessionStartedAt/sessionExpiresAt
    await new Promise((r) => setTimeout(r, 25));
    const evt2 = { ...evt1, id: `evt_timer_2_${Date.now()}` };
    const raw2 = JSON.stringify(evt2);
    const wh2 = await invokeApi('POST', '/api/webhooks/fintar', raw2, {
      'fintar-signature-v1': signFintarWebhook(raw2),
      'fintar-event-id': evt2.id,
    });
    expect(wh2.statusCode).toBe(200);

    const verifyBefore = await invokeApi(
      'GET',
      `/api/payments/session/verify?orderId=${encodeURIComponent(order.orderId)}&token=${encodeURIComponent(firstSession.paidSessionToken)}`,
    );
    expect(verifyBefore.statusCode).toBe(200);
    expect(verifyBefore.json.valid).toBe(true);
    expect(verifyBefore.json.session.sessionStartedAt).toBe(firstSession.sessionStartedAt);
    expect(verifyBefore.json.session.sessionExpiresAt).toBe(firstSession.sessionExpiresAt);
    expect(verifyBefore.json.session.timerStoppedAt).toBeNull();

    // 3) Simulate session entering tolerance overtime (12 min elapsed = 2 min overtime <= 5 min threshold):
    //    Backend MUST keep session valid, NOT lock print yet, and report overtime!
    const orderFile = path.resolve(
      process.cwd(),
      '.booth-runtime',
      'payments',
      'orders',
      `${order.orderId}.json`,
    );
    const savedOrder = JSON.parse(fs.readFileSync(orderFile, 'utf8'));
    savedOrder.sessionStartedAt = Date.now() - 720_000;
    savedOrder.sessionExpiresAt = Date.now() - 120_000;
    fs.writeFileSync(orderFile, JSON.stringify(savedOrder, null, 2));

    const verifyOvertime = await invokeApi(
      'GET',
      `/api/payments/session/verify?orderId=${encodeURIComponent(order.orderId)}&token=${encodeURIComponent(firstSession.paidSessionToken)}`,
    );
    expect(verifyOvertime.statusCode).toBe(200);
    expect(verifyOvertime.json.valid).toBe(true);
    expect(verifyOvertime.json.session.isOvertime).toBe(true);
    expect(verifyOvertime.json.session.overtimeRequired).toBe(false);
    expect(verifyOvertime.json.session.overtimeSeconds).toBeGreaterThanOrEqual(119);

    // 4) Push past -05:00 (> 15 min total = 320s overtime): backend MUST LOCK printing with 402 OVERTIME_PAYMENT_REQUIRED!
    savedOrder.sessionStartedAt = Date.now() - 920_000;
    savedOrder.sessionExpiresAt = Date.now() - 320_000;
    fs.writeFileSync(orderFile, JSON.stringify(savedOrder, null, 2));

    const pngDataUrl = `data:image/png;base64,${makeTinyPng().toString('base64')}`;
    const lockedPrint = await invokeApi('POST', '/api/booth/print', {
      sessionId: firstSession.sessionId,
      paymentOrderId: order.orderId,
      paidSessionToken: firstSession.paidSessionToken,
      frameName: 'Test Frame',
      digitalPng: pngDataUrl,
      printSheet4RPng: pngDataUrl,
    });
    expect(lockedPrint.statusCode).toBe(402);
    expect(lockedPrint.json.code).toBe('OVERTIME_PAYMENT_REQUIRED');

    // 5) Create Rp5.000 OVERTIME Fintar QRIS; second call (refresh) MUST reuse it with ZERO duplicate charge!
    const otCreate1 = await invokeApi('POST', '/api/payments/overtime/orders', {
      orderId: order.orderId,
      paidSessionToken: firstSession.paidSessionToken,
    });
    expect(otCreate1.statusCode).toBe(201);
    expect(otCreate1.json.order.amount).toBe(5000);
    const overtimeCreateCall = fintarCalls
      .filter((call) => call.method === 'POST' && call.url.endsWith('/transactions'))
      .at(-1);
    expect(overtimeCreateCall).toBeTruthy();
    expect(JSON.parse(String(overtimeCreateCall.body || '{}'))).not.toHaveProperty('metadata');
    const otOrder = otCreate1.json.order;
    createdOrderIds.push(otOrder.orderId);

    const otCreate2 = await invokeApi('POST', '/api/payments/overtime/orders', {
      orderId: order.orderId,
      paidSessionToken: firstSession.paidSessionToken,
    });
    expect(otCreate2.statusCode).toBe(200);
    expect(otCreate2.json.reusedPendingOrder).toBe(true);
    expect(otCreate2.json.order.orderId).toBe(otOrder.orderId);

    // 6) Signed Fintar payment.paid webhook for Rp5.000 OVERTIME -> marks paid, unlocks printing, does NOT reset 10-min timer!
    const otEvt = {
      id: `evt_ot_paid_${Date.now()}`,
      type: 'payment.paid',
      livemode: false,
      data: {
        payment_request_id: otOrder.fintarTransactionId,
        external_id: otOrder.externalId,
        amount: 5000,
        currency: 'IDR',
        status: 'succeeded',
      },
    };
    const rawOtEvt = JSON.stringify(otEvt);
    const otWh = await invokeApi('POST', '/api/webhooks/fintar', rawOtEvt, {
      'fintar-signature-v1': signFintarWebhook(rawOtEvt),
      'fintar-event-id': otEvt.id,
    });
    expect(otWh.statusCode).toBe(200);

    // Requesting overtime QRIS again after paid MUST return alreadyPaid: true (ZERO double charge!)
    const otCreateAfterPaid = await invokeApi('POST', '/api/payments/overtime/orders', {
      orderId: order.orderId,
      paidSessionToken: firstSession.paidSessionToken,
    });
    expect(otCreateAfterPaid.statusCode).toBe(200);
    expect(otCreateAfterPaid.json.alreadyPaid).toBe(true);

    // Timer was NOT reset, and printing NOW succeeds!
    const verifyAfterOt = await invokeApi(
      'GET',
      `/api/payments/session/verify?orderId=${encodeURIComponent(order.orderId)}&token=${encodeURIComponent(firstSession.paidSessionToken)}`,
    );
    expect(verifyAfterOt.json.session.overtimePaymentStatus).toBe('paid');
    expect(verifyAfterOt.json.session.overtimeRequired).toBe(false);
    expect(verifyAfterOt.json.session.sessionExpiresAt).toBe(savedOrder.sessionExpiresAt);

    // 7) Print confirmation atomically stops timer & records normalDuration (600), actualDuration, and overtime
    const stopRes = await invokeApi('POST', '/api/payments/session/stop-timer', {
      orderId: order.orderId,
      paidSessionToken: firstSession.paidSessionToken,
      sessionId: firstSession.sessionId,
    });
    expect(stopRes.statusCode).toBe(200);
    expect(stopRes.json.ok).toBe(true);
    expect(stopRes.json.normalDurationSeconds).toBe(600);
    expect(stopRes.json.overtimeSeconds).toBeGreaterThanOrEqual(319);

    // 8) Operator dashboard separates packageRevenue vs overtimeRevenue & supports PIN-authenticated waiver + audit log
    const opList = await invokeApi('POST', '/api/payments/operator/recover', {
      operatorPin: '1508',
      action: 'list',
    });
    expect(opList.statusCode).toBe(200);
    expect(opList.json.summary.packageRevenue).toBeGreaterThanOrEqual(27000);
    expect(opList.json.summary.overtimeRevenue).toBeGreaterThanOrEqual(5000);
    const opOrder = opList.json.orders.find((o) => o.orderId === order.orderId);
    expect(opOrder.overtimePaymentStatus).toBe('paid');

    const opEnd = await invokeApi('POST', '/api/payments/operator/recover', {
      operatorPin: '1508',
      action: 'end_session',
      orderId: order.orderId,
    });
    expect(opEnd.statusCode).toBe(200);
    expect(opEnd.json.ok).toBe(true);

    const verifyAfterEnd = await invokeApi(
      'GET',
      `/api/payments/session/verify?orderId=${encodeURIComponent(order.orderId)}&token=${encodeURIComponent(firstSession.paidSessionToken)}`,
    );
    expect(verifyAfterEnd.json.valid).toBe(false);
    expect(verifyAfterEnd.json.reason).toBe('consumed');
  });

  it('enforces FINTAR_MODE=live security: requires ft_live_ key, separates Live/Sandbox secrets, rejects livemode:false Sandbox webhooks, and unlocks Live BASIC/PREMIUM/OVERTIME', async () => {
    const LIVE_KEY = 'ft_live_cekreklabs_prod_key_2026';
    const LIVE_SECRET = 'whsec_live_cekreklabs_prod_secret_2026';

    // 1) FINTAR_MODE=live MUST reject ft_test_ key!
    process.env.FINTAR_MODE = 'live';
    process.env.FINTAR_LIVE_API_KEY = 'ft_test_wrong_sandbox_key';
    process.env.FINTAR_LIVE_WEBHOOK_SECRET = LIVE_SECRET;

    const badKeyRes = await invokeApi('POST', '/api/payments/orders', {
      packageId: 'BASIC',
    });
    expect(badKeyRes.statusCode).toBe(500);
    expect(badKeyRes.json.error).toContain('ft_live_');

    // 2) Switch to valid ft_live_ key & mock Fintar returning livemode: true
    process.env.FINTAR_LIVE_API_KEY = LIVE_KEY;
    setFintarFetchForTesting(async (url, init = {}) => {
      const body = JSON.parse(String(init.body || '{}'));
      const total = (body.order_items || []).reduce(
        (acc, item) => acc + Number(item.price) * Number(item.quantity || 1),
        0,
      );
      const txId = `payreq_live_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const txRecord = {
        id: txId,
        external_id: body.external_id,
        status: 'pending',
        amount: total,
        currency: 'IDR',
        livemode: true,
        payment_method: 'qris',
        payment: { type: 'qr', qr_string: `000201010212LIVE${txId}${total}6304ABCD` },
        expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      };
      return {
        ok: true,
        status: 201,
        text: async () => JSON.stringify(txRecord),
        json: async () => txRecord,
      };
    });

    const liveBasic = await invokeApi('POST', '/api/payments/orders', { packageId: 'BASIC' });
    expect(liveBasic.statusCode).toBe(201);
    expect(liveBasic.json.order.mode).toBe('live');
    expect(liveBasic.json.order.amount).toBe(27000);
    createdOrderIds.push(liveBasic.json.order.orderId);

    // 3) Sandbox webhook (livemode: false) MUST be rejected with 400 even with valid Live HMAC signature!
    const sandboxSpoof = {
      id: `evt_live_spoof_${Date.now()}`,
      type: 'payment.paid',
      livemode: false,
      data: {
        payment_request_id: liveBasic.json.order.fintarTransactionId,
        external_id: liveBasic.json.order.externalId,
        amount: 27000,
        currency: 'IDR',
        status: 'succeeded',
      },
    };
    const rawSpoof = JSON.stringify(sandboxSpoof);
    const spoofRes = await invokeApi('POST', '/api/webhooks/fintar', rawSpoof, {
      'fintar-signature-v1': signFintarWebhook(rawSpoof, LIVE_SECRET),
      'fintar-event-id': sandboxSpoof.id,
    });
    expect(spoofRes.statusCode).toBe(400);

    // 4) Valid Live webhook (livemode: true) signed with LIVE_SECRET succeeds and unlocks 10-min session!
    const liveEvt = {
      ...sandboxSpoof,
      id: `evt_live_ok_${Date.now()}`,
      livemode: true,
    };
    const rawLive = JSON.stringify(liveEvt);
    const okRes = await invokeApi('POST', '/api/webhooks/fintar', rawLive, {
      'fintar-signature-v1': signFintarWebhook(rawLive, LIVE_SECRET),
      'fintar-event-id': liveEvt.id,
    });
    expect(okRes.statusCode).toBe(200);

    // Duplicate Live webhook is safely deduplicated
    const dupRes = await invokeApi('POST', '/api/webhooks/fintar', rawLive, {
      'fintar-signature-v1': signFintarWebhook(rawLive, LIVE_SECRET),
      'fintar-event-id': liveEvt.id,
    });
    expect(dupRes.statusCode).toBe(200);
    expect(dupRes.json.deduplicated).toBe(true);

    // Clean up live env overrides
    delete process.env.FINTAR_LIVE_API_KEY;
    delete process.env.FINTAR_LIVE_WEBHOOK_SECRET;
  });

  it('uses the configured kiosk contact when a contactless complimentary session creates overtime QRIS', async () => {
    const freeRes = await invokeApi('POST', '/api/payments/operator/recover', {
      operatorPin: '1508',
      action: 'manual_activate',
      packageId: 'PREMIUM',
      paymentMethod: 'COMPLIMENTARY',
      operatorLabel: 'Admin Test',
    });
    expect(freeRes.statusCode).toBe(201);
    createdOrderIds.push(freeRes.json.unlockedSession.orderId);

    const overtimeRes = await invokeApi('POST', '/api/payments/overtime/orders', {
      orderId: freeRes.json.unlockedSession.orderId,
      paidSessionToken: freeRes.json.unlockedSession.paidSessionToken,
    });
    expect(overtimeRes.statusCode).toBe(201);
    createdOrderIds.push(overtimeRes.json.order.orderId);

    const overtimeCall = fintarCalls
      .filter((call) => call.method === 'POST' && call.url.endsWith('/transactions'))
      .at(-1);
    const payload = JSON.parse(String(overtimeCall?.body || '{}'));
    expect(payload.customer).toMatchObject({
      name: 'Sesi Gratis / Testing',
      email: 'cekreklabs@gmail.com',
    });
  });

  it('supports 100% offline manual CASH (Rp27k) & COMPLIMENTARY (Rp0) sessions, PIN rate limiting (429), offline CASH overtime unlock, persistence across refresh, and 6-way revenue reporting', async () => {
    // Simulate complete internet / Fintar outage!
    setFintarFetchForTesting(async () => {
      throw new Error('fetch failed — offline');
    });

    // 1) Wrong PIN rate-limiting: 5 wrong attempts -> 6th returns HTTP 429 Too Many Requests
    for (let i = 0; i < 5; i++) {
      const bad = await invokeApi('POST', '/api/payments/operator/recover', {
        operatorPin: '9999',
        action: 'manual_activate',
        packageId: 'BASIC',
        paymentMethod: 'CASH',
      });
      expect(bad.statusCode).toBe(403);
    }
    const lockedOut = await invokeApi('POST', '/api/payments/operator/recover', {
      operatorPin: '1508',
      action: 'manual_activate',
      packageId: 'BASIC',
      paymentMethod: 'CASH',
    });
    expect(lockedOut.statusCode).toBe(429);

    resetOperatorPinRateLimitForTesting();

    // 2) Valid PIN opens CASH BASIC session (Rp27.000, 10 min) completely OFFLINE with ZERO Fintar calls!
    const cashRes = await invokeApi('POST', '/api/payments/operator/recover', {
      operatorPin: '1508',
      action: 'manual_activate',
      packageId: 'BASIC',
      paymentMethod: 'CASH',
      operatorLabel: 'Kasir A',
    });
    expect(cashRes.statusCode).toBe(201);
    expect(cashRes.json.paymentMethod).toBe('CASH');
    expect(cashRes.json.amount).toBe(27000);
    expect(cashRes.json.unlockedSession.durationSeconds).toBe(600);
    createdOrderIds.push(cashRes.json.unlockedSession.orderId);

    // 3) Valid PIN opens COMPLIMENTARY PREMIUM session (Rp0 — excluded from revenue!) completely OFFLINE!
    const freeRes = await invokeApi('POST', '/api/payments/operator/recover', {
      operatorPin: '1508',
      action: 'manual_activate',
      packageId: 'PREMIUM',
      paymentMethod: 'COMPLIMENTARY',
      operatorLabel: 'Admin Test',
    });
    expect(freeRes.statusCode).toBe(201);
    expect(freeRes.json.paymentMethod).toBe('COMPLIMENTARY');
    expect(freeRes.json.amount).toBe(0);
    createdOrderIds.push(freeRes.json.unlockedSession.orderId);

    // 4) Persistence across refresh/restart: verify endpoint returns valid:true for manual CASH session!
    const verifyCash = await invokeApi(
      'GET',
      `/api/payments/session/verify?orderId=${encodeURIComponent(cashRes.json.unlockedSession.orderId)}&token=${encodeURIComponent(cashRes.json.unlockedSession.paidSessionToken)}`,
    );
    expect(verifyCash.statusCode).toBe(200);
    expect(verifyCash.json.valid).toBe(true);

    // 5) Offline CASH overtime Rp5.000 confirmation unlocks printing without Fintar!
    const otCashRes = await invokeApi('POST', '/api/payments/operator/recover', {
      operatorPin: '1508',
      action: 'cash_overtime',
      orderId: cashRes.json.unlockedSession.orderId,
      operatorLabel: 'Kasir A',
    });
    expect(otCashRes.statusCode).toBe(200);
    expect(otCashRes.json.overtimePaymentStatus).toBe('paid');
    expect(otCashRes.json.overtimePaymentMethod).toBe('CASH');
    expect(otCashRes.json.amount).toBe(5000);

    // 6) Dashboard 6-way separated revenue report counts CASH & CASH Overtime, NEVER counts COMPLIMENTARY as revenue!
    const listRes = await invokeApi('POST', '/api/payments/operator/recover', {
      operatorPin: '1508',
      action: 'list',
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json.summary.cashPackageRevenue).toBeGreaterThanOrEqual(27000);
    expect(listRes.json.summary.complimentaryCount).toBeGreaterThanOrEqual(1);
    expect(listRes.json.summary.cashOvertimeRevenue).toBeGreaterThanOrEqual(5000);
    expect(listRes.json.auditLog.some((a) => a.action === 'MANUAL_CASH_SESSION')).toBe(true);
    expect(listRes.json.auditLog.some((a) => a.action === 'MANUAL_COMPLIMENTARY_SESSION')).toBe(true);
    expect(listRes.json.auditLog.some((a) => a.action === 'OVERTIME_CASH_CONFIRMED')).toBe(true);
  });
});
