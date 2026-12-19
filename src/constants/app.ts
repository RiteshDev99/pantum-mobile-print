/**
 * Application-level metadata and default settings.
 */

import { SupportedDocumentFormat } from '../types/document';

export const APP_NAME = 'Pantum Mobile';

export const APP_VERSION = '1.0.0';

export const SUPPORTED_DOCUMENT_FORMATS: readonly SupportedDocumentFormat[] = [
  'PDF',
  'PNG',
  'JPEG',
] as const;

export const DEFAULT_PRINT_COPIES = 1;

