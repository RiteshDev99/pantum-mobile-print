import type { PlatformOSType } from 'react-native';

/**
 * Endpoint descriptor details.
 */
export interface UsbEndpointInfo {
  /** Raw endpoint address (e.g., 0x01 for Bulk OUT, 0x81 for Bulk IN) */
  address: number;
  /** Endpoint number (without direction bit) */
  endpointNumber: number;
  /** Direction: 'out' (host-to-device) or 'in' (device-to-host) */
  direction: 'out' | 'in';
  /** Transfer type: 'bulk' | 'interrupt' | 'control' | 'isochronous' | 'unknown' */
  type: 'bulk' | 'interrupt' | 'control' | 'isochronous' | 'unknown';
  /** Maximum packet size in bytes */
  maxPacketSize: number;
  /** Endpoint attributes */
  attributes: number;
  /** Polling interval in frames / microframes */
  interval: number;
}

/**
 * Interface descriptor details.
 */
export interface UsbInterfaceInfo {
  /** Zero-based interface index/id */
  id: number;
  /** USB Interface Class code (7 = Printer, 255 = Vendor Specific) */
  interfaceClass: number;
  /** USB Interface Subclass code */
  interfaceSubclass: number;
  /** USB Interface Protocol code */
  interfaceProtocol: number;
  /** Total number of endpoints in this interface */
  endpointCount: number;
  /** Interface name string descriptor, if available */
  name: string | null;
  /** Whether this interface declares standard USB Printer Class (0x07) */
  isPrinterClass: boolean;
  /** Whether this interface contains at least one Bulk OUT endpoint */
  hasBulkOut: boolean;
  /** Whether this interface contains at least one Bulk IN endpoint */
  hasBulkIn: boolean;
  /** Whether this interface is a valid candidate for Pantum binary streaming */
  isSupportedPrinterInterface: boolean;
  /** List of endpoints exposed by this interface */
  endpoints: UsbEndpointInfo[];
}

/**
 * Basic USB Device Descriptor information retrieved during device enumeration.
 */
export interface UsbDeviceInfo {
  /** Unique integer ID assigned by Android UsbManager for the current session */
  deviceId: number;
  /** System device name/path assigned by Android kernel (e.g., /dev/bus/usb/001/002) */
  deviceName: string;
  /** USB Vendor ID (decimal integer, e.g. 8999 for 0x232B) */
  vendorId: number;
  /** USB Product ID (decimal integer, e.g. 42042 for 0xA43A, 42043 for 0xA43B) */
  productId: number;
  /** USB Device Class code (e.g. 0 for defined at interface level, 7 for printer) */
  deviceClass: number;
  /** USB Device Subclass code */
  deviceSubclass: number;
  /** USB Device Protocol code */
  deviceProtocol: number;
  /** Manufacturer name string descriptor, when safely accessible */
  manufacturerName: string | null;
  /** Product name string descriptor, when safely accessible */
  productName: string | null;
  /** Total number of USB interfaces exposed by the device configuration */
  interfaceCount: number;
}

/**
 * Detailed USB Device descriptor inspected after permission is granted.
 */
export interface UsbDeviceDetail extends UsbDeviceInfo {
  /** Serial number string descriptor, safely read once permission is granted */
  serialNumber: string | null;
  /** Whether USB permission is confirmed granted */
  hasPermission: boolean;
  /** Complete list of interfaces and their respective endpoints */
  interfaces: UsbInterfaceInfo[];
}

/**
 * USB permission request status outcomes.
 */
export type UsbPermissionStatus =
  | 'granted'
  | 'denied'
  | 'cancelled'
  | 'disconnected'
  | 'error';

/**
 * USB permission request result.
 */
export interface UsbPermissionResult {
  status: UsbPermissionStatus;
  granted: boolean;
  error?: string;
}

/**
 * Pantum Printer candidate identification result.
 */
export interface PantumUsbCandidate {
  device: UsbDeviceInfo;
  /** Matched printer model name (e.g. 'P2500', 'P2500W', 'P2600') */
  model: string;
  /** Whether this PID is statically verified in our reverse-engineering audit */
  isKnownModel: boolean;
  /** Whether Android USB host permission is currently granted for this device */
  hasPermission: boolean;
  /** Dynamic interfaces and endpoints (available once permission is granted) */
  interfaces?: UsbInterfaceInfo[];
  /** Detailed device inspection if inspected */
  details?: UsbDeviceDetail;
}

