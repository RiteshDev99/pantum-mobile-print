/**
 * Print job lifecycle and tracking types.
 */

export type PrintJobStatus =
  | 'QUEUED'
  | 'PREPARING'
  | 'PRINTING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface PrintJob {
  id: string;
  documentId: string;
  printerId: string;
  status: PrintJobStatus;
  copies: number;
  createdAt: number;
  errorMessage?: string;
}

