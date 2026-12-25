import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const nginxConfigPath = path.resolve(process.cwd(), 'deploy/nginx.conf');

function readConfig() {
  return fs.readFileSync(nginxConfigPath, 'utf8');
}

function indexOfOrFail(config, marker) {
  const index = config.indexOf(marker);
  expect(index, `missing nginx marker: ${marker}`).toBeGreaterThanOrEqual(0);
  return index;
}

describe('kiosk nginx payment routing', () => {
  it('routes local overtime/payment API traffic to the payment service before default deny', () => {
    const config = readConfig();
    const paymentRoute = indexOfOrFail(config, 'location ^~ /api/payments/');
    const defaultDeny = indexOfOrFail(config, 'location ^~ /api/ {');

    expect(paymentRoute).toBeLessThan(defaultDeny);
    expect(config).toContain('set $cekreklabs_payment http://cekreklabs-payment:4176;');
    expect(config.slice(paymentRoute, defaultDeny)).toContain('proxy_pass $cekreklabs_payment;');
  });

  it('routes CASH-code redemption to the authoritative admin service before generic payment routing', () => {
    const config = readConfig();
    const cashRoute = indexOfOrFail(config, 'location = /api/payments/cash/redeem');
    const paymentRoute = indexOfOrFail(config, 'location ^~ /api/payments/');

    expect(cashRoute).toBeLessThan(paymentRoute);
    expect(config.slice(cashRoute, paymentRoute)).toContain('proxy_pass $cekreklabs_gateway;');
  });

  it('keeps unrelated API routes closed', () => {
    const config = readConfig();
    expect(config).toContain('location ^~ /api/ {\n        return 404;\n    }');
  });
});
