/**
 * Pantum PL / ACL Protocol Constants.
 *
 * NOTE: These constants are derived directly from static disassembly of native macOS
 * and Windows driver binaries (pt2500Filter and PtRender.dll) and verified software test
 * executions. Physical hardware validation on a connected Pantum printer remains pending.
 */

/**
 * Total length in bytes of the Pantum raster stripe header.
 * Primary source: pt2500Filter disassembly at 0x100004196 (`movw $0x300b, %cx`).
 * Classification: STATICALLY VERIFIED.
 */
export const PANTUM_STRIPE_HEADER_LENGTH = 48;

/**
 * 3-byte command prefix identifying a raster stripe frame (cmdRasterStripe).
 * Bytes: 0x0B (frame header), 0x30 (48-byte length), 0x1A (command ID).
 * Primary source: pt2500Filter disassembly at 0x100004188 / 0x100004196.
 * Classification: STATICALLY VERIFIED.
 */
export const PANTUM_STRIPE_COMMAND_PREFIX: readonly [number, number, number] = [
  0x0b, 0x30, 0x1a,
] as const;

/**
 * Byte offset within the 48-byte stripe header where the one-byte two's-complement
 * checksum is stored: (-sum(bytes 0..46)) & 0xFF.
 * Primary source: pt2500Filter disassembly at 0x100004418-0x100004427.
 * Classification: STATICALLY VERIFIED.
 */
export const PANTUM_STRIPE_CHECKSUM_OFFSET = 0x2f;

/**
 * Scanline height for standard intermediate raster stripes on 600 DPI monochrome raster.
 * For A4 (6,780 total scanlines), stripes 0..25 have height 256, and final stripe 26 has height 124.
 * Primary source: pt2500Filter disassembly at 0x100004020-0x10000403e.
 * Classification: STATICALLY VERIFIED & SOFTWARE EXPERIMENTALLY VERIFIED.
 */
export const PANTUM_STANDARD_STRIPE_HEIGHT_LINES = 256;

/**
 * Normalized monochrome raster width in pixels at 600 DPI.
 * Hardware ASIC crops 600-byte (4,800 px) buffers to 592 bytes (4,736 px).
 * Primary source: pt2500Filter disassembly at 0x100006419-0x100006430 and header offset 0x07.
 * Classification: STATICALLY VERIFIED.
 */
export const PANTUM_RASTER_WIDTH_PIXELS = 4736;

/**
 * Bytes per scanline for normalized 4,736-pixel 1-bpp monochrome raster (4,736 / 8 = 592).
 * Primary source: pt2500Filter disassembly at 0x100006430.
 * Classification: STATICALLY VERIFIED.
 */
export const PANTUM_BYTES_PER_LINE = 592;

/**
 * Compression method identifier for ITU-T T.82 JBIG1 QM-coding stored at stripe header offset 0x05.
 * Primary source: pt2500Filter disassembly at 0x1000041bc (`movups %xmm0, 0x3`).
 * Classification: STATICALLY VERIFIED.
 */
export const PANTUM_COMPRESSION_JBIG1 = 0x01;