/**
 * Result of the USB Host capability verification.
 */
export interface UsbHostSupportResult {
  /** Whether the underlying platform and OS supports USB Host / OTG */
  supported: boolean;
  /** Whether the native module is loaded and available */
  available: boolean;
  /** Operating system platform name */
  platform: PlatformOSType | 'unknown';
  /** Human-readable explanation or error message if unsupported */
  reason?: string;
}

/**
 * Result of claiming a USB printer interface.
 */
export interface UsbClaimResult {
  /** Whether the claim operation succeeded */
  success: boolean;
  /** Whether the interface is currently claimed */
  claimed: boolean;
  /** Device ID */
  deviceId: number;
  /** Dynamically claimed interface ID (e.g., 0) */
  interfaceId?: number;
  /** Raw address of the Bulk IN endpoint (e.g., 0x81) */
  bulkInEndpoint?: number;
  /** Raw address of the Bulk OUT endpoint (e.g., 0x01) */
  bulkOutEndpoint?: number;
  /** Maximum packet size in bytes (e.g., 512) */
  maxPacketSize?: number;
  /** Whether this connection was already claimed in a previous operation */
  alreadyClaimed?: boolean;
  /** Detailed error message if the claim failed */
  error?: string;
}

/**
 * Result of releasing a claimed USB printer interface.
 */
export interface UsbReleaseResult {
  /** Whether the release operation completed without errors */
  success: boolean;
  /** Whether the interface was released */
  released: boolean;
  /** Device ID */
  deviceId: number;
  /** Interface ID released */
  interfaceId?: number;
  /** Error message if any step failed */
  error?: string;
}

/**
 * Current claim state of a USB device.
 */
export interface UsbClaimStatus {
  /** Whether the device's printer interface is currently claimed */
  isClaimed: boolean;
  /** Device ID */
  deviceId: number;
  /** Interface ID if claimed */
  interfaceId?: number;
  /** Bulk IN endpoint address if claimed */
  bulkInEndpoint?: number;
  /** Bulk OUT endpoint address if claimed */
  bulkOutEndpoint?: number;
  /** Endpoint max packet size in bytes */
  maxPacketSize?: number;
}

/**
 * Result of a USB Bulk OUT data transfer.
 */
export interface UsbTransferResult {
  /** Whether the transfer succeeded */
  success: boolean;
  /** Number of bytes successfully transferred */
  bytesTransferred: number;
  /** Raw endpoint address used (e.g., 0x01) */
  endpointAddress: number;
  /** Transfer direction ('out' | 'in') */
  direction: 'out' | 'in';
  /** Timeout configured in milliseconds */
  timeoutMs: number;
  /** Elapsed time in milliseconds */
  elapsedMs?: number;
  /** Whether the transfer timed out */
  timedOut?: boolean;
  /** Error message if transfer failed */
  error?: string;
}

/**
 * Result of a USB Bulk IN read operation.
 */
export interface UsbReadResult extends UsbTransferResult {
  /** Base64-encoded representation of the received bytes */
  dataBase64?: string;
  /** Space-separated hexadecimal representation (e.g., "1B 00 02 FF") */
  dataHex?: string;
  /** Printable ASCII character preview */
  textPreview?: string;
}

/**
 * Step 09B: Result of an ACL SoC platform inquiry handshake.
 */
export interface PlatformQueryResult {
  /** Whether the query succeeded and returned a valid response */
  success: boolean;
  /** Detected architecture platform: 'PLATFORM_Z', 'PLATFORM_M', or 'UNKNOWN' */
  platform: 'PLATFORM_Z' | 'PLATFORM_M' | 'UNKNOWN';
  /** Numerical status code from header (e.g., 0xEEFF for OK, 0x80FF for BUSY) */
  statusCode?: number;
  /** Hexadecimal status code string (e.g., "0xEEFF") */
  statusCodeHex?: string;
  /** Human-readable status description (e.g., "STATUS_OK", "STATUS_BUSY") */
  statusDescription?: string;
  /** cmdData word from header (0x0100 in LE / 0x0001 in BE) */
  cmdData?: number;
  /** Space-separated hex string of the exact 59 bytes transmitted */
  rawSentHex: string;
  /** Space-separated hex string of the 16-byte header received */
  rawHeaderHex?: string;
  /** Space-separated hex string of the 32-byte payload received (if cmdData == 1) */
  rawPayloadHex?: string;
  /** Number of read attempts required */
  attempts: number;
  /** Total elapsed time in milliseconds */
  elapsedMs: number;
  /** Error message if inquiry failed */
  error?: string;
}

