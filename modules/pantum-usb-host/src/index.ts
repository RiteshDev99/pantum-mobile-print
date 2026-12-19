import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import type {
  AclStatusQueryResult,
  JbigCompressionResult,
  PantumUsbCandidate,
  PantumUsbHostNativeModule,
  PdfMetadataResult,
  PdfRasterResult,
  PdfThumbnailResult,
  PrintScaleMode,
  PlatformQueryResult,
  PjlParsedStatus,
  PrintPreflightResult,
  PrintStreamAssemblyResult,
  PrintTransmissionResult,
  PrinterStatusQueryResult,
  RealTimeStatusResult,
  StripeCompressionDiagnostic,
  UsbClaimResult,
  UsbClaimStatus,
  UsbDeviceDetail,
  UsbDeviceInfo,
  UsbHostSupportResult,
  UsbInterfaceInfo,
  UsbPermissionResult,
  UsbReadResult,
  UsbReleaseResult,
  UsbTransferResult,
} from './PantumUsbHost.types';

// Load the native module optionally so it does not throw on iOS, Web, or standard Expo Go
const nativeModule = requireOptionalNativeModule<PantumUsbHostNativeModule>('PantumUsbHost');

/**
 * Pantum USB Vendor ID (8999 in decimal / 0x232B in hex).
 */
export const PANTUM_USB_VID = 0x232b;

/**
 * Statically verified Pantum Product IDs from driver and reverse-engineering audit.
 */
export const KNOWN_PANTUM_PIDS: Record<number, string> = {
  0xa43b: 'P2500',
  0xa43c: 'P2500W',
  0xa437: 'P2600',
};

/**
 * Checks whether the Pantum USB Host native module is compiled and available in the current runtime.
 * Returns false on iOS, Web, or when running in standard Expo Go without native builds.
 */
export function isAvailable(): boolean {
  if (Platform.OS !== 'android' || !nativeModule) {
    return false;
  }
  try {
    return nativeModule.isAvailable();
  } catch {
    return false;
  }
}

/**
 * Checks whether the current Android device hardware and system features support USB Host / OTG mode.
 * Gracefully returns an unsupported result on iOS and Web without throwing errors.
 */
export async function isUsbHostSupported(): Promise<UsbHostSupportResult> {
  if (Platform.OS !== 'android') {
    return {
      supported: false,
      available: false,
      platform: Platform.OS,
      reason: 'USB Host (OTG) communication is only supported on Android devices.',
    };
  }

  if (!nativeModule) {
    return {
      supported: false,
      available: false,
      platform: 'android',
      reason:
        'PantumUsbHost native module is not linked in this build. A development build (expo-dev-client) is required.',
    };
  }

  try {
    const supported = await nativeModule.isUsbHostSupported();
    return {
      supported,
      available: true,
      platform: 'android',
      reason: supported
        ? undefined
        : 'The Android device hardware or ROM does not support android.hardware.usb.host feature.',
    };
  } catch (error) {
    return {
      supported: false,
      available: true,
      platform: 'android',
      reason: error instanceof Error ? error.message : 'Unknown error querying USB Host capability.',
    };
  }
}

/**
 * Enumerates all currently connected USB devices on the Android device.
 *
 * Safe behavior:
 * - On iOS, Web, or when the native module is not linked, returns an empty array [].
 * - If no USB devices are attached, returns an empty array [].
 * - Does NOT request permission, open endpoints, or send USB transfers.
 * - Handles enumeration failures gracefully without crashing.
 */
export async function getConnectedUsbDevices(): Promise<UsbDeviceInfo[]> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return [];
  }

  try {
    const devices = await nativeModule.getConnectedUsbDevices();
    return Array.isArray(devices) ? devices : [];
  } catch (error) {
    console.warn('[PantumUsbHost] Failed to enumerate connected USB devices:', error);
    return [];
  }
}

/**
 * Checks whether Android USB host permission has already been granted for the specified device ID.
 */
export async function hasUsbPermission(deviceId: number): Promise<boolean> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return false;
  }

  try {
    return await nativeModule.hasUsbPermission(deviceId);
  } catch (error) {
    console.warn(`[PantumUsbHost] Failed to query permission for device ${deviceId}:`, error);
    return false;
  }
}

/**
 * Requests Android USB host permission from the user for the specified device ID via native OS modal.
 * Triggered explicitly by user action (never on launch).
 * Handles granted, denied, cancelled, and device disconnected states.
 */
