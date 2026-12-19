package expo.modules.pantumusbhost

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Step 11G-D: Direct JVM Unit Tests for Production Kotlin Spool Validator.
 * Tests PantumUsbHostModule.validateSpoolFileWireStream directly against compiled bytecode.
 */
class PantumSpoolValidatorTest {

  private fun aclChecksum(data: ByteArray, offset: Int, length: Int): Byte {
    var sum = 0
    for (i in 0 until length) {
      sum += data[offset + i].toInt() and 0xFF
    }
    return (((-sum) and 0xFF)).toByte()
  }

  private fun buildStream(
    payloadLengths: List<Int>,
    delimiter: ByteArray = byteArrayOf(0x00, 0x00),
    teardown1: ByteArray = byteArrayOf(0x0B, 0x04, 0x18, 0xD9.toByte()),
    teardown2: ByteArray = byteArrayOf(0x0B, 0x04, 0x17, 0xDA.toByte()),
    trailer: ByteArray = "\u001b%-12345X@PJL\r\n@PJL EOJ\r\n\u001b%-12345X\r\n".toByteArray(Charsets.ISO_8859_1),
    corruptCsumStripe: Int? = null,
    corruptDupLenStripe: Int? = null,
    corruptSdnormStripe: Int? = null,
    corruptMagicStripe: Int? = null,
    corruptChannelStripe: Int? = null,
    corruptWidthStripe: Int? = null,
    corruptHeightStripe: Int? = null,
    corruptIndexStripe: Int? = null,
    overrideRawPrimaryLen: Long? = null,
    overrideRawPrimaryLenStripe: Int? = null,
    overrideRawDupLen: Long? = null,
    trailingBytes: ByteArray = byteArrayOf()
  ): ByteArray {
    require(payloadLengths.size == 27) { "Must have exactly 27 payload lengths" }

    val out = mutableListOf<Byte>()

    // 1. Preamble (138B)
    val pjl = (
      "\u001b%-12345X@PJL\r\n" +
      "@PJL LANGUAGEVERSION=1.0\r\n" +
      "@PJL JOBTIME=12:00:00:01:01:2026\r\n" +
      "@PJL JOBOWNER=PantumMobile-Android2\r\n" +
      "@PJL ENTER LANGUAGE=PL\r\n"
    ).toByteArray(Charsets.ISO_8859_1)
    assertEquals(136, pjl.size)
    for (b in pjl) out.add(b)
    out.add(0.toByte())
    out.add(0.toByte())
    assertEquals(138, out.size)

    // 2. Setup Frames (88B total)
    val f1 = byteArrayOf(0x0B, 0x05, 0x1F, 0x00, 0xD1.toByte(), 0x00, 0x00)
    val f2 = byteArrayOf(0x0B, 0x09, 0x11, 0x10, 0x01, 0x00, 0x00, 0x00, 0xCA.toByte(), 0x00, 0x00)
    val f3 = byteArrayOf(0x0B, 0x05, 0x15, 0x02, 0xD9.toByte(), 0x00, 0x00, 0x00, 0x00)
    val f4 = byteArrayOf(0x0B, 0x12, 0x12, 0x01, 0x00, 0x3C, 0x3C, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x56, 0x00, 0x00)
    val f5 = byteArrayOf(0x0B, 0x0C, 0x13, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xD6.toByte(), 0x00, 0x00)
    val f6 = byteArrayOf(0x0B, 0x07, 0x19, 0x18, 0x3D, 0x00, 0x80.toByte(), 0x00, 0x00)
    val f7 = byteArrayOf(0x0B, 0x12, 0x0C, 0x00, 0x20, 0x80.toByte(), 0x12, 0x7C, 0x1A, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x8F.toByte())
    val setupBytes = f1 + f2 + f3 + f4 + f5 + f6 + f7
    assertEquals(88, setupBytes.size)
    for (b in setupBytes) out.add(b)
    assertEquals(226, out.size)

    // 3. 27 Stripes
    for (s in 0 until 27) {
      val stripeH = if (s == 26) 124 else 256
      val pscdLen = payloadLengths[s]

      val hdr = ByteArray(48)
      // Magic 0x0B 0x30 0x1A
      hdr[0] = 0x0B.toByte()
      hdr[1] = 0x30.toByte()
      hdr[2] = 0x1A.toByte()
      if (corruptMagicStripe == s) {
        hdr[0] = 0x00.toByte()
      }

      // Channel 0 monochrome, compression 1 JBIG1: 0x00 0x00 0x01 0x00
      hdr[3] = 0x00.toByte()
      hdr[4] = 0x00.toByte()
      hdr[5] = 0x01.toByte()
      hdr[6] = 0x00.toByte()
      if (corruptChannelStripe == s) {
        hdr[5] = 0x02.toByte() // Wrong compression
      }

      // Width 4736 (0x1280)
      hdr[7] = 0x80.toByte()
      hdr[8] = 0x12.toByte()
      hdr[9] = 0x00.toByte()
      hdr[10] = 0x00.toByte()
      if (corruptWidthStripe == s) {
        hdr[7] = 0x00.toByte() // Wrong width
      }

      // Height
      hdr[11] = (stripeH and 0xFF).toByte()
      hdr[12] = ((stripeH shr 8) and 0xFF).toByte()
      hdr[15] = hdr[11]
      hdr[16] = hdr[12]
      if (corruptHeightStripe == s) {
        hdr[11] = 0x50.toByte() // Wrong height
      }

      // Hardware constant 0x00 0x00 0x03 0x58
      hdr[19] = 0x00.toByte()
      hdr[20] = 0x00.toByte()
      hdr[21] = 0x03.toByte()
      hdr[22] = 0x58.toByte()

      // Primary payload length
      val primaryLenToUse = if (overrideRawPrimaryLenStripe == s && overrideRawPrimaryLen != null) overrideRawPrimaryLen else pscdLen.toLong()
      val bbPrimary = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putLong(primaryLenToUse).array()
      hdr[23] = bbPrimary[0]
      hdr[24] = bbPrimary[1]
      hdr[25] = bbPrimary[2]
      hdr[26] = bbPrimary[3]

      // Duplicate payload length
      val dupLenToUse = if (overrideRawPrimaryLenStripe == s && overrideRawDupLen != null) {
        overrideRawDupLen
      } else if (corruptDupLenStripe == s) {
        primaryLenToUse + 1
      } else {
        primaryLenToUse
      }
      val bbDup = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putLong(dupLenToUse).array()
      hdr[27] = bbDup[0]
      hdr[28] = bbDup[1]
      hdr[29] = bbDup[2]
      hdr[30] = bbDup[3]

      // Stripe index
      val idxToUse = if (corruptIndexStripe == s) s + 1 else s
      hdr[36] = (idxToUse and 0xFF).toByte()
      hdr[37] = ((idxToUse shr 8) and 0xFF).toByte()
      hdr[38] = ((idxToUse shr 16) and 0xFF).toByte()
      hdr[39] = 0x03.toByte()

      // Checksum
      if (corruptCsumStripe == s) {
        hdr[47] = ((aclChecksum(hdr, 0, 47).toInt() + 1) and 0xFF).toByte()
      } else {
        hdr[47] = aclChecksum(hdr, 0, 47)
      }

      for (b in hdr) out.add(b)

      // Payload
      val payload = ByteArray(pscdLen)
      if (pscdLen >= 2) {
        if (corruptSdnormStripe == s) {
          payload[pscdLen - 2] = 0x00.toByte()
          payload[pscdLen - 1] = 0x00.toByte()
        } else {
          payload[pscdLen - 2] = 0xFF.toByte()
          payload[pscdLen - 1] = 0x02.toByte()
        }
      }
      for (b in payload) out.add(b)
    }

    // 3b. Delimiter
    for (b in delimiter) out.add(b)

    // 4. Teardown
    for (b in teardown1) out.add(b)
    for (b in teardown2) out.add(b)

    // 5. Trailer
    for (b in trailer) out.add(b)

    // 6. Trailing bytes
    for (b in trailingBytes) out.add(b)

    return out.toByteArray()
  }

