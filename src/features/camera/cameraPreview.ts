import { getCameraModel, getPreviewSource } from './cameraSettings';
import { pickPreviewDevice } from './gphotoCapture';
import { CAMERAS, streamCameraFrames } from './usbCamera';

export interface CameraPreview {
  stream: MediaStream;
  stop: () => void;
}

/**
 * The photo camera's own live view over USB as a MediaStream, so it can stand in for a webcam everywhere.
 * Resolves on the first picture. `onLost` runs if the camera later stops sending pictures.
 */
export function openUsbPreview(onLost: () => void): Promise<CameraPreview> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Canvas tidak tersedia.'));
      return;
    }
    let opened = false;
    const stopFrames = streamCameraFrames(
      async (jpeg) => {
        const image = await createImageBitmap(jpeg);
        if (canvas.width !== image.width) canvas.width = image.width;
        if (canvas.height !== image.height) canvas.height = image.height;
        if (!opened) {
          opened = true;
          const stream = canvas.captureStream();
          resolve({
            stream,
            stop: () => {
              stopFrames();
              stream.getTracks().forEach((track) => track.stop());
            },
          });
        }
        ctx.drawImage(image, 0, 0);
        image.close();
      },
      (error) => {
        if (opened) onLost();
        else reject(error);
      },
    );
  });
}

/** The webcam or capture card the booth would preview from with the current settings. */
async function findPreviewDevice(): Promise<MediaDeviceInfo | undefined> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return pickPreviewDevice(devices, CAMERAS[getCameraModel()].name, getPreviewSource());
}

export async function openDevicePreview(): Promise<CameraPreview> {
  let device = await findPreviewDevice();
  if (!device) {
    // Device names stay hidden until the first permission grant.
    const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    probe.getTracks().forEach((track) => track.stop());
    device = await findPreviewDevice();
  }
  if (!device) {
    throw new Error(
      getPreviewSource() === 'camera'
        ? 'capture card HDMI tidak ditemukan.'
        : 'webcam tidak ditemukan.',
    );
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      deviceId: { exact: device.deviceId },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
    audio: false,
  });
  return { stream, stop: () => stream.getTracks().forEach((track) => track.stop()) };
}
