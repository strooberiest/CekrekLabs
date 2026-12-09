import type { LiveVideoJobState } from '../livePhoto/types';

export type PrintJobStatus =
  | 'idle'
  | 'preparing'
  | 'queued'
  | 'printing'
  | 'completed'
  | 'error'
  | 'unknown';

export type EmailJobStatus = 'idle' | 'sending' | 'sent' | 'skipped' | 'error';

export interface PrintJobState {
  jobId: string | null;
  status: PrintJobStatus;
  /**
   * True ONLY when the printer spooler explicitly confirmed physical job completion.
   * Queuing alone MUST keep this false so UI never falsely claims print finished.
   */
  completionConfirmed: boolean;
  attempts: number;
  printerName: string;
  spoolerJobId: string | null;
  message: string;
  error: string | null;
  updatedAt: number | null;
  completedAt: number | null;
}

export interface EmailJobState {
  status: EmailJobStatus;
  recipient: string | null;
  deliveryMode: 'smtp' | 'local-outbox' | null;
  /** True ONLY after Google SMTP explicitly accepted the target recipient */
  smtpAccepted?: boolean;
  messageId?: string | null;
  messageIds?: string[];
  accepted?: string[];
  rejected?: string[];
  smtpResponse?: string | null;
  attachmentFilename?: string | null;
  attachmentSize?: number | null;
  attachments?: Array<{ filename: string; size: number; contentType: string }>;
  originalCount?: number;
  partCount?: number;
  error: string | null;
  sentAt: number | null;
  updatedAt: number | null;
}

export interface BoothGallerySummary {
  galleryToken: string;
  sessionCode: string;
  createdAt: number;
  completedAt: number;
  expiresAt: number;
  uploadStatus: string;
  galleryStatus: string;
  publicHostConfigured: boolean;
  publicUrl: string | null;
  localPath: string;
  assetCount: number;
}

export interface BoothRemoteSession {
  sessionId: string;
  frameName: string;
  createdAt: number;
  printJob: PrintJobState;
  emailJob?: EmailJobState;
  liveVideoJob?: LiveVideoJobState;
  gifStatus?: string;
  gallery?: BoothGallerySummary | null;
  customerClosed: boolean;
}

export const INITIAL_PRINT_JOB: PrintJobState = {
  jobId: null,
  status: 'idle',
  completionConfirmed: false,
  attempts: 0,
  printerName: 'Epson L3110',
  spoolerJobId: null,
  message: '',
  error: null,
  updatedAt: null,
  completedAt: null,
};

export const INITIAL_EMAIL_JOB: EmailJobState = {
  status: 'idle',
  recipient: null,
  deliveryMode: null,
  error: null,
  sentAt: null,
  updatedAt: null,
};