  // ===========================================================================
  // GROUP A — Valid Streams
  // ===========================================================================

  @Test
  fun testGroupA_ValidBlankTestPage_Passes() {
    val totalStripesTarget = 52222
    val totalPayloadTarget = totalStripesTarget - (27 * 48) // 50,926 B
    val basePscd = totalPayloadTarget / 27 // 1886 B
    val remPscd = totalPayloadTarget % 27 // 4 B
    val lengths = List(27) { s -> basePscd + if (s == 26) remPscd else 0 }

    val stream = buildStream(lengths)
    assertEquals(52494, stream.size)

    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNull("Blank test page of 52,494 bytes must pass validator: $error", error)
  }

  @Test
  fun testGroupA_ValidVariableLengthPayloadStream_Passes() {
    val lengths = listOf(
      16, 32, 64, 128, 256, 512, 1024, 2048, 3500, 400,
      150, 75, 200, 310, 890, 1200, 45, 90, 1100, 800,
      650, 320, 210, 180, 95, 50, 120
    )
    val stream = buildStream(lengths)
    assertTrue("Variable length stream should differ from 52,494 bytes", stream.size != 52494)

    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNull("Variable length stream must pass validator: $error", error)
  }

  @Test
  fun testGroupA_ValidStep11J_Artifact_Passes() {
    val artifactFile = File("../../../../tests/artifacts_step11j/test_page_step11j.prn")
    if (artifactFile.exists()) {
      val bytes = artifactFile.readBytes()
      assertEquals("Step 11J PRN must be exactly 40,851 bytes", 40851, bytes.size)
      val error = PantumUsbHostModule.validateSpoolFileWireStream(bytes)
      assertNull("Step 11J PRN file must pass production Kotlin validator: $error", error)
    }
  }

