import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const reviewSource = fs.readFileSync(
  path.resolve(process.cwd(), 'src/pages/ReviewPage.tsx'),
  'utf8',
);

describe('laptop auto-print dispatch ordering', () => {
  it('dispatches Chrome printing before the large gallery upload and only after overtime is settled', () => {
    const overtimeGate = reviewSource.indexOf('if (!isOvertimePaymentLocked)');
    const localPrint = reviewSource.indexOf(
      'void printSessionSheet(activeSessionId, digitalPng',
      overtimeGate,
    );
    const galleryUpload = reviewSource.indexOf(
      'sessionSubmission = submitSilentPrintJob({',
      overtimeGate,
    );

    const authoritativeCheck = reviewSource.indexOf('await stopSessionTimerOnBackend({');
    expect(authoritativeCheck).toBeGreaterThan(-1);
    expect(overtimeGate).toBeGreaterThan(authoritativeCheck);
    expect(reviewSource).toContain('localOvertimePaymentLocked || timerResult.blockedByOvertime');
    expect(localPrint).toBeGreaterThan(overtimeGate);
    expect(galleryUpload).toBeGreaterThan(localPrint);
  });

  it('does not let the large Live Photo upload compete indefinitely with the gallery sheet', () => {
    const galleryUpload = reviewSource.indexOf('sessionSubmission = submitSilentPrintJob({');
    const uploadPriorityGate = reviewSource.indexOf('Promise.race([', galleryUpload);
    const liveVideo = reviewSource.indexOf('startBackgroundLiveVideoJob({', galleryUpload);

    expect(galleryUpload).toBeGreaterThan(-1);
    expect(uploadPriorityGate).toBeGreaterThan(galleryUpload);
    expect(liveVideo).toBeGreaterThan(galleryUpload);
    expect(reviewSource.slice(uploadPriorityGate, uploadPriorityGate + 260)).toContain('30_000');
  });
});
