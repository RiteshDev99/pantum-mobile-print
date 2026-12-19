/**
 * Bit reversal lookup table and conversion utilities.
 *
 * Grounded in pt2500Filter disassembly (0x100001161 - 0x1000011c8):
 * Hardware requires 180-degree image orientation adjustment consisting of
 * vertical line inversion and horizontal bit-reversal prior to JBIG encoding.
 *
 * Classification: STATICALLY VERIFIED & SOFTWARE EXPERIMENTALLY VERIFIED.
 */

// Precomputed 256-entry byte bit-reversal lookup table
export const BIT_REVERSAL_TABLE: Uint8Array = (() => {
  const table = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let reversed = 0;
    for (let bit = 0; bit < 8; bit++) {
      if ((i & (1 << bit)) !== 0) {
        reversed |= 1 << (7 - bit);
      }
    }
    table[i] = reversed;
  }
  return table;
})();

/**
 * Reverse all bits in each byte of an input buffer in-place or returning a new buffer.
 *
 * @param input Raw monochrome raster buffer.
 * @param inPlace If true, mutates input; if false, allocates and returns a new Uint8Array.
 * @returns Bit-reversed buffer.
 */
export function reverseBits(input: Uint8Array, inPlace: boolean = false): Uint8Array {
  const output = inPlace ? input : new Uint8Array(input.length);
  const table = BIT_REVERSAL_TABLE;
  for (let i = 0; i < input.length; i++) {
    output[i] = table[input[i]];
  }
  return output;
}