  // ===========================================================================
  // GROUP B — Malformed Streams
  // ===========================================================================

  @Test
  fun testGroupB_CorruptedMagicHeader_Rejects() {
    val lengths = List(27) { 100 }
    val stream = buildStream(lengths, corruptMagicStripe = 3)
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("missing 0x0B 0x30 0x1A magic header"))
  }

  @Test
  fun testGroupB_CorruptedChannelCompression_Rejects() {
    val lengths = List(27) { 100 }
    val stream = buildStream(lengths, corruptChannelStripe = 4)
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("invalid channel/compression format"))
  }

  @Test
  fun testGroupB_CorruptedWidth_Rejects() {
    val lengths = List(27) { 100 }
    val stream = buildStream(lengths, corruptWidthStripe = 2)
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("invalid width"))
  }

  @Test
  fun testGroupB_CorruptedStripeHeight_Rejects() {
    val lengths = List(27) { 100 }
    val stream = buildStream(lengths, corruptHeightStripe = 0)
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("invalid stripe height"))
  }

  @Test
  fun testGroupB_CorruptedStripeIndex_Rejects() {
    val lengths = List(27) { 100 }
    val stream = buildStream(lengths, corruptIndexStripe = 7)
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("Stripe index mismatch"))
  }

  @Test
  fun testGroupB_IncorrectDuplicatePayloadLengths_Rejects() {
    val lengths = List(27) { 100 }
    val stream = buildStream(lengths, corruptDupLenStripe = 5)
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("payload length mismatch between primary"))
  }

  @Test
  fun testGroupB_InvalidHeaderChecksum_Rejects() {
    val lengths = List(27) { 100 }
    val stream = buildStream(lengths, corruptCsumStripe = 10)
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("header checksum mismatch"))
  }

  @Test
  fun testGroupB_MissingSdnormMarker_Rejects() {
    val lengths = List(27) { 100 }
    val stream = buildStream(lengths, corruptSdnormStripe = 15)
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("missing trailing 0xFF 0x02 SDNORM marker"))
  }

  @Test
  fun testGroupB_MissingDelimiter_Rejects() {
    val lengths = List(27) { 100 }
    // Omit delimiter but keep byte budget via trailing bytes to test exact delimiter opcode mismatch
    val stream = buildStream(lengths, delimiter = byteArrayOf(), trailingBytes = byteArrayOf(0, 0))
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("Missing PL raster-termination delimiter"))
  }

  @Test
  fun testGroupB_InvalidTeardownFrame1_Rejects() {
    val lengths = List(27) { 100 }
    val badTeardown1 = byteArrayOf(0x0B, 0x04, 0x19, 0x00) // Wrong opcode 0x19 instead of 0x18
    val stream = buildStream(lengths, teardown1 = badTeardown1)
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("Teardown Frame 1 (0x18) invalid header or checksum"))
  }

  @Test
  fun testGroupB_InvalidTeardownFrame2_Rejects() {
    val lengths = List(27) { 100 }
    val badTeardown2 = byteArrayOf(0x0B, 0x04, 0x15, 0x00) // Wrong opcode 0x15 instead of 0x17
    val stream = buildStream(lengths, teardown2 = badTeardown2)
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("Teardown Frame 2 (0x17) invalid header or checksum"))
  }

  @Test
  fun testGroupB_CorruptOrTruncatedTrailer_Rejects() {
    val lengths = List(27) { 100 }
    val badTrailer = "\u001b%-12345X@PJL\r\n@PJL EOJ\r\n".toByteArray(Charsets.ISO_8859_1) // truncated
    val stream = buildStream(lengths, trailer = badTrailer, trailingBytes = ByteArray(12))
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("Trailer envelope at offset") && error.contains("does not match standard HP PJL EOJ trailer"))
  }

  @Test
  fun testGroupB_UnexpectedTrailingBytes_Rejects() {
    val lengths = List(27) { 100 }
    val stream = buildStream(lengths, trailingBytes = byteArrayOf(0x11, 0x22, 0x33))
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("unexpected trailing bytes after PJL trailer"))
  }

  // ===========================================================================
  // GROUP C — Arithmetic and Bounds Safety
  // ===========================================================================

  @Test
  fun testGroupC_MaximumUnsigned32BitPayloadLength_DoesNotOverflowOrCrash() {
    val lengths = List(27) { 100 }
    // Set stripe 0's primary & duplicate payload length to 0xFFFFFFFFL (4,294,967,295)
    val stream = buildStream(
      lengths,
      overrideRawPrimaryLenStripe = 0,
      overrideRawPrimaryLen = 0xFFFFFFFFL,
      overrideRawDupLen = 0xFFFFFFFFL
    )
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull("Validator must reject 4.29 GB payload length without crashing", error)
    assertTrue("Should report payload exceeds stripe section boundary: $error", error!!.contains("exceeds stripe section boundary") || error.contains("header checksum mismatch"))
  }

  @Test
  fun testGroupC_SignBitOverflowPayloadLength_0x7FFFFFFF_DoesNotOverflowOrCrash() {
    val lengths = List(27) { 100 }
    // Set stripe 0's primary & duplicate payload length to 0x7FFFFFFFL (2,147,483,647)
    val stream = buildStream(
      lengths,
      overrideRawPrimaryLenStripe = 0,
      overrideRawPrimaryLen = 0x7FFFFFFFL,
      overrideRawDupLen = 0x7FFFFFFFL
    )
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull("Validator must reject 2.14 GB payload length without crashing", error)
    assertTrue("Should report payload exceeds stripe section boundary: $error", error!!.contains("exceeds stripe section boundary") || error.contains("header checksum mismatch"))
  }

  @Test
  fun testGroupC_PayloadLengthExceedingAvailableData_Rejects() {
    val lengths = List(27) { 100 }
    // Case 1: In stripe 1, declare length 500,000 which exceeds the file capacity
    val stream1 = buildStream(
      lengths,
      overrideRawPrimaryLenStripe = 1,
      overrideRawPrimaryLen = 500000L,
      overrideRawDupLen = 500000L
    )
    val error1 = PantumUsbHostModule.validateSpoolFileWireStream(stream1)
    assertNotNull(error1)
    assertTrue("Should catch boundary overrun: $error1", error1!!.contains("exceeds stripe section boundary"))

    // Case 2: In stripe 1, declare length 500 (exceeding its 100-byte slice), landing in invalid payload
    val stream2 = buildStream(
      lengths,
      overrideRawPrimaryLenStripe = 1,
      overrideRawPrimaryLen = 500L,
      overrideRawDupLen = 500L
    )
    val error2 = PantumUsbHostModule.validateSpoolFileWireStream(stream2)
    assertNotNull(error2)
    assertTrue(
      "Should catch boundary overrun, missing SDNORM, or checksum: $error2",
      error2!!.contains("exceeds stripe section boundary") ||
      error2.contains("missing trailing 0xFF 0x02 SDNORM marker") ||
      error2.contains("checksum mismatch")
    )
  }

  @Test
  fun testGroupC_TruncatedHeaderBefore48Bytes_Rejects() {
    val lengths = List(27) { 100 }
    val fullStream = buildStream(lengths)
    // Truncate in the middle of stripe 0 header (offset 226 + 20)
    val truncatedStream = fullStream.copyOfRange(0, 246)
    val error = PantumUsbHostModule.validateSpoolFileWireStream(truncatedStream)
    assertNotNull(error)
    assertTrue(error!!.contains("smaller than minimum required wire stream length") || error.contains("header out of bounds"))
  }

  @Test
  fun testGroupC_ZeroLengthPayload_Rejects() {
    val lengths = List(27) { 100 }
    // Primary and dup length = 0 (must be >= 2 for SDNORM)
    val stream = buildStream(
      lengths,
      overrideRawPrimaryLenStripe = 2,
      overrideRawPrimaryLen = 0L,
      overrideRawDupLen = 0L
    )
    val error = PantumUsbHostModule.validateSpoolFileWireStream(stream)
    assertNotNull(error)
    assertTrue(error!!.contains("smaller than minimum required 2 bytes") || error.contains("header checksum mismatch"))
  }

  @Test
  fun testStep11H_ActualSpoolArtifact_PassesValidation() {
    // The captured reference job is not part of the repository: point PANTUM_STEP11H_PRN at it to run this test.
    val artifactPath = System.getenv("PANTUM_STEP11H_PRN")
    org.junit.Assume.assumeTrue("PANTUM_STEP11H_PRN not set, skipping", !artifactPath.isNullOrBlank())
    val prnFile = java.io.File(artifactPath!!)
    assertTrue("Step 11H PRN artifact must exist at $artifactPath", prnFile.exists())
    val bytes = prnFile.readBytes()
    assertEquals("Step 11H PRN artifact size mismatch", 21383, bytes.size)

    val validationError = PantumUsbHostModule.validateSpoolFileWireStream(bytes)
    assertNull("Production wire validator must accept Step 11H PRN artifact: $validationError", validationError)
  }
}