/**
 * Parsed PJL status fields.
 */
export interface PjlParsedStatus {
  /** Numeric status code (e.g., 10001 for Ready) */
  code?: number;
  /** Display string reported by the printer (e.g., "Ready", "Paper Jam") */
  display?: string;
  /** Online flag (true if ONLINE=TRUE, false if ONLINE=FALSE) */
  online?: boolean;
}

/**
 * Step 09E: Result of a read-only PJL status inquiry.
 */
export interface PrinterStatusQueryResult {
  /** Whether the status query succeeded and returned a valid response */
  success: boolean;
  /** Space-separated hexadecimal representation of the raw response received */
  rawResponseHex: string;
  /** ASCII string representation of the raw response received */
  rawResponseText: string;
  /** Number of bytes sent (should be 42) */
  bytesSent: number;
  /** Number of bytes received from the printer */
  bytesReceived: number;
  /** Whether the response was properly terminated with Form Feed (0x0C) */
  responseTerminated: boolean;
  /** Parsed CODE, DISPLAY, and ONLINE fields, if present */
  parsedStatus: PjlParsedStatus | null;
  /** Total elapsed time in milliseconds */
  elapsedMs: number;
  /** Whether the query timed out waiting for the response */
  timedOut: boolean;
  /** Error details if the query failed */
  error?: string;
}

/**
 * Exact USB Setup packet parameters used for the control transfer.
 */
export interface RealTimeStatusRequestParams {
  bmRequestType: string;
  bRequest: string;
  wValue: string;
  wIndex: string;
  wLength: number;
  timeoutMs: number;
}

/**
 * Step 09F: Result of a USB real-time status control-transfer inquiry.
 */
export interface RealTimeStatusResult {
  /** Whether the control transfer succeeded and returned data */
  success: boolean;
  /** Return value from Android UsbDeviceConnection.controlTransfer (bytes read or negative error code) */
  transferResult: number;
  /** Number of bytes received from default control endpoint 0 */
  bytesReceived: number;
  /** Space-separated hexadecimal representation of the raw response received */
  rawResponseHex: string;
  /** Exact USB Setup packet request parameters used */
  requestParams: RealTimeStatusRequestParams;
  /** Parsed 32-bit unsigned little-endian status integer (bytes 0..3), if at least 4 bytes were received */
  statusWord: number | null;
  /** Hexadecimal formatted string of statusWord (e.g., "0x00000000"), if at least 4 bytes were received */
  statusWordHex: string | null;
  /** Total elapsed time in milliseconds */
  elapsedMs: number;
  /** Error details if the transfer failed or stalled */
  error?: string | null;
}

/**
 * Step 10B/10D: Result of an ACL status inquiry (Opcode 0x0F) over USB Bulk endpoints.
 */
