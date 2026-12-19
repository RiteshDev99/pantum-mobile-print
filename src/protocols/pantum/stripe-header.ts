/**
 * Exact 48-byte Pantum Raster Stripe Header Builder & Validator.
 *
 * Grounded in static disassembly of pt2500Filter (0x100004180 - 0x100004430):
 * Primary source for PLATFORM_Z (P2500 series).
 *
 * Classification: STATICALLY VERIFIED & SOFTWARE EXPERIMENTALLY VERIFIED.
 */

import {
  PANTUM_STRIPE_HEADER_LENGTH,
  PANTUM_STRIPE_COMMAND_PREFIX,
  PANTUM_STRIPE_CHECKSUM_OFFSET,
  PANTUM_STANDARD_STRIPE_HEIGHT_LINES,
  PANTUM_RASTER_WIDTH_PIXELS,
  PANTUM_COMPRESSION_JBIG1,
} from '../../constants/pantum';

export interface StripeHeaderOptions {
  /**
   * Stripe sequence index (0-based, e.g. 0 to 26 for standard A4).
   */
  stripeIndex: number;

  /**
   * Scanline height of this specific stripe (typically 256, or 124 for the 27th A4 stripe).
   * Defaults to 256.
   */
  stripeHeight?: number;

  /**
   * Line width in pixels. Defaults to 4736 (592 bytes per line).
   */
  lineWidthPixels?: number;

  /**
   * Byte length of the compressed JBIG payload that follows this header.
   */
  compressedPayloadLength: number;
}

/**
 * Build an exact 48-byte stripe header matching official pt2500Filter output.
 *
 * @param options Header parameters including stripe index and compressed payload length.
 * @returns 48-byte Uint8Array containing fully formatted and checksummed header.
 */
export function buildStripeHeader(options: StripeHeaderOptions): Uint8Array {
  const header = new Uint8Array(PANTUM_STRIPE_HEADER_LENGTH);
  const dataView = new DataView(header.buffer, header.byteOffset, header.byteLength);

  const lineWidth = options.lineWidthPixels ?? PANTUM_RASTER_WIDTH_PIXELS;
  const stripeHeight = options.stripeHeight ?? PANTUM_STANDARD_STRIPE_HEIGHT_LINES;
  const payloadLen = options.compressedPayloadLength;
  const stripeIdx = options.stripeIndex;

  // 0x00..0x02: Frame header magic (0x0B, 0x30, 0x1A)
  header[0] = PANTUM_STRIPE_COMMAND_PREFIX[0]; // 0x0B (cmdRasterStripe transport header)
  header[1] = PANTUM_STRIPE_COMMAND_PREFIX[1]; // 0x30 (Total header byte length = 48)
  header[2] = PANTUM_STRIPE_COMMAND_PREFIX[2]; // 0x1A (Command ID)

  // 0x03: Channel / Plane (0x00 = Monochrome plane)
  header[3] = 0x00;

  // 0x04: Reserved
  header[4] = 0x00;

  // 0x05: Compression Method (0x01 = ITU-T T.82 JBIG1)
  header[5] = PANTUM_COMPRESSION_JBIG1;

  // 0x06: Reserved
  header[6] = 0x00;

  // 0x07..0x0A: Line width in pixels (Little-Endian uint32, e.g. 4736 = 0x00001280)
  dataView.setUint32(7, lineWidth, true);

  // 0x0B..0x0E: Stripe height in scanlines (Little-Endian uint32, e.g. 256)
  dataView.setUint32(11, stripeHeight, true);

  // 0x0F..0x12: Duplicate stripe height (Little-Endian uint32, exact mirror)
  dataView.setUint32(15, stripeHeight, true);

  // 0x13..0x16: Hardware ASIC coordinate / buffer capacity constant (00 00 03 58)
  header[19] = 0x00;
  header[20] = 0x00;
  header[21] = 0x03;
  header[22] = 0x58;

  // 0x17..0x1A: Compressed JBIG payload length (Little-Endian uint32)
  dataView.setUint32(23, payloadLen, true);

  // 0x1B..0x1E: Duplicate compressed JBIG payload length (Little-Endian uint32)
  dataView.setUint32(27, payloadLen, true);

  // 0x1F..0x23: Fixed zero padding bytes
  header[31] = 0x00;
  header[32] = 0x00;
  header[33] = 0x00;
  header[34] = 0x00;
  header[35] = 0x00;

  // 0x24..0x26: 24-bit Little-Endian sequential stripe index (0-based)
  header[36] = stripeIdx & 0xff;
  header[37] = (stripeIdx >> 8) & 0xff;
  header[38] = (stripeIdx >> 16) & 0xff;

  // 0x27: Structural stripe marker byte (Always 0x03 across all stripes)
  header[39] = 0x03;

  // 0x28..0x2E: Trailing zero padding bytes (7 zero bytes)
  for (let i = 40; i <= 46; i++) {
    header[i] = 0x00;
  }

  // 0x2F: One-byte two's-complement checksum (-sum(bytes 0..46)) & 0xFF
  // Disassembly: 0x100004418 - 0x100004427 calculates checksum so that sum(0..47) % 256 === 0
  let sum = 0;
  for (let i = 0; i < 47; i++) {
    sum += header[i];
  }
  const checksum = (-sum) & 0xff;
  header[PANTUM_STRIPE_CHECKSUM_OFFSET] = checksum;

  return header;
}

