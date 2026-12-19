import {
  PrinterConnectionType,
  PrinterPlatform,
  PrinterDevice,
} from './printer';

/**
 * Supported transport mechanisms for printer discovery.
 */
export type PrinterDiscoveryMethod = 'USB' | 'NETWORK';

/**
 * State machine status for discovery lifecycle.
 */
export type PrinterDiscoveryStatus = 'IDLE' | 'SCANNING' | 'COMPLETED' | 'FAILED';

/**
 * Standardized discovery error codes.
 */
export type PrinterDiscoveryErrorCode =
  | 'PERMISSION_DENIED'
  | 'USB_HOST_UNAVAILABLE'
  | 'NETWORK_UNAVAILABLE'
  | 'TIMEOUT'
  | 'DEVICE_UNREACHABLE'
  | 'SCAN_FAILED';

/**
 * Standardized discovery error interface.
 */
export interface PrinterDiscoveryError {
  code: PrinterDiscoveryErrorCode;
  message: string;
  method: PrinterDiscoveryMethod;
  details?: unknown;
}

/**
 * Candidate device detected during a discovery scan.
 *
 * NOTE ON ARCHITECTURAL BOUNDARIES & REVERSE-ENGINEERING EVIDENCE:
 * 1. A detected device is NOT automatically registered in the application.
 * 2. Platform architecture (PLATFORM_M vs PLATFORM_Z) MUST remain UNKNOWN
 *    at discovery time. The exact SoC architecture can only be confirmed by
 *    dispatching the SoC judge command (0x00 0xAC 0xFF 0xEE) over an active transport.
 * 3. USB VID 0x232B or mDNS advertising does not guarantee compatibility or print readiness.
 * 4. Failure to discover a printer does not prove incompatibility (e.g. firewall, dormant Wi-Fi sleep).
 */
export interface DiscoveredPrinterCandidate {
  name: string;
  model: string;
  manufacturer: string;
  connectionType: PrinterConnectionType;
  /**
   * Must remain UNKNOWN upon discovery until verified over active transport.
   */
  platform: PrinterPlatform;
  address?: string; // Network IP address (e.g. "192.168.1.100") or USB endpoint identifier
  port?: number; // Port (e.g. 9100) if discovered over network; null/undefined for USB
  vendorId?: number; // USB VID (e.g. 0x232B for Pantum) if discovered via USB
  productId?: number; // USB PID
  /**
   * Whether vendor identification (VID 0x232B or Pantum mDNS txtRecord) matches Pantum signatures.
   * Does NOT imply guaranteed printability.
   */
  isIdentifiedPantum: boolean;
  metadata?: Record<string, unknown>;
}

/**
 * Immutable discovery event result emitted by a discovery scanner.
 */
export interface PrinterDiscoveryResult {
  device: DiscoveredPrinterCandidate;
  discoveryMethod: PrinterDiscoveryMethod;
  discoveredAt: number; // Unix timestamp in milliseconds
}