export interface AclStatusQueryResult {
  /** Whether the opcode was acknowledged and the follow-up payload read succeeded */
  success: boolean;
  /** Response status description: 'OPCODE_ACKNOWLEDGED', 'STATUS_BUSY', 'INVALID_MAGIC', etc. */
  statusDescription?: string | null;
  /** Numerical opcode echo word from 16-byte header (e.g., 0x0FFF) */
  opcodeEchoWord?: number | null;
  /** Hexadecimal opcode echo string (e.g., "0x0FFF") */
  opcodeEcho?: string | null;
  /** Numerical status code (legacy compatibility) */
  statusCode?: number | null;
  /** Hexadecimal status code string (legacy compatibility) */
  statusCodeHex?: string | null;
  /** cmdData word from header */
  cmdData?: number | null;
  /** Total bytes transmitted (59 bytes) */
  bytesTransmitted: number;
  /** Total bytes received (16-byte header + payload bytes) */
  bytesReceived: number;
  /** Number of header bytes received (16) */
  headerBytesReceived?: number;
  /** Expected payload size (240 bytes) */
  payloadExpected?: number;
  /** Number of payload bytes received (out of 240) */
  payloadBytesReceived?: number;
  /** Whether the follow-up 240-byte payload read succeeded */
  payloadReadSuccess?: boolean;
  /** Validated IPv4 address string (offset 0x00, max 48 bytes), or null if unassigned/unavailable */
  ipv4Address?: string | null;
  /** Validated IPv6 address string (offset 0x30, max 48 bytes), or null if unassigned/unavailable */
  ipv6Address?: string | null;
  /** Whether a valid non-unspecified IPv4 address is assigned */
  ipv4Available?: boolean;
  /** Whether a valid non-unspecified IPv6 address is assigned */
  ipv6Available?: boolean;
  /** Derived network configuration status: 'IP_ASSIGNED', 'NO_IP_ASSIGNED', or 'UNKNOWN' */
  networkConfigurationStatus?: 'IP_ASSIGNED' | 'NO_IP_ASSIGNED' | 'UNKNOWN' | null;
  /** Space-separated hex string of the 16-byte header */
  rawHeaderHex?: string | null;
  /** Number of polling attempts executed */
  attempts: number;
  /** Elapsed time in milliseconds */
  elapsedMs: number;
  /** USB endpoints used */
  endpoints?: {
    bulkOut: number;
    bulkIn: number;
  } | null;
  /** Error message if the query or payload read failed */
  error?: string | null;
}

/**
 * Result of native PDF inspection via Android's PdfRenderer.
 */
export interface PdfMetadataResult {
  /** Whether the PDF file was successfully inspected */
  success: boolean;
  /** URI of the inspected PDF file */
  fileUri: string;
  /** Total number of pages in the PDF document */
  pageCount: number;
  /** Width in PostScript points (1/72") of the first page (e.g. 595 for A4) */
  pageWidthPoints: number;
  /** Height in PostScript points (1/72") of the first page (e.g. 842 for A4) */
  pageHeightPoints: number;
  /** Total file size in bytes */
  fileSizeBytes: number;
  /** Inspection time in milliseconds */
  elapsedMs: number;
  /** Error message if inspection failed */
  error?: string | null;
}

/**
 * Result of native PDF-to-monochrome 1-bpp rasterization at 600 DPI.
 */
/**
 * How a PDF page is placed on the paper.
 * - fit: keep proportions, fit the printable area, centred (landscape pages rotated)
 * - actual: 100% size, centred (landscape pages rotated); overflow is cut off
 * - stretch: stretch to fill the printable area (may distort)
 */
export type PrintScaleMode = 'fit' | 'actual' | 'stretch';

/**
 * Small JPEG preview of one PDF page.
 */
export interface PdfThumbnailResult {
  success: boolean;
  pageIndex: number;
  /** file:// URI of the JPEG preview */
  uri: string | null;
  width: number;
  height: number;
  pageWidthPoints: number;
  pageHeightPoints: number;
  error: string | null;
}

export interface PdfRasterResult {
  /** Whether rasterization succeeded */
  success: boolean;
  /** URI of the rendered source PDF file */
  fileUri: string;
  /** Zero-based page index rendered */
  pageIndex: number;
  /** Source PDF page width in PostScript points */
  sourceWidthPoints: number;
  /** Source PDF page height in PostScript points */
  sourceHeightPoints: number;
  /** Target raster width in pixels (4,736) */
  outputWidthPixels: number;
  /** Target raster height in scanlines (6,780) */
  outputHeightPixels: number;
  /** Bits per pixel (1 bpp bi-level monochrome) */
  bitsPerPixel: number;
  /** Bytes per scanline (592 bytes/row = 4736 / 8) */
  bytesPerRow: number;
  /** Total bytes written to raw spool file (4,007,760 bytes = 592 * 6780) */
  totalBytes: number;
  /** Absolute filesystem path of the temporary raw spool file */
  outputFilePath: string;
  /** Rasterization processing duration in milliseconds */
  elapsedMs: number;
  /** Dithering or binarization mode applied ('threshold') */
  ditherMode: string;
  /** Error message if rasterization failed */
  error?: string | null;
}