/**
 * Validate a 48-byte stripe header against official Pantum protocol specifications.
 *
 * @param header 48-byte Uint8Array.
 * @returns Object indicating validity and detailed validation fields.
 */
export function validateStripeHeader(header: Uint8Array): {
  isValid: boolean;
  errors: string[];
  stripeIndex?: number;
  stripeHeight?: number;
  payloadLength?: number;
} {
  const errors: string[] = [];

  if (!header || header.length !== PANTUM_STRIPE_HEADER_LENGTH) {
    return {
      isValid: false,
      errors: [`Invalid header length: expected 48 bytes, got ${header?.length ?? 0}`],
    };
  }

  // Check magic prefix
  if (
    header[0] !== PANTUM_STRIPE_COMMAND_PREFIX[0] ||
    header[1] !== PANTUM_STRIPE_COMMAND_PREFIX[1] ||
    header[2] !== PANTUM_STRIPE_COMMAND_PREFIX[2]
  ) {
    errors.push(
      `Invalid magic prefix: expected [0x0B, 0x30, 0x1A], got [0x${header[0].toString(16)}, 0x${header[1].toString(16)}, 0x${header[2].toString(16)}]`
    );
  }

  // Check compression method
  if (header[5] !== PANTUM_COMPRESSION_JBIG1) {
    errors.push(`Invalid compression identifier at offset 0x05: expected 0x01, got 0x${header[5].toString(16)}`);
  }

  // Check duplicate height
  const dataView = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const height1 = dataView.getUint32(11, true);
  const height2 = dataView.getUint32(15, true);
  if (height1 !== height2) {
    errors.push(`Stripe height mismatch: offset 0x0B (${height1}) != offset 0x0F (${height2})`);
  }

  // Check duplicate payload length
  const payloadLen1 = dataView.getUint32(23, true);
  const payloadLen2 = dataView.getUint32(27, true);
  if (payloadLen1 !== payloadLen2) {
    errors.push(`Payload length mismatch: offset 0x17 (${payloadLen1}) != offset 0x1B (${payloadLen2})`);
  }

  // Check structural marker
  if (header[39] !== 0x03) {
    errors.push(`Invalid marker byte at offset 0x27: expected 0x03, got 0x${header[39].toString(16)}`);
  }

  // Check checksum: sum over all 48 bytes modulo 256 MUST be 0
  let totalSum = 0;
  for (let i = 0; i < 48; i++) {
    totalSum += header[i];
  }
  if ((totalSum & 0xff) !== 0) {
    errors.push(`Invalid checksum at offset 0x2F: sum of all 48 bytes modulo 256 is ${totalSum & 0xff} (expected 0)`);
  }

  const stripeIndex = header[36] | (header[37] << 8) | (header[38] << 16);

  return {
    isValid: errors.length === 0,
    errors,
    stripeIndex,
    stripeHeight: height1,
    payloadLength: payloadLen1,
  };
}