export async function requestUsbPermission(deviceId: number): Promise<UsbPermissionResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      status: 'error',
      granted: false,
      error: 'USB Host communication is only supported on Android.',
    };
  }

  try {
    return await nativeModule.requestUsbPermission(deviceId);
  } catch (error) {
    console.warn(`[PantumUsbHost] Failed to request permission for device ${deviceId}:`, error);
    return {
      status: 'error',
      granted: false,
      error: error instanceof Error ? error.message : 'Unknown error during permission request',
    };
  }
}

/**
 * Retrieves the USB interfaces and endpoint descriptors for the specified device.
 * Requires granted USB permission for complete descriptor access on Android.
 */
export async function getDeviceInterfaces(deviceId: number): Promise<UsbInterfaceInfo[]> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return [];
  }

  try {
    const interfaces = await nativeModule.getDeviceInterfaces(deviceId);
    return Array.isArray(interfaces) ? interfaces : [];
  } catch (error) {
    console.warn(`[PantumUsbHost] Failed to inspect interfaces for device ${deviceId}:`, error);
    return [];
  }
}

/**
 * Performs complete descriptor inspection of the specified USB device.
 * Retrieves device identifiers, class info, interface hierarchy, and endpoint specifications.
 */
export async function inspectDevice(deviceId: number): Promise<UsbDeviceDetail | null> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return null;
  }

  try {
    return await nativeModule.inspectDevice(deviceId);
  } catch (error) {
    console.warn(`[PantumUsbHost] Failed to inspect device ${deviceId}:`, error);
    return null;
  }
}

/**
 * Identifies whether a given USB device is a Pantum printer candidate based on Vendor ID (0x232B).
 */
export function isPantumCandidate(device: UsbDeviceInfo): boolean {
  return device.vendorId === PANTUM_USB_VID;
}

/**
 * Resolves model name and static verification status from a Pantum Product ID.
 */
export function identifyPantumModel(productId: number): {
  model: string;
  isKnownModel: boolean;
} {
  const known = KNOWN_PANTUM_PIDS[productId];
  if (known) {
    return { model: known, isKnownModel: true };
  }
  return {
    model: `Pantum Series (0x${productId.toString(16).toUpperCase()})`,
    isKnownModel: false,
  };
}

/**
 * Discovers and filters all currently attached Pantum printer candidates,
 * verifying their permission status and dynamic interface/endpoint configurations.
 */
export async function findPantumCandidates(): Promise<PantumUsbCandidate[]> {
  const devices = await getConnectedUsbDevices();
  const pantumDevices = devices.filter(isPantumCandidate);

  const candidates: PantumUsbCandidate[] = [];

  for (const device of pantumDevices) {
    const modelInfo = identifyPantumModel(device.productId);
    const permission = await hasUsbPermission(device.deviceId);

    let interfaces: UsbInterfaceInfo[] | undefined;
    let details: UsbDeviceDetail | undefined;
    if (permission) {
      const inspected = await inspectDevice(device.deviceId);
      if (inspected) {
        details = inspected;
        interfaces = inspected.interfaces;
      } else {
        interfaces = await getDeviceInterfaces(device.deviceId);
      }
    }

    candidates.push({
      device,
      model: modelInfo.model,
      isKnownModel: modelInfo.isKnownModel,
      hasPermission: permission,
      interfaces,
      details,
    });
  }

  return candidates;
}

/**
 * Step 08B: Claims the dynamic printer interface on the specified USB device.
 * Opens device connection via UsbManager.openDevice() and invokes UsbDeviceConnection.claimInterface(intf, true).
 * Does NOT perform any bulk transfers or send data.
 */
export async function claimPrinterInterface(deviceId: number): Promise<UsbClaimResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      claimed: false,
      deviceId,
      error: 'USB interface claiming is only supported on Android.',
    };
  }

  try {
    return await nativeModule.claimPrinterInterface(deviceId);
  } catch (error) {
    console.warn(`[PantumUsbHost] Failed to claim interface for device ${deviceId}:`, error);
    return {
      success: false,
      claimed: false,
      deviceId,
      error: error instanceof Error ? error.message : 'Unknown error claiming interface',
    };
  }
}

/**
 * Step 08B: Releases the claimed printer interface and cleanly closes UsbDeviceConnection.
 */
export async function releasePrinterInterface(deviceId: number): Promise<UsbReleaseResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: true,
      released: false,
      deviceId,
      error: 'USB Host communication is only supported on Android.',
    };
  }

  try {
    return await nativeModule.releasePrinterInterface(deviceId);
  } catch (error) {
    console.warn(`[PantumUsbHost] Failed to release interface for device ${deviceId}:`, error);
    return {
      success: false,
      released: false,
      deviceId,
      error: error instanceof Error ? error.message : 'Unknown error releasing interface',
    };
  }
}