/**
 * Diagnostic metrics for a single compressed JBIG stripe.
 */
export interface StripeCompressionDiagnostic {
  /** 0-based stripe sequence index (0 to 26) */
  stripeIndex: number;
  /** Scanline height of this stripe (256, or 124 for the final stripe) */
  stripeHeight: number;
  /** Uncompressed raster bytes for this stripe */
  rawBytes: number;
  /** Compressed JBIG PSCD payload byte count */
  compressedBytes: number;
  /** Whether the compressed PSCD bitstream terminates with the standard 0xFF 0x02 SDNORM marker */
  hasTerminationMarker: boolean;
  /** Whether round-trip decoding matches the uncompressed input raster bit-for-bit */
  rasterEquivalent: boolean;
}

/**
 * Result of native JBIG1 27-stripe compression.
 */
export interface JbigCompressionResult {
  /** Whether all stripes compressed and validated successfully */
  success: boolean;
  /** Filesystem path of the input uncompressed 1-bpp monochrome raster */
  inputRawPath: string;
  /** Filesystem path of the output temporary spool file containing 48-byte headers + PSCD */
  outputSpoolPath: string;
  /** Total number of stripes processed (expected: 27) */
  totalStripes: number;
  /** Total uncompressed bytes across all stripes (4,013,760 bytes) */
  rawTotalBytes: number;
  /** Total compressed PSCD payload bytes across all stripes */
  compressedPayloadBytes: number;
  /** Total bytes written to spool file (including 48-byte headers: 27 * 48 + payload) */
  totalSpoolBytes: number;
  /** Whether every single stripe terminated with the verified 0xFF 0x02 marker */
  allMarkersFF02: boolean;
  /** Whether every single stripe achieved 100% mathematical raster equivalence */
  allStripesRasterEquivalent: boolean;
  /** Total compression and validation duration in milliseconds */
  elapsedMs: number;
  /** Whether horizontal bit-reversal (MSB->LSB normalization) was applied */
  bitReversalApplied: boolean;
  /** Detailed per-stripe diagnostics */
  stripes: StripeCompressionDiagnostic[];
  /** Error message if compression or validation failed */
  error?: string | null;
}

/**
 * Result of offline PJL/PL print stream assembly (Step 11D).
 */
export interface PrintStreamAssemblyResult {
  /** Whether the complete wire stream was assembled and passed structural validation */
  success: boolean;
  /** Filesystem path of the input temporary JBIG spool file */
  inputJbigPath: string;
  /** Filesystem path of the final output .prn wire stream file */
  outputStreamPath: string;
  /** Byte count of the PJL preamble envelope */
  pjlHeaderBytes: number;
  /** Byte count of the 7 pre-stripe setup ACL frames (expected: 88 bytes) */
  setupFramesBytes: number;
  /** Total byte count of the 27 stripe frames (headers + PSCD) */
  stripesPayloadBytes: number;
  /** Byte count of the 2 teardown ACL frames (expected: 8 bytes) */
  teardownFramesBytes: number;
  /** Byte count of the trailing PJL EOJ / UEL footer (expected: 34 bytes) */
  pjlTrailerBytes: number;
  /** Total byte count of the complete wire print stream */
  totalStreamBytes: number;
  /** Whether all two's-complement checksums (setup, stripe, teardown) are valid */
  allChecksumsValid: boolean;
  /** Whether all 27 stripes terminate with the 0xFF 0x02 SDNORM marker */
  allSdnormValid: boolean;
  /** Whether the full outer and inner framing is valid */
  framingValid: boolean;
  /** Total number of stripes confirmed in the wire stream (expected: 27) */
  stripeCount: number;
  /** Assembly and validation duration in milliseconds */
  elapsedMs: number;
  /** Error message if assembly or validation failed */
  error?: string | null;
}

/**
 * Diagnostics result from physical USB Bulk OUT print stream transmission (Step 11E).
 */
