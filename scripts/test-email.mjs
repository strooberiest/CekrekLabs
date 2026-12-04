/**
 * CLI test script for Google SMTP (Nodemailer): `npm run email:test`
 *
 * Usage:
 *   npm run email:test                       -> verifies SMTP connection & sends sample photo to SMTP_USER
 *   npm run email:test -- friend@gmail.com   -> verifies SMTP connection & sends sample photo to target email
 *   npm run email:test -- --verify-only      -> verifies SMTP login/TLS handshake only without sending email
 *
 * SECURITY: Never prints SMTP_PASS to stdout or stderr.
 */
import zlib from 'node:zlib';
import {
  getSmtpConfig,
  loadServerEnv,
  sendSessionDigitalPhoto,
  validateRecipientEmail,
  verifySmtpConnection,
} from '../server/emailService.mjs';

loadServerEnv(true);

function makeSampleLegoPng(w = 320, h = 240, fillRgb = [255, 204, 19], borderRgb = [8, 114, 190]) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  const borderPx = Math.max(8, Math.round(Math.min(w, h) * 0.08));
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const off = y * (stride + 1) + 1 + x * 4;
      const border = x < borderPx || x >= w - borderPx || y < borderPx || y >= h - borderPx;
      const rgb = border ? borderRgb : fillRgb;
      raw[off] = rgb[0];
      raw[off + 1] = rgb[1];
      raw[off + 2] = rgb[2];
      raw[off + 3] = 255;
    }
  }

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
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function main() {
  const cfg = getSmtpConfig();
  const args = process.argv.slice(2);
  const verifyOnly = args.includes('--verify-only');
  const targetArg = args.find((a) => !a.startsWith('--'));
  const recipient = targetArg || cfg.user;

  console.log('=== CekrekLabs Google SMTP Test (Nodemailer) ===');
  console.log(`SMTP_HOST       : ${cfg.host}`);
  console.log(`SMTP_PORT       : ${cfg.port} (secure=${cfg.secure})`);
  console.log(`SMTP_USER       : ${cfg.user}`);
  console.log(`SMTP_FROM       : ${cfg.fromName} <${cfg.fromEmail}>`);
  console.log(`EMAIL_ENABLED   : ${cfg.enabled}`);
  console.log(`SMTP_PASS       : ${cfg.pass ? `[SET, ${cfg.pass.length} chars]` : '[NOT SET]'}`);

  if (!cfg.enabled) {
    console.error('\n[FAIL] EMAIL_ENABLED is false in .env.');
    process.exit(1);
  }
  if (!cfg.pass) {
    console.error(
      '\n[BLOCKED] SMTP_PASS is empty in .env.\nPlease paste your 16-character Google App Password into SMTP_PASS in .env and re-run `npm run email:test`.',
    );
    process.exit(1);
  }

  console.log('\n1) Verifying TLS connection & Gmail authentication...');
  await verifySmtpConnection();
  console.log('[OK] Connected & authenticated to smtp.gmail.com!');

  if (verifyOnly) {
    console.log('\n--verify-only enabled; skipping test email send.');
    return;
  }

  const validRecipient = validateRecipientEmail(recipient);
  if (!validRecipient) {
    console.error(`\n[FAIL] Invalid test recipient email: "${recipient}"`);
    process.exit(1);
  }

  console.log(
    `\n2) Sending CekrekLabs 3-shot synthetic test email ("Hasil fotomu dari CekrekLabs sudah siap!") with 4 inline CID previews + 4 HD attachments to ${validRecipient}...`,
  );
  const sampleStrip = makeSampleLegoPng(360, 1080, [255, 204, 19], [8, 114, 190]);
  const sampleOrig1 = makeSampleLegoPng(480, 360, [229, 36, 32], [255, 204, 19]);
  const sampleOrig2 = makeSampleLegoPng(480, 360, [33, 155, 32], [255, 204, 19]);
  const sampleOrig3 = makeSampleLegoPng(480, 360, [8, 114, 190], [255, 204, 19]);
  const result = await sendSessionDigitalPhoto({
    to: validRecipient,
    pngBuffer: sampleStrip,
    framedPreview: { buffer: sampleStrip, width: 360, height: 1080 },
    originals: [
      { index: 1, buffer: sampleOrig1, previewBuffer: sampleOrig1 },
      { index: 2, buffer: sampleOrig2, previewBuffer: sampleOrig2 },
      { index: 3, buffer: sampleOrig3, previewBuffer: sampleOrig3 },
    ],
    frameName: 'CekrekLabs Synthetic 3-Shot Test',
    skipRateLimit: true,
  });
  console.log(
    `[OK] Email sent successfully! messageId=${result.messageId ?? 'n/a'} attachments=${result.attachments?.map((a) => a.filename).join(', ')}`,
  );
}

main().catch((err) => {
  console.error(`\n[FAIL] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
