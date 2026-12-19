/**
 * Printer connection and platform constants.
 */

import { PrinterConnectionType, PrinterPlatform } from '../types/printer';

export const CONNECTION_TYPES: readonly PrinterConnectionType[] = ['USB', 'NETWORK'] as const;

export const PRINTER_PLATFORMS: readonly PrinterPlatform[] = [
  'PLATFORM_M',
  'PLATFORM_Z',
  'UNKNOWN',
] as const;

/**
 * Standard RAW TCP printing port (AppSocket / JetDirect).
 *
 * NOTE: Port 9100 is a planned RAW TCP transport setting based on our reverse-engineering
 * investigation and standard network printer architecture. It is not empirical proof that
 * every physical Pantum printer model or firmware variant has port 9100 enabled.
 */
export const DEFAULT_RAW_PRINT_PORT = 9100;

/**
 * Pantum USB Vendor ID (VID) 0x232B.
 */
export const PANTUM_USB_VID = 0x232b;