export interface PrintTransmissionResult {
  /** Whether all bytes were successfully transmitted to the printer Bulk OUT endpoint */
  success: boolean;
  /** Actual number of bytes confirmed transmitted across the USB bus */
  bytesTransferred: number;
  /** Confirmed completed bytes transmitted across the USB bus prior to any failure */
  confirmedBytesTransferred?: number;
  /** Byte count attempted in the failing chunk where actual hardware acceptance is indeterminate */
  indeterminateBytesOnFailure?: number;
  /** Total byte count of the spool file expected to be transmitted */
  totalBytes: number;
  /** Total number of chunks dispatched */
  chunksSent: number;
  /** Size of each chunk in bytes */
  chunkSize: number;
  /** Total transmission duration in milliseconds */
  elapsedMs: number;
  /** Average transmission throughput in KB/s */
  throughputKBps: number;
  /** Bulk OUT endpoint address used (expected: 0x01) */
  endpointAddress: number;
  /** Whether the transmission failed midway after sending partial data (CRITICAL: NEVER RETRY) */
  partialTransmission: boolean;
  /** Whether transmission was aborted by user cancellation */
  cancelled: boolean;
  /** Error message if transmission failed or timed out */
  error?: string | null;
}

export interface PrintPreflightResult {
  valid: boolean;
  vid: number;
  pid: number;
  interfaceId: number;
  interfaceClass: number;
  interfaceClaimed: boolean;
  interfaceReleased: boolean;
  connectionClosed: boolean;
  endpointAddress: number;
  endpointDirection: number;
  endpointType: number;
  maxPacketSize: number;
  fileSizeBytes: number;
  spoolValidated: boolean;
  error?: string | null;
}

/**
 * Raw native module interface exposed through JSI / Expo Modules API.
 */
export interface PantumUsbHostNativeModule {
  isAvailable(): boolean;
  isUsbHostSupported(): Promise<boolean>;
  getConnectedUsbDevices(): Promise<UsbDeviceInfo[]>;
  hasUsbPermission(deviceId: number): Promise<boolean>;
  requestUsbPermission(deviceId: number): Promise<UsbPermissionResult>;
  getDeviceInterfaces(deviceId: number): Promise<UsbInterfaceInfo[]>;
  inspectDevice(deviceId: number): Promise<UsbDeviceDetail | null>;
  claimPrinterInterface(deviceId: number): Promise<UsbClaimResult>;
  releasePrinterInterface(deviceId: number): Promise<UsbReleaseResult>;
  getClaimStatus(deviceId: number): Promise<UsbClaimStatus>;
  bulkTransferOut(deviceId: number, dataBase64: string, timeoutMs: number): Promise<UsbTransferResult>;
  bulkTransferIn(deviceId: number, maxBytes: number, timeoutMs: number): Promise<UsbReadResult>;
  queryPrinterPlatform(deviceId: number, timeoutMs: number): Promise<PlatformQueryResult>;
  queryPrinterStatus(deviceId: number, timeoutMs: number): Promise<PrinterStatusQueryResult>;
  queryPrinterRealTimeStatus(deviceId: number, timeoutMs: number): Promise<RealTimeStatusResult>;
  queryPrinterRealTimeStatusDeviceRecipient(deviceId: number, timeoutMs: number): Promise<RealTimeStatusResult>;
  queryPrinterAclStatus(deviceId: number, timeoutMs: number): Promise<AclStatusQueryResult>;
  getPdfMetadata(fileUri: string): Promise<PdfMetadataResult>;
  renderPdfPageToMonochrome(
    fileUri: string,
    pageIndex: number,
    ditherMode: string,
    scaleMode: PrintScaleMode
  ): Promise<PdfRasterResult>;
  renderPdfPageThumbnail(fileUri: string, pageIndex: number, maxWidthPx: number): Promise<PdfThumbnailResult>;
  clearPdfThumbnails(): Promise<boolean>;
  compressRasterToJbigStripes(inputRawPath: string, applyBitReversal: boolean): Promise<JbigCompressionResult>;
  assemblePrintStream(inputJbigPath: string, jobTitle?: string | null): Promise<PrintStreamAssemblyResult>;
  transmitPrintJob(deviceId: number, filePath: string, chunkSize?: number, timeoutPerChunkMs?: number): Promise<PrintTransmissionResult>;
  validatePrintJobPreflight(deviceId: number, filePath: string): Promise<PrintPreflightResult>;
  cancelPrintJob(): Promise<boolean>;
  cleanupTemporaryRasterFiles(): Promise<boolean>;
}
