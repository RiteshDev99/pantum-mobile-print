/**
 * Printer domain types for device representation and connection status.
 */

export type PrinterConnectionType = 'USB' | 'NETWORK';

export type PrinterConnectionStatus = 'CONNECTED' | 'DISCONNECTED' | 'CONNECTING' | 'ERROR';

export type PrinterPlatform = 'PLATFORM_M' | 'PLATFORM_Z' | 'UNKNOWN';

export interface PrinterDevice {
  id: string;
  name: string;
  model: string;
  manufacturer: string;
  connectionType: PrinterConnectionType;
  connectionStatus: PrinterConnectionStatus;
  platform: PrinterPlatform;
  address?: string;
  metadata?: Record<string, unknown>;
}