/**
 * Step 08B: Queries current claim status for the specified device ID.
 */
export async function getClaimStatus(deviceId: number): Promise<UsbClaimStatus> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      isClaimed: false,
      deviceId,
    };
  }

  try {
    return await nativeModule.getClaimStatus(deviceId);
  } catch {
    return {
      isClaimed: false,
      deviceId,
    };
  }
}

/**
 * Step 08C: USB Transport Layer - Controlled Bulk OUT transmission.
 * Sends data through the dynamically discovered Bulk OUT endpoint.
 *
 * Safe behavior:
 * - Never hardcodes endpoint addresses.
 * - Handles partial writes and configurable timeouts.
 * - Returns structured transfer metrics and timing.
 */
export async function bulkTransferOut(
  deviceId: number,
  dataBase64: string,
  timeoutMs: number = 3000
): Promise<UsbTransferResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      bytesTransferred: 0,
      endpointAddress: 0,
      direction: 'out',
      timeoutMs,
      error: 'USB Host bulkTransferOut is only supported on Android.',
    };
  }

  try {
    return await nativeModule.bulkTransferOut(deviceId, dataBase64, timeoutMs);
  } catch (error) {
    console.warn(`[PantumUsbHost] bulkTransferOut failed for device ${deviceId}:`, error);
    return {
      success: false,
      bytesTransferred: 0,
      endpointAddress: 0,
      direction: 'out',
      timeoutMs,
      error: error instanceof Error ? error.message : 'Unknown Bulk OUT error',
    };
  }
}

/**
 * Step 08C: Helper to transmit a hexadecimal string through Bulk OUT.
 */
export async function bulkTransferOutHex(
  deviceId: number,
  hexString: string,
  timeoutMs: number = 3000
): Promise<UsbTransferResult> {
  const cleanHex = hexString.replace(/\s+/g, '');
  if (cleanHex.length % 2 !== 0) {
    return {
      success: false,
      bytesTransferred: 0,
      endpointAddress: 0,
      direction: 'out',
      timeoutMs,
      error: 'Hex string must have an even number of digits',
    };
  }

  // Convert hex to bytes then to base64
  let binaryString = '';
  for (let i = 0; i < cleanHex.length; i += 2) {
    binaryString += String.fromCharCode(parseInt(cleanHex.substring(i, i + 2), 16));
  }
  const base64 = typeof btoa === 'function' ? btoa(binaryString) : '';

  return await bulkTransferOut(deviceId, base64, timeoutMs);
}

/**
 * Step 08C: USB Transport Layer - Controlled Bulk IN reception.
 * Receives data through the dynamically discovered Bulk IN endpoint.
 *
 * Safe behavior:
 * - Uses dynamic Bulk IN endpoint reference.
 * - Strictly respects configurable timeout (does not hang UI).
 * - Returns structured bytes count, base64 payload, and hex preview.
 */
export async function bulkTransferIn(
  deviceId: number,
  maxBytes: number = 512,
  timeoutMs: number = 1000
): Promise<UsbReadResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      bytesTransferred: 0,
      endpointAddress: 0,
      direction: 'in',
      timeoutMs,
      error: 'USB Host bulkTransferIn is only supported on Android.',
    };
  }

  try {
    return await nativeModule.bulkTransferIn(deviceId, maxBytes, timeoutMs);
  } catch (error) {
    console.warn(`[PantumUsbHost] bulkTransferIn failed for device ${deviceId}:`, error);
    return {
      success: false,
      bytesTransferred: 0,
      endpointAddress: 0,
      direction: 'in',
      timeoutMs,
      error: error instanceof Error ? error.message : 'Unknown Bulk IN error',
    };
  }
}

/**
 * Step 09B: Performs a controlled, one-time Pantum ACL SoC platform inquiry handshake.
 *
 * Sequence:
 *   1. \x1b%-12345X@PJL ENTER LANGUAGE=ACL\r\n (34 bytes)
 *   2. 00 AC FF EE + 12 zero bytes (16 bytes)
 *   3. \x1b%-12345X (9 bytes)
 * Evaluates 16-byte response header on Bulk IN, retrying boundedly on 0x80FF (BUSY).
 * Reads 32-byte payload if cmdData == 1 to identify PLATFORM_Z vs PLATFORM_M.
 *
 * Safe behavior:
 * - Requires claimed printer interface.
 * - Guarded against concurrent query operations.
 * - Completely Android-only with safe non-throwing iOS/Web fallbacks.
 */
