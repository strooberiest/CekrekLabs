#!/usr/bin/env node
/**
 * Safe CLI script to create the first CekrekLabs SUPER_ADMIN (or OPERATOR) account.
 *
 * Usage:
 *   node scripts/create-super-admin.mjs --username admin --password "StrongPassword123!" --name "Chalisa Admin"
 *   node scripts/create-super-admin.mjs --username kasir1 --password "KasirPassword123!" --role OPERATOR
 */
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { createAdminUser } from '../server/adminAuth.mjs';

function parseArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return '';
}

async function main() {
  let username = parseArg('--username') || process.env.ADMIN_INIT_USERNAME || '';
  let password = parseArg('--password') || process.env.ADMIN_INIT_PASSWORD || '';
  let displayName = parseArg('--name') || process.env.ADMIN_INIT_NAME || '';
  const role = (parseArg('--role') || 'SUPER_ADMIN').toUpperCase() === 'OPERATOR' ? 'OPERATOR' : 'SUPER_ADMIN';

  if (!username || !password) {
    const rl = readline.createInterface({ input, output });
    try {
      if (!username) username = (await rl.question('Username admin: ')).trim();
      if (!displayName) displayName = (await rl.question('Nama tampilan (opsional): ')).trim();
      if (!password) password = (await rl.question('Password (minimal 8 karakter): ')).trim();
    } finally {
      rl.close();
    }
  }

  const created = await createAdminUser({
    username,
    password,
    displayName: displayName || username,
    role,
  });

  console.log('\n✅ Akun admin CekrekLabs berhasil dibuat:');
  console.log(`   ID       : ${created.id}`);
  console.log(`   Username : ${created.username}`);
  console.log(`   Nama     : ${created.displayName}`);
  console.log(`   Role     : ${created.role}`);
  console.log('   Login di : /admin/login\n');
}

main().catch((err) => {
  console.error('❌ Gagal membuat akun admin:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
