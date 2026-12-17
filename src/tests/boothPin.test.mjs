// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  getBoothConfig,
  handleBoothApiRequest,
  verifyOperatorPin,
} from '../../server/boothService.mjs';

function makeMockReq(method, url, bodyObj) {
  const payload = JSON.stringify(bodyObj);
  const req = Readable.from([Buffer.from(payload, 'utf8')]);
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json' };
  return req;
}

function makeMockRes() {
  let body = '';
  const headers = {};
  const res = {
    statusCode: 200,
    setHeader(key, val) {
      headers[String(key).toLowerCase()] = val;
    },
    writeHead(code, hdrs = {}) {
      res.statusCode = code;
      Object.assign(headers, hdrs);
    },
    end(chunk = '') {
      body += String(chunk);
    },
    get result() {
      return {
        statusCode: res.statusCode,
        headers,
        json: body ? JSON.parse(body) : null,
      };
    },
  };
  return res;
}

const TEST_SESSION_ID = 'bp-pin-test-0001';
const TEST_SESSION_DIR = path.resolve(process.cwd(), '.booth-runtime', 'sessions', TEST_SESSION_ID);
const TEST_OPERATOR_PIN = '987654';
let previousOperatorPin;

describe('Backend Operator PIN validation', () => {
  beforeAll(() => {
    previousOperatorPin = process.env.BOOTH_OPERATOR_PIN;
    process.env.BOOTH_OPERATOR_PIN = TEST_OPERATOR_PIN;
  });

  afterAll(() => {
    fs.rmSync(TEST_SESSION_DIR, { recursive: true, force: true });
    if (previousOperatorPin === undefined) {
      delete process.env.BOOTH_OPERATOR_PIN;
    } else {
      process.env.BOOTH_OPERATOR_PIN = previousOperatorPin;
    }
  });

  it('uses the configured PIN and never accepts a stale or empty PIN', () => {
    const cfg = getBoothConfig();
    expect(cfg.operatorPin).toBe(TEST_OPERATOR_PIN);
    expect(verifyOperatorPin('1234', cfg.operatorPin)).toBe(false);
    expect(verifyOperatorPin('', cfg.operatorPin)).toBe(false);
    expect(verifyOperatorPin('1234', '')).toBe(false);
    expect(verifyOperatorPin(TEST_OPERATOR_PIN, cfg.operatorPin)).toBe(true);
  });

  it('rejects a stale PIN with 403 and accepts the configured PIN with 202 on POST /api/booth/print/retry', async () => {
    // Prepare a realistic isolated error-state session on disk so we can verify real 202 retry
    fs.mkdirSync(TEST_SESSION_DIR, { recursive: true });
    fs.writeFileSync(path.join(TEST_SESSION_DIR, 'print-4r.png'), Buffer.from('PNG_TEST_STUB'));
    fs.writeFileSync(
      path.join(TEST_SESSION_DIR, 'meta.json'),
      JSON.stringify({
        sessionId: TEST_SESSION_ID,
        frameName: 'Test Frame',
        createdAt: Date.now(),
        closedAt: null,
        sessionTokenHash: '0'.repeat(64),
        printJob: {
          status: 'error',
          jobId: null,
          printerName: 'Epson_L3110',
          attempts: 1,
          completionConfirmed: false,
          error: 'Printer offline',
          updatedAt: Date.now(),
        },
        emailJob: {
          status: 'idle',
          recipient: null,
          sentAt: null,
          error: null,
          messageId: null,
          smtpAccepted: false,
        },
      }),
    );

    const prevMode = process.env.BOOTH_PRINT_MODE;
    process.env.BOOTH_PRINT_MODE = 'simulate';
    try {
      // 1) Old PIN 1234 must be rejected with 403
      const resOld = makeMockRes();
      await handleBoothApiRequest(
        makeMockReq('POST', '/api/booth/print/retry', {
          sessionId: TEST_SESSION_ID,
          operatorPin: '1234',
        }),
        resOld,
      );
      expect(resOld.result.statusCode).toBe(403);
      expect(resOld.result.json?.error).toBe('Invalid operator PIN.');

      // 2) Configured test PIN must be accepted with 202
      const resNew = makeMockRes();
      await handleBoothApiRequest(
        makeMockReq('POST', '/api/booth/print/retry', {
          sessionId: TEST_SESSION_ID,
          operatorPin: TEST_OPERATOR_PIN,
        }),
        resNew,
      );
      expect(resNew.result.statusCode).toBe(202);
      expect(resNew.result.json?.session?.printJob?.attempts).toBe(2);
    } finally {
      if (prevMode === undefined) {
        delete process.env.BOOTH_PRINT_MODE;
      } else {
        process.env.BOOTH_PRINT_MODE = prevMode;
      }
    }
  });
});