export async function queryPrinterPlatform(
  deviceId: number,
  timeoutMs: number = 5000
): Promise<PlatformQueryResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      platform: 'UNKNOWN',
      rawSentHex: '',
      attempts: 0,
      elapsedMs: 0,
      error: 'USB Host communication is only supported on Android.',
    };
  }

  try {
    return await nativeModule.queryPrinterPlatform(deviceId, timeoutMs);
  } catch (error) {
    console.warn(`[PantumUsbHost] queryPrinterPlatform failed for device ${deviceId}:`, error);
    return {
      success: false,
      platform: 'UNKNOWN',
      rawSentHex: '',
      attempts: 0,
      elapsedMs: 0,
      error: error instanceof Error ? error.message : 'Unknown error during ACL SoC inquiry',
    };
  }
}

/**
 * Step 09E: Performs a manually triggered, read-only PJL printer status inquiry.
 *
 * Sequence:
 *   1. \x1b%-12345X (9 bytes UEL)
 *   2. @PJL\r\n (6 bytes PJL prefix)
 *   3. @PJL INFO STATUS\r\n (18 bytes status command)
 *   4. \x1b%-12345X (9 bytes UEL trailer)
 * Total: 42 bytes.
 *
 * Reads response on Bulk IN until Form Feed terminator (0x0C), timeout, or max size.
 *
 * Safe behavior:
 * - Requires claimed printer interface.
 * - Zero credentials required.
 * - Guarded against concurrent query operations.
 * - Completely Android-only with safe non-throwing iOS/Web fallbacks.
 */
export async function queryPrinterStatus(
  deviceId: number,
  timeoutMs: number = 3000
): Promise<PrinterStatusQueryResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      rawResponseHex: '',
      rawResponseText: '',
      bytesSent: 0,
      bytesReceived: 0,
      responseTerminated: false,
      parsedStatus: null,
      elapsedMs: 0,
      timedOut: false,
      error: 'USB Host communication is only supported on Android.',
    };
  }

  try {
    return await nativeModule.queryPrinterStatus(deviceId, timeoutMs);
  } catch (error) {
    console.warn(`[PantumUsbHost] queryPrinterStatus failed for device ${deviceId}:`, error);
    return {
      success: false,
      rawResponseHex: '',
      rawResponseText: '',
      bytesSent: 0,
      bytesReceived: 0,
      responseTerminated: false,
      parsedStatus: null,
      elapsedMs: 0,
      timedOut: false,
      error: error instanceof Error ? error.message : 'Unknown error during PJL status inquiry',
    };
  }
}

/**
 * Step 09F: Performs an official Pantum USB real-time status inquiry via Control Transfer.
 *
 * Wire parameters:
 *   - bmRequestType: 0xC1 (Device-to-Host, Vendor, Recipient: Interface)
 *   - bRequest: 0x03 (Vendor Status Request)
 *   - wValue: 0x0000
 *   - wIndex: 0x0000 (Interface 0)
 *   - wLength: 256 bytes
 *   - timeout: 2000 ms
 *
 * Safe behavior:
 * - Executed on default control endpoint 0 via UsbDeviceConnection.controlTransfer().
 * - Does NOT release or modify the claimed bulk interface.
 * - Does NOT interfere with the ACL inquiry.
 * - Does NOT automatically fallback to 0xC0.
 * - Parses the first 4 bytes as an unsigned little-endian 32-bit integer if available.
 * - Completely Android-only with safe non-throwing iOS/Web fallbacks.
 */
export async function queryPrinterRealTimeStatus(
  deviceId: number,
  timeoutMs: number = 2000
): Promise<RealTimeStatusResult> {
  const fallbackParams = {
    bmRequestType: '0xC1',
    bRequest: '0x03',
    wValue: '0x0000',
    wIndex: '0x0000',
    wLength: 256,
    timeoutMs,
  };

  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      transferResult: -1,
      bytesReceived: 0,
      rawResponseHex: '',
      requestParams: fallbackParams,
      statusWord: null,
      statusWordHex: null,
      elapsedMs: 0,
      error: 'USB Host communication is only supported on Android.',
    };
  }

  try {
    return await nativeModule.queryPrinterRealTimeStatus(deviceId, timeoutMs);
  } catch (error) {
    console.warn(`[PantumUsbHost] queryPrinterRealTimeStatus failed for device ${deviceId}:`, error);
    return {
      success: false,
      transferResult: -1,
      bytesReceived: 0,
      rawResponseHex: '',
      requestParams: fallbackParams,
      statusWord: null,
      statusWordHex: null,
      elapsedMs: 0,
      error: error instanceof Error ? error.message : 'Unknown error during real-time status inquiry',
    };
  }
}

