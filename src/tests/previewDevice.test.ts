import { describe, expect, it } from 'vitest';
import { pickPreviewDevice } from '../features/camera/gphotoCapture';

const cam = (label: string) => ({ kind: 'videoinput', deviceId: label, label });
const webcam = cam('C270 HD WEBCAM (046d:0825)');
const captureCard = cam('USB3 .0 Video: USB3 .0 Video (345f:2130)');
const loopback = cam('Canon EOS M10');

describe('pickPreviewDevice', () => {
  it('previews from the webcam while a Canon is connected over USB', () => {
    const pick = pickPreviewDevice([captureCard, loopback, webcam], 'Canon EOS M10');
    expect(pick).toBe(webcam);
  });

  it('uses the capture card when no Canon is connected over USB', () => {
    expect(pickPreviewDevice([webcam, captureCard], null)).toBe(captureCard);
  });

  it('keeps the capture card for cameras whose HDMI stays live over USB', () => {
    expect(pickPreviewDevice([webcam, captureCard], 'Sony Alpha-A6000')).toBe(captureCard);
  });

  it('never falls back to a frozen capture card', () => {
    expect(pickPreviewDevice([captureCard], 'Canon EOS M10')).toBeUndefined();
  });
});
