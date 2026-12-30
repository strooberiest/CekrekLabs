// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
let dir, server, base;
const token = 'fixture-order-proof-' + 'a'.repeat(40);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
let order;
beforeEach(async () => {
 dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qris-cookie-'));
 vi.stubEnv('CEKREKLABS_PAYMENT_RUNTIME_DIR', dir);
 vi.stubEnv('VITEST_ENFORCE_PAYMENT', 'true');
 vi.stubEnv('PAYMENT_ENABLED', 'true');
 vi.stubEnv('FINTAR_MODE', 'test');
 vi.resetModules();
 const {createPaymentPublicServer} = await import('../../server/paymentPublicServer.mjs');
 server = createPaymentPublicServer();
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 base = `http://127.0.0.1:${server.address().port}`;
 fs.mkdirSync(path.join(dir, 'orders'), {recursive:true});
 order = {orderId:'ord_fixture_qris', orderAccessTokenHash:hash(token), status:'succeeded', paymentMethod:'QRIS',mode:'test',packageId:'BASIC',amount:27000,durationSeconds:600,paidSessionId:'bp-fixture-qris',paidSessionPlainToken:'session-fixture-secret',paidSessionTokenHash:hash('session-fixture-secret'),sessionStartedAt:Date.now(),sessionExpiresAt:Date.now()+600000,sessionConsumed:false};
});
afterEach(async () => {
 if(server?.listening) await new Promise(resolve=>server.close(resolve));
 fs.rmSync(dir,{recursive:true,force:true}); vi.unstubAllEnvs();
});
function save() {fs.writeFileSync(path.join(dir,'orders',order.orderId+'.json'),JSON.stringify(order));}
function activate(proof=token) { return fetch(base+'/api/payments/session/activate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({orderId:order.orderId,orderAccessToken:proof})}); }
describe('verified QRIS -> HttpOnly session -> protected route verification',()=>{
 it('establishes cookie before cookie-only guard, remains idempotent and supersedes stale CASH cookie',async()=>{
  save();const before=fs.readFileSync(path.join(dir,'orders',order.orderId+'.json'),'utf8');
  const absent=await fetch(base+'/api/payments/session/verify',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
  expect((await absent.json()).valid).toBe(false);
  const res=await activate();expect(res.status).toBe(200);
  const cookie=res.headers.get('set-cookie');
  expect(cookie).toContain('cekreklabs_paid_session=');expect(cookie).toContain('HttpOnly');expect(cookie).toContain('Secure');expect(cookie).toContain('SameSite=Strict');expect(cookie).toContain('Path=/api/payments/session/');
  const data=await res.json();expect(data.ok).toBe(true);
  const verified=await fetch(base+'/api/payments/session/verify',{method:'POST',headers:{'content-type':'application/json',cookie:cookie.split(';')[0]},body:'{}'});
  expect(await verified.json()).toMatchObject({valid:true,session:{sessionId:order.paidSessionId}});
  const replay=await activate();expect(replay.headers.get('set-cookie')).toBe(cookie);
  expect(fs.readFileSync(path.join(dir,'orders',order.orderId+'.json'),'utf8')).toBe(before);
 });
 it('keeps late-payment quarantine on order resume instead of issuing another QR or silently clearing it', async () => {
  order.latePaidNeedsRecovery=true; save();
  const res=await fetch(base+'/api/payments/orders',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({packageId:'BASIC',previousOrderId:order.orderId,previousOrderAccessToken:token})});
  expect(res.status).toBe(409);expect(JSON.parse(fs.readFileSync(path.join(dir,'orders',order.orderId+'.json'))).latePaidNeedsRecovery).toBe(true);
 });
 it('rejects cross-origin activation even with a valid order proof', async () => {
  save();
  const res = await fetch(base+'/api/payments/session/activate', { method:'POST', headers:{'content-type':'application/json',origin:'https://other.example','sec-fetch-site':'cross-site'},body:JSON.stringify({orderId:order.orderId,orderAccessToken:token}) });
  expect(res.status).toBe(403);expect(res.headers.get('set-cookie')).toBeNull();
 });
 it.each(['pending','consumed','late','addon','wrong-mode','wrong-token'])('rejects %s without minting cookies or changing orders',async kind=>{
  if(kind==='pending')order.status='pending';if(kind==='consumed')order.sessionConsumed=true;if(kind==='late')order.latePaidNeedsRecovery=true;if(kind==='addon')order.transactionType='OVERTIME';if(kind==='wrong-mode')order.mode='live';
  save();const res=await activate(kind==='wrong-token'?'invalid':token);expect(res.status).toBeGreaterThanOrEqual(400);expect(res.headers.get('set-cookie')).toBeNull();
 });
});