/**
 * Step 09G: Performs an official Pantum USB real-time status inquiry with Recipient = Device (0xC0).
 *
 * Wire parameters:
 *   - bmRequestType: 0xC0 (Device-to-Host, Vendor, Recipient: Device)
 *   - bRequest: 0x03 (Vendor Status Request)
 *   - wValue: 0x0000
 *   - wIndex: 0x0000
 *   - wLength: 256 bytes
 *   - timeout: 2000 ms
 *
 * Safe behavior:
 * - Executed on default control endpoint 0 via UsbDeviceConnection.controlTransfer().
 * - Reuses existing authorized USB connection; does NOT release the claimed interface.
 * - Does NOT modify Step 09B ACL inquiry.
 * - Does NOT automatically retry with 0xC1.
 * - Parses first 4 bytes as unsigned little-endian 32-bit integer if available.
 * - Completely Android-only with safe non-throwing iOS/Web fallbacks.
 */
export async function queryPrinterRealTimeStatusDeviceRecipient(
  deviceId: number,
  timeoutMs: number = 2000
): Promise<RealTimeStatusResult> {
  const fallbackParams = {
    bmRequestType: '0xC0',
    bRequest: '0x03',
    wValue: '0x0000',
    wIndex: '0x0000',
    wLength: 256,
    timeoutMs,
  };

  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      transferResult: -1,
      bytesReceived: 0,
      rawResponseHex: '',
      requestParams: fallbackParams,
      statusWord: null,
      statusWordHex: null,
      elapsedMs: 0,
      error: 'USB Host communication is only supported on Android.',
    };
  }

  try {
    return await nativeModule.queryPrinterRealTimeStatusDeviceRecipient(deviceId, timeoutMs);
  } catch (error) {
    console.warn(`[PantumUsbHost] queryPrinterRealTimeStatusDeviceRecipient failed for device ${deviceId}:`, error);
    return {
      success: false,
      transferResult: -1,
      bytesReceived: 0,
      rawResponseHex: '',
      requestParams: fallbackParams,
      statusWord: null,
      statusWordHex: null,
      elapsedMs: 0,
      error: error instanceof Error ? error.message : 'Unknown error during real-time status (0xC0) inquiry',
    };
  }
}

/**
 * Step 10B: Manually triggered Pantum P2500 USB Bulk ACL Status Inquiry.
 * Issues the documented read-only Opcode 0x0F using the confirmed 59-byte PJL-ACL envelope
 * over USB Bulk OUT (0x01) and Bulk IN (0x81).
 *
 * @param deviceId Android USB device identifier
 * @param timeoutMs Maximum inquiry timeout in milliseconds (default: 5000)
 */
export async function queryPrinterAclStatus(
  deviceId: number,
  timeoutMs: number = 5000
): Promise<AclStatusQueryResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      bytesTransmitted: 0,
      bytesReceived: 0,
      attempts: 0,
      elapsedMs: 0,
      error: 'USB Host communication is only supported on Android.',
    };
  }

  try {
    return await nativeModule.queryPrinterAclStatus(deviceId, timeoutMs);
  } catch (error) {
    console.warn(`[PantumUsbHost] queryPrinterAclStatus failed for device ${deviceId}:`, error);
    return {
      success: false,
      bytesTransmitted: 0,
      bytesReceived: 0,
      attempts: 0,
      elapsedMs: 0,
      error: error instanceof Error ? error.message : 'Unknown error during ACL status inquiry',
    };
  }
}

/**
 * Inspects a local PDF document using Android's native PdfRenderer.
 * Retrieves page count, dimensions (points) of page 0, and file size.
 *
 * @param fileUri File URI or content URI pointing to a valid PDF
 */
export async function getPdfMetadata(fileUri: string): Promise<PdfMetadataResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      fileUri,
      pageCount: 0,
      pageWidthPoints: 0,
      pageHeightPoints: 0,
      fileSizeBytes: 0,
      elapsedMs: 0,
      error: 'Native PDF inspection is only supported on Android.',
    };
  }

  try {
    return await nativeModule.getPdfMetadata(fileUri);
  } catch (error) {
    console.warn(`[PantumUsbHost] getPdfMetadata failed for ${fileUri}:`, error);
    return {
      success: false,
      fileUri,
      pageCount: 0,
      pageWidthPoints: 0,
      pageHeightPoints: 0,
      fileSizeBytes: 0,
      elapsedMs: 0,
      error: error instanceof Error ? error.message : 'Unknown error during PDF inspection',
    };
  }
}

