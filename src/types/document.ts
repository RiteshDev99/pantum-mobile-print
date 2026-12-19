/**
 * Document representation and processing lifecycle status types.
 */

export type SupportedDocumentFormat = 'PDF' | 'PNG' | 'JPEG';

export interface DocumentFile {
  id: string;
  name: string;
  uri: string;
  format: SupportedDocumentFormat;
  size: number;
  createdAt: number;
}

export type DocumentProcessingStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
