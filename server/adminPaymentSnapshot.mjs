/**
 * Read-only reporting projection of Payment's atomic <payments>/orders/*.json files.
 * CEKREKLABS_PAYMENT_RUNTIME_DIR already denotes the payments directory (do not
 * append another `payments`). No env loader, payment service, network or hardware.
 * An unconfigured/unavailable source is empty; never fall back to a local store.
 */
import fs from 'node:fs';
import path from 'node:path';

const MAX_ORDER_BYTES = 1024 * 1024;
// Deliberately exclude customer data, QR payloads, bearer tokens/hashes, provider
// responses and externalId (free-form provider metadata). Never return raw orders.
const STRING_FIELDS = [
  'orderId', 'packageId', 'status', 'paymentMethod', 'transactionType', 'mode',
  'cashTransactionId', 'overtimeCashTransactionId', 'paidSessionId', 'targetSessionId',
  'fintarTransactionId', 'operatorLabel', 'printStatus', 'overtimeFeeStatus', 'overtimeWaivedBy',
];
const NUMBER_FIELDS = [
  'amount', 'createdAt', 'paidAt', 'sessionStartedAt', 'sessionExpiresAt',
  'timerStoppedAt', 'sessionConsumedAt', 'overtimeWaivedAt',
];

export function getAdminPaymentOrdersSnapshot() {
  const configuredRoot = String(process.env.CEKREKLABS_PAYMENT_RUNTIME_DIR || '').trim();
  if (!configuredRoot) return [];
  const ordersDir = path.join(path.resolve(configuredRoot), 'orders');
  let entries;
  try {
    // Do not follow an orders-directory symlink outside the configured runtime.
    if (!fs.lstatSync(ordersDir).isDirectory()) return [];
    entries = fs.readdirSync(ordersDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const orders = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/^[a-zA-Z0-9_-]+\.json$/.test(entry.name)) continue;
    let fd;
    try {
      fd = fs.openSync(path.join(ordersDir, entry.name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_ORDER_BYTES) continue;
      // Bounded read even if a file grows; Payment normally replaces by rename.
      const buffer = Buffer.alloc(stat.size + 1);
      const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
      if (bytes > MAX_ORDER_BYTES) continue;
      const raw = JSON.parse(buffer.subarray(0, bytes).toString('utf8'));
      if (!raw || typeof raw !== 'object' || raw.orderId !== entry.name.slice(0, -5)) continue;
      const order = {};
      for (const field of STRING_FIELDS) {
        if (typeof raw[field] === 'string' && raw[field].length <= 256) order[field] = raw[field];
      }
      if (!order.orderId) continue;
      for (const field of NUMBER_FIELDS) {
        if (typeof raw[field] === 'number' && Number.isFinite(raw[field])) order[field] = raw[field];
        else if (typeof raw[field] === 'string' && raw[field].length <= 64) order[field] = raw[field];
      }
      if (typeof raw.sessionConsumed === 'boolean') order.sessionConsumed = raw.sessionConsumed;
      orders.push(order);
    } catch {
      // Deleted/replaced, partial, malformed or unreadable files are skipped,
      // matching Payment snapshot semantics. Never repair or rewrite the source.
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  return orders.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}