/**
 * Renders a single PDF page into a 1-bpp monochrome packed raster stream at 600 DPI.
 * Output geometry: 4,736 px width (592 BPL) x 6,780 lines = 4,007,760 bytes.
 * Uses bounded 256-line strip rendering to eliminate memory spikes.
 * Output is written directly to a raw spool file in the app cache directory.
 *
 * @param fileUri File URI or content URI pointing to a valid PDF
 * @param pageIndex Zero-based page index (defaults to 0)
 * @param ditherMode Binarization mode ('threshold')
 */
export async function renderPdfPageToMonochrome(
  fileUri: string,
  pageIndex: number = 0,
  ditherMode: string = 'threshold',
  scaleMode: PrintScaleMode = 'fit'
): Promise<PdfRasterResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      fileUri,
      pageIndex,
      sourceWidthPoints: 0,
      sourceHeightPoints: 0,
      outputWidthPixels: 4736,
      outputHeightPixels: 6780,
      bitsPerPixel: 1,
      bytesPerRow: 592,
      totalBytes: 0,
      outputFilePath: '',
      elapsedMs: 0,
      ditherMode,
      error: 'Native PDF rasterization is only supported on Android.',
    };
  }

  try {
    return await nativeModule.renderPdfPageToMonochrome(fileUri, pageIndex, ditherMode, scaleMode);
  } catch (error) {
    console.warn(`[PantumUsbHost] renderPdfPageToMonochrome failed for ${fileUri} page ${pageIndex}:`, error);
    return {
      success: false,
      fileUri,
      pageIndex,
      sourceWidthPoints: 0,
      sourceHeightPoints: 0,
      outputWidthPixels: 4736,
      outputHeightPixels: 6780,
      bitsPerPixel: 1,
      bytesPerRow: 592,
      totalBytes: 0,
      outputFilePath: '',
      elapsedMs: 0,
      ditherMode,
      error: error instanceof Error ? error.message : 'Unknown error during PDF rasterization',
    };
  }
}

/**
 * Renders a small JPEG preview of one PDF page (for page pickers).
 */
export async function renderPdfPageThumbnail(
  fileUri: string,
  pageIndex: number,
  maxWidthPx: number = 300
): Promise<PdfThumbnailResult> {
  const failed = (error: string): PdfThumbnailResult => ({
    success: false,
    pageIndex,
    uri: null,
    width: 0,
    height: 0,
    pageWidthPoints: 0,
    pageHeightPoints: 0,
    error,
  });
  if (Platform.OS !== 'android' || !nativeModule) {
    return failed('PDF previews are only supported on Android.');
  }
  try {
    return await nativeModule.renderPdfPageThumbnail(fileUri, pageIndex, maxWidthPx);
  } catch (error) {
    return failed(error instanceof Error ? error.message : 'Unknown error rendering PDF preview');
  }
}

/**
 * Deletes all page previews made by renderPdfPageThumbnail.
 */
export async function clearPdfThumbnails(): Promise<boolean> {
  if (Platform.OS !== 'android' || !nativeModule) return false;
  try {
    return await nativeModule.clearPdfThumbnails();
  } catch {
    return false;
  }
}

/**
 * Step 11C: Compresses a 1-bpp monochrome raster spool file stripe-by-stripe into JBIG1 PSCD.
 * Partitions the 4,736 x 6,780 scanlines into 27 discrete stripes (26 x 256 + 1 x 124).
 * Compresses each stripe with libjbig (JBG_ILEAVE | JBG_SMID, JBG_TPBON).
 * Verifies that every stripe ends with the 0xFF 0x02 SDNORM marker.
 * Performs independent round-trip decoding on every stripe to prove 100% raster equivalence.
 * Writes 48-byte Pantum PL stripe header + compressed PSCD directly to output spool file.
 *
 * @param inputRawPath Filesystem path to uncompressed 1-bpp monochrome raster file
 * @param applyBitReversal Whether to apply Pantum ASIC MSB->LSB bit normalization (defaults to true)
 */
