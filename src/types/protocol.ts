/**
 * Pantum PL / ACL Protocol Data Models.
 *
 * Grounded in static disassembly of pt2500Filter (0x100004180 - 0x100004430).
 */

export interface PantumAclFrame {
  commandId: number; // e.g. 0x0A (init), 0x0B (stripe), 0x0C (teardown)
  payload: Uint8Array;
  rawFrame: Uint8Array;
}

/**
 * Validated 48-byte Stripe Header (Frame magic: 0x0B 0x30 0x1A).
 */
export interface PantumStripeHeader {
  magic: [0x0B, 0x30, 0x1A];
  plane: number; // Offset 0x03: 0x00 = monochrome
  compressionMethod: number; // Offset 0x05: 0x01 = JBIG1
  lineWidthPixels: number; // Offset 0x07..0x0A: Little-Endian uint32 (e.g. 4736 px = 592 BPL)
  stripeHeightLines: number; // Offset 0x0B..0x0E: Little-Endian uint32 (e.g. 256 or 124)
  duplicateStripeHeightLines: number; // Offset 0x0F..0x12: Mirror of 0x0B..0x0E
  coordinateConstant: [0x00, 0x00, 0x03, 0x58]; // Offset 0x13..0x16: ASIC coordinate constant
  compressedPayloadLength: number; // Offset 0x17..0x1A: Little-Endian uint32
  duplicateCompressedPayloadLength: number; // Offset 0x1B..0x1E: Little-Endian uint32
  stripeIndex: number; // Offset 0x24..0x26: Little-Endian 24-bit uint (0-based)
  structuralMarker: 0x03; // Offset 0x27: Structural marker byte
  checksum: number; // Offset 0x2F: One-byte two's-complement checksum (-sum(0..46)) & 0xFF
}

/**
 * Inbound 16-byte ACL Status Response buffer (from USB bulk-in or TCP port 9100).
 */
export interface PantumStatusResponse {
  header: Uint8Array; // 16 bytes
  statusCode: number; // Byte 2
  cmdData: number; // Byte 4
  isSupportedSoc: boolean; // PLATFORM_Z check
}