export async function compressRasterToJbigStripes(
  inputRawPath: string,
  applyBitReversal: boolean = true
): Promise<JbigCompressionResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      inputRawPath,
      outputSpoolPath: '',
      totalStripes: 0,
      rawTotalBytes: 0,
      compressedPayloadBytes: 0,
      totalSpoolBytes: 0,
      allMarkersFF02: false,
      allStripesRasterEquivalent: false,
      elapsedMs: 0,
      bitReversalApplied: applyBitReversal,
      stripes: [],
      error: 'Native JBIG1 compression is only supported on Android.',
    };
  }

  try {
    return await nativeModule.compressRasterToJbigStripes(inputRawPath, applyBitReversal);
  } catch (error) {
    console.warn(`[PantumUsbHost] compressRasterToJbigStripes failed for ${inputRawPath}:`, error);
    return {
      success: false,
      inputRawPath,
      outputSpoolPath: '',
      totalStripes: 0,
      rawTotalBytes: 0,
      compressedPayloadBytes: 0,
      totalSpoolBytes: 0,
      allMarkersFF02: false,
      allStripesRasterEquivalent: false,
      elapsedMs: 0,
      bitReversalApplied: applyBitReversal,
      stripes: [],
      error: error instanceof Error ? error.message : 'Unknown error during JBIG1 compression',
    };
  }
}

/**
 * Assembles the complete wire-level Pantum PL print stream (Step 11D).
 * Strictly offline: creates the final .prn spool file containing PJL preamble,
 * 7 setup ACL frames, 27 stripe frames (48B headers + PSCD), teardown frames, and PJL EOJ.
 * Performs full structural and checksum validation.
 *
 * @param inputJbigPath Filesystem path to the temporary .jbig spool file from Step 11C
 * @param jobTitle Optional document title or job owner string
 */
export async function assemblePrintStream(
  inputJbigPath: string,
  jobTitle?: string | null
): Promise<PrintStreamAssemblyResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      inputJbigPath,
      outputStreamPath: '',
      pjlHeaderBytes: 0,
      setupFramesBytes: 0,
      stripesPayloadBytes: 0,
      teardownFramesBytes: 0,
      pjlTrailerBytes: 0,
      totalStreamBytes: 0,
      allChecksumsValid: false,
      allSdnormValid: false,
      framingValid: false,
      stripeCount: 0,
      elapsedMs: 0,
      error: 'Print stream assembly is only supported on Android.',
    };
  }

  try {
    return await nativeModule.assemblePrintStream(inputJbigPath, jobTitle);
  } catch (error) {
    console.warn(`[PantumUsbHost] assemblePrintStream failed for ${inputJbigPath}:`, error);
    return {
      success: false,
      inputJbigPath,
      outputStreamPath: '',
      pjlHeaderBytes: 0,
      setupFramesBytes: 0,
      stripesPayloadBytes: 0,
      teardownFramesBytes: 0,
      pjlTrailerBytes: 0,
      totalStreamBytes: 0,
      allChecksumsValid: false,
      allSdnormValid: false,
      framingValid: false,
      stripeCount: 0,
      elapsedMs: 0,
      error: error instanceof Error ? error.message : 'Unknown error during print stream assembly',
    };
  }
}

/**
 * Step 11E: Streams a validated .prn print stream file to the printer over USB Bulk OUT.
 *
 * Safety Guarantees:
 * - Chunked transmission with bounded timeouts.
 * - Dynamic Bulk OUT endpoint verification (address 0x01).
 * - Pre-flight verification of spool file wire framing.
 * - Atomic cancellation support via cancelPrintJob().
 * - NO automatic retry if a transmission fails midway.
 */
export async function transmitPrintJob(
  deviceId: number,
  filePath: string,
  chunkSize: number = 4096,
  timeoutPerChunkMs: number = 5000
): Promise<PrintTransmissionResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      success: false,
      bytesTransferred: 0,
      totalBytes: 0,
      chunksSent: 0,
      chunkSize,
      elapsedMs: 0,
      throughputKBps: 0,
      endpointAddress: 0,
      partialTransmission: false,
      cancelled: false,
      error: 'USB print job transmission is only supported on Android.',
    };
  }

  try {
    return await nativeModule.transmitPrintJob(deviceId, filePath, chunkSize, timeoutPerChunkMs);
  } catch (error) {
    console.warn(`[PantumUsbHost] transmitPrintJob failed for device ${deviceId}:`, error);
    return {
      success: false,
      bytesTransferred: 0,
      totalBytes: 0,
      chunksSent: 0,
      chunkSize,
      elapsedMs: 0,
      throughputKBps: 0,
      endpointAddress: 0,
      partialTransmission: false,
      cancelled: false,
      error: error instanceof Error ? error.message : 'Unknown error during print job transmission',
    };
  }
}

/**
 * Validates all pre-flight conditions for physical print transmission WITHOUT sending any bytes to Bulk OUT.
 */
export async function validatePrintJobPreflight(
  deviceId: number,
  filePath: string
): Promise<PrintPreflightResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return {
      valid: false,
      vid: 0,
      pid: 0,
      interfaceId: -1,
      interfaceClass: 0,
      interfaceClaimed: false,
      interfaceReleased: false,
      connectionClosed: false,
      endpointAddress: 0,
      endpointDirection: 0,
      endpointType: 0,
      maxPacketSize: 0,
      fileSizeBytes: 0,
      spoolValidated: false,
      error: 'USB print job preflight validation is only supported on Android.',
    };
  }

  try {
    return await nativeModule.validatePrintJobPreflight(deviceId, filePath);
  } catch (error) {
    console.warn(`[PantumUsbHost] validatePrintJobPreflight failed for device ${deviceId}:`, error);
    return {
      valid: false,
      vid: 0,
      pid: 0,
      interfaceId: -1,
      interfaceClass: 0,
      interfaceClaimed: false,
      interfaceReleased: false,
      connectionClosed: false,
      endpointAddress: 0,
      endpointDirection: 0,
      endpointType: 0,
      maxPacketSize: 0,
      fileSizeBytes: 0,
      spoolValidated: false,
      error: error instanceof Error ? error.message : 'Unknown preflight error',
    };
  }
}

/**
 * Cancels an active print transmission in progress.
 */
export async function cancelPrintJob(): Promise<boolean> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return false;
  }
  try {
    return await nativeModule.cancelPrintJob();
  } catch {
    return false;
  }
}

/**
 * Deletes all temporary raw spool files from the application cache directory.
 */
export async function cleanupTemporaryRasterFiles(): Promise<boolean> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return false;
  }
  try {
    return await nativeModule.cleanupTemporaryRasterFiles();
  } catch {
    return false;
  }
}

export * from './PantumUsbHost.types';

// ---------------------------------------------------------------------------
// Share / "Open with": a PDF sent to this app from another app
// ---------------------------------------------------------------------------

export type SharedFileResult =
  | { success: true; uri: string; name: string; size: number }
  | { success: false; error: string };

/** The PDF this app was opened with by a share, once; null if none. */
export async function getInitialSharedFile(): Promise<SharedFileResult | null> {
  if (Platform.OS !== 'android' || !nativeModule) return null;
  try {
    return (await (nativeModule as unknown as { getInitialSharedFile(): Promise<SharedFileResult | null> }).getInitialSharedFile()) ?? null;
  } catch (error) {
    console.warn('[PantumUsbHost] getInitialSharedFile failed:', error);
    return null;
  }
}

/** Calls back each time a PDF is shared to the app while it is already open. */
export function addSharedFileListener(listener: (file: SharedFileResult) => void): { remove(): void } {
  const emitter = nativeModule as unknown as {
    addListener?: (event: string, cb: (file: SharedFileResult) => void) => { remove(): void };
  } | null;
  if (Platform.OS !== 'android' || !emitter?.addListener) return { remove() {} };
  return emitter.addListener('onSharedFile', listener);
}


export type ImageToPdfResult =
  | { success: true; uri: string; name: string; size: number }
  | { success: false; error: string };

/** Turns a photo into a one-page PDF (photo's own size at 300 dpi) for printing. */
export async function convertImageToPdf(imageUri: string, displayName?: string | null): Promise<ImageToPdfResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return { success: false, error: 'Photo printing is only supported on Android.' };
  }
  try {
    return await (
      nativeModule as unknown as {
        convertImageToPdf(uri: string, name: string | null): Promise<ImageToPdfResult>;
      }
    ).convertImageToPdf(imageUri, displayName ?? null);
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export type PassportSheetResult =
  | { success: true; uri: string; name: string; size: number; placed: number; maxCount: number }
  | { success: false; error: string };

/** Builds an A4 PDF with `count` passport photos of widthMm × heightMm, with cut lines. */
export async function makePassportSheet(
  imageUri: string,
  widthMm: number,
  heightMm: number,
  count: number,
  displayName?: string | null
): Promise<PassportSheetResult> {
  if (Platform.OS !== 'android' || !nativeModule) {
    return { success: false, error: 'Passport photos are only supported on Android.' };
  }
  try {
    return await (
      nativeModule as unknown as {
        makePassportSheet(
          uri: string,
          w: number,
          h: number,
          count: number,
          name: string | null
        ): Promise<PassportSheetResult>;
      }
    ).makePassportSheet(imageUri, widthMm, heightMm, count, displayName ?? null);
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
