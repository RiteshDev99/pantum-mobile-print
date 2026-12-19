package expo.modules.pantumusbhost

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.graphics.pdf.PdfDocument
import android.media.ExifInterface
import android.graphics.pdf.PdfRenderer
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

data class ClaimedInterfaceState(
  val deviceId: Int,
  val interfaceId: Int,
  val bulkInAddress: Int,
  val bulkOutAddress: Int,
  val maxPacketSize: Int,
  val connection: UsbDeviceConnection,
  val usbInterface: UsbInterface,
  val bulkInEndpoint: UsbEndpoint,
  val bulkOutEndpoint: UsbEndpoint
)

data class PrinterInterfaceCandidate(
  val usbInterface: UsbInterface,
  val bulkIn: UsbEndpoint,
  val bulkOut: UsbEndpoint
)

class PantumUsbHostModule : Module() {
  companion object {
    init {
      try {
        System.loadLibrary("pantum_jbig")
      } catch (e: UnsatisfiedLinkError) {
        android.util.Log.e("PantumUsbHost", "Failed to load pantum_jbig native library", e)
      }
    }

    /**
     * Comprehensive pre-flight validator for Pantum P2500 print spool wire stream (Step 11E/11G-D).
     * Hardened against integer overflow, bounds violations, and malformed headers using 64-bit arithmetic.
     * Declared internal on companion object to enable direct JVM unit testing.
     */
    internal fun validateSpoolFileWireStream(data: ByteArray): String? {
      val minRequiredSize = 138L + 88L + (27L * 50L) + 2L + 8L + 36L // 1,622 bytes
      val dataSizeLong = data.size.toLong()
      if (dataSizeLong < minRequiredSize) {
        return "Spool file size ${data.size} is smaller than minimum required wire stream length ($minRequiredSize bytes)"
      }

      // 1. Preamble (138 bytes, offsets 0..137)
      val preamble = String(data, 0, 136, Charsets.ISO_8859_1)
      if (!preamble.startsWith("\u001b%-12345X@PJL")) {
        return "Preamble missing UEL escape delimiter"
      }
      if (!preamble.contains("@PJL ENTER LANGUAGE=PL\r\n")) {
        return "Preamble missing @PJL ENTER LANGUAGE=PL"
      }
      if (data[136] != 0.toByte() || data[137] != 0.toByte()) {
        return "Preamble missing trailing alignment null bytes (offsets 136-137)"
      }

      fun csum(offset: Int, len: Int): Byte {
        var sum = 0
        for (i in 0 until len) {
          sum += data[offset + i].toInt() and 0xFF
        }
        return (((-sum) and 0xFF)).toByte()
      }

      // 2. Setup Frames (88 bytes, offsets 138..225)
      // Frame 1: 0x1F (7B) -> data[138..144]
      if (data[138] != 0x0B.toByte() || data[139] != 0x05.toByte() || data[140] != 0x1F.toByte() || data[142] != csum(138, 4)) {
        return "Setup Frame 1 (0x1F) invalid header or checksum"
      }
      // Frame 2: 0x11 (11B) -> data[145..155]
      if (data[145] != 0x0B.toByte() || data[146] != 0x09.toByte() || data[147] != 0x11.toByte() || data[153] != csum(145, 8)) {
        return "Setup Frame 2 (0x11) invalid header or checksum"
      }
      // Frame 3: 0x15 (9B) -> data[156..164]
      if (data[156] != 0x0B.toByte() || data[157] != 0x05.toByte() || data[158] != 0x15.toByte() || data[160] != csum(156, 4)) {
        return "Setup Frame 3 (0x15) invalid header or checksum"
      }
      // Frame 4: 0x12 (20B) -> data[165..184]
      if (data[165] != 0x0B.toByte() || data[166] != 0x12.toByte() || data[167] != 0x12.toByte() || data[182] != csum(165, 17)) {
        return "Setup Frame 4 (0x12) invalid header or checksum"
      }
      // Frame 5: 0x13 (14B) -> data[185..198]
      if (data[185] != 0x0B.toByte() || data[186] != 0x0C.toByte() || data[187] != 0x13.toByte() || data[196] != csum(185, 11)) {
        return "Setup Frame 5 (0x13) invalid header or checksum"
      }
      // Frame 6: 0x19 (9B) -> data[199..207]
      if (data[199] != 0x0B.toByte() || data[200] != 0x07.toByte() || data[201] != 0x19.toByte() || data[205] != csum(199, 6)) {
        return "Setup Frame 6 (0x19) invalid header or checksum"
      }
      // Frame 7: 0x0C (18B) -> data[208..225]
      if (data[208] != 0x0B.toByte() || data[209] != 0x12.toByte() || data[210] != 0x0C.toByte() || data[225] != csum(208, 17)) {
        return "Setup Frame 7 (0x0C) invalid header or checksum"
      }

      // 3. 27 PL Stripe Frames (sequential dynamic parsing with 64-bit arithmetic)
      var curr = 226
      val tailReserve = 2 + 8 + 36 // 46 bytes: delimiter (2B) + teardown (8B) + trailer (36B)
      val tailReserveLong = tailReserve.toLong()

      for (s in 0 until 27) {
        val currLong = curr.toLong()
        if (currLong + 48L > dataSizeLong - tailReserveLong) {
          return "Stripe $s header out of bounds (offset $curr + 48 exceeds available capacity ${data.size - tailReserve})"
        }
        // Magic bytes (0x0B 0x30 0x1A)
        if (data[curr] != 0x0B.toByte() || data[curr + 1] != 0x30.toByte() || data[curr + 2] != 0x1A.toByte()) {
          return "Stripe $s missing 0x0B 0x30 0x1A magic header at offset $curr"
        }
        // Channel monochrome (0) and JBIG1 compression (1): 0x00 0x00 0x01 0x00
        if (data[curr + 3] != 0.toByte() || data[curr + 4] != 0.toByte() || data[curr + 5] != 1.toByte() || data[curr + 6] != 0.toByte()) {
          return "Stripe $s invalid channel/compression format (expected monochrome JBIG1) at offset $curr"
        }
        // Width: 4736 (0x1280 LE)
        val width = (data[curr + 7].toInt() and 0xFF) or ((data[curr + 8].toInt() and 0xFF) shl 8)
        if (width != 4736 || data[curr + 9] != 0.toByte() || data[curr + 10] != 0.toByte()) {
          return "Stripe $s invalid width $width (expected 4736 px) at offset $curr"
        }
        // Stripe height (256 for stripes 0..25, 124 for stripe 26)
        val expectedHeight = if (s < 26) 256 else 124
        val height = (data[curr + 11].toInt() and 0xFF) or ((data[curr + 12].toInt() and 0xFF) shl 8)
        val heightDup = (data[curr + 15].toInt() and 0xFF) or ((data[curr + 16].toInt() and 0xFF) shl 8)
        if (height != expectedHeight || height != heightDup) {
          return "Stripe $s invalid stripe height $height (expected $expectedHeight lines) at offset $curr"
        }
        // Stripe index at offsets 36..38 (LE 24-bit)
        val stripeIdx = (data[curr + 36].toInt() and 0xFF) or
                        ((data[curr + 37].toInt() and 0xFF) shl 8) or
                        ((data[curr + 38].toInt() and 0xFF) shl 16)
        if (stripeIdx != s) {
          return "Stripe index mismatch at offset $curr: expected $s, got $stripeIdx"
        }
        // Header checksum at offset 47
        if (data[curr + 47] != csum(curr, 47)) {
          return "Stripe $s header checksum mismatch at offset $curr"
        }

        // Primary payload length (LE uint32) at [23..26] parsed as 64-bit unsigned Long
        val pscdLen = (data[curr + 23].toLong() and 0xFFL) or
                      ((data[curr + 24].toLong() and 0xFFL) shl 8) or
                      ((data[curr + 25].toLong() and 0xFFL) shl 16) or
                      ((data[curr + 26].toLong() and 0xFFL) shl 24)

        // Duplicate payload length (LE uint32) at [27..30] parsed as 64-bit unsigned Long
        val pscdLenDup = (data[curr + 27].toLong() and 0xFFL) or
                         ((data[curr + 28].toLong() and 0xFFL) shl 8) or
                         ((data[curr + 29].toLong() and 0xFFL) shl 16) or
                         ((data[curr + 30].toLong() and 0xFFL) shl 24)

        if (pscdLen != pscdLenDup) {
          return "Stripe $s payload length mismatch between primary ($pscdLen) and duplicate ($pscdLenDup) fields"
        }

        if (pscdLen < 2L) {
          return "Stripe $s payload length $pscdLen is smaller than minimum required 2 bytes"
        }

        // Strict 64-bit bounds check preventing integer overflow
        if (currLong + 48L + pscdLen > dataSizeLong - tailReserveLong) {
          return "Stripe $s payload of $pscdLen bytes exceeds stripe section boundary (offset ${currLong + 48L + pscdLen} > ${dataSizeLong - tailReserveLong})"
        }

        val pscdLenInt = pscdLen.toInt()
        // Check SDNORM (0xFF 0x02) at the end of the payload
        if (data[curr + 48 + pscdLenInt - 2] != 0xFF.toByte() || data[curr + 48 + pscdLenInt - 1] != 0x02.toByte()) {
          return "Stripe $s missing trailing 0xFF 0x02 SDNORM marker"
        }

        curr += 48 + pscdLenInt
      }

      // 3b. PL Raster-Termination Delimiter (2 bytes: 0x00 0x00)
      if (curr.toLong() + 2L > dataSizeLong) {
        return "Stream truncated before PL raster-termination delimiter at offset $curr"
      }
      if (data[curr] != 0.toByte() || data[curr + 1] != 0.toByte()) {
        return "Missing PL raster-termination delimiter (0x00 0x00) at offset $curr"
      }
      curr += 2

      // 4. Teardown Frames (8B total)
      // Frame 1: 0x18 (4B: 0x0B, 0x04, 0x18, checksum)
      if (curr.toLong() + 4L > dataSizeLong) {
        return "Stream truncated before teardown frame 0x18 at offset $curr"
      }
      if (data[curr] != 0x0B.toByte() || data[curr + 1] != 0x04.toByte() || data[curr + 2] != 0x18.toByte() || data[curr + 3] != csum(curr, 3)) {
        return "Teardown Frame 1 (0x18) invalid header or checksum at offset $curr"
      }
      curr += 4

      // Frame 2: 0x17 (4B: 0x0B, 0x04, 0x17, checksum)
      if (curr.toLong() + 4L > dataSizeLong) {
        return "Stream truncated before teardown frame 0x17 at offset $curr"
      }
      if (data[curr] != 0x0B.toByte() || data[curr + 1] != 0x04.toByte() || data[curr + 2] != 0x17.toByte() || data[curr + 3] != csum(curr, 3)) {
        return "Teardown Frame 2 (0x17) invalid header or checksum at offset $curr"
      }
      curr += 4

      // 5. Trailer Envelope (36B: \u001b%-12345X@PJL\r\n@PJL EOJ\r\n\u001b%-12345X\r\n)
      if (curr.toLong() + 36L > dataSizeLong) {
        return "Stream truncated before PJL EOJ trailer at offset $curr"
      }
      val trailer = String(data, curr, 36, Charsets.ISO_8859_1)
      if (trailer != "\u001b%-12345X@PJL\r\n@PJL EOJ\r\n\u001b%-12345X\r\n") {
        return "Trailer envelope at offset $curr does not match standard HP PJL EOJ trailer"
      }
      curr += 36

      // 6. Strict Length Equivalence: ensure no trailing bytes or truncation
      if (curr.toLong() != dataSizeLong) {
        return "Spool file contains ${data.size - curr} unexpected trailing bytes after PJL trailer (expected exactly $curr bytes, actual ${data.size} bytes)"
      }

      return null
    }
  }

  private external fun nativeCompressRasterFile(
    inputRawPath: String,
    outputSpoolPath: String,
    applyBitReversal: Boolean
  ): Map<String, Any?>

  private external fun nativeAssemblePrintStream(
    inputJbigPath: String,
    outputStreamPath: String,
    jobTitle: String?
  ): Map<String, Any?>

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  // Track active permission receivers to avoid leaks or dangling callbacks
  private val activeReceivers = ConcurrentHashMap<String, BroadcastReceiver>()

  // Track active claimed connections by deviceId
  private val activeClaims = ConcurrentHashMap<Int, ClaimedInterfaceState>()

  // Guard against concurrent query operations
  private val isQueryInProgress = AtomicBoolean(false)

  // Guard against concurrent print job transmissions & cancellation flag (Step 11E)
  private val isTransmissionActive = AtomicBoolean(false)
  private val isTransmissionCancelled = AtomicBoolean(false)

  // Global detachment receiver to release and close connections when USB cable is unplugged
  private var isDisconnectReceiverRegistered = false
  private val disconnectReceiver = object : BroadcastReceiver() {
    override fun onReceive(recvContext: Context, intent: Intent) {
      if (intent.action == UsbManager.ACTION_USB_DEVICE_DETACHED) {
        val detachedDevice: UsbDevice? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
        }

        if (detachedDevice != null) {
          releaseAndClose(detachedDevice.deviceId)
        } else {
          cleanupStaleConnections()
        }
      }
    }
  }

  @Synchronized
  private fun ensureDisconnectReceiver() {
    if (!isDisconnectReceiverRegistered) {
      val filter = IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          context.registerReceiver(disconnectReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
          context.registerReceiver(disconnectReceiver, filter)
        }
        isDisconnectReceiverRegistered = true
      } catch (_: Exception) {}
    }
  }

  @Synchronized
  private fun unregisterDisconnectReceiver() {
    if (isDisconnectReceiverRegistered) {
      try {
        context.unregisterReceiver(disconnectReceiver)
      } catch (_: Exception) {}
      isDisconnectReceiverRegistered = false
    }
  }

  // ---------------------------------------------------------------------------
  // Share / "Open with": a PDF sent to this app from WhatsApp, Files, Gmail...
  // ---------------------------------------------------------------------------

  /** The PDF Uri carried by a share (ACTION_SEND) or "Open with" (ACTION_VIEW) intent. */
  private fun sharedPdfUri(intent: Intent?): Uri? {
    if (intent == null) return null
    return when (intent.action) {
      Intent.ACTION_SEND -> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }
      }
      Intent.ACTION_VIEW -> intent.data?.takeIf { it.scheme == "content" || it.scheme == "file" }
      else -> null
    }
  }

  /**
   * Copies the shared file into the app's cache straight away: the sending app's
   * read permission can end at any time. Only real PDFs are accepted.
   */
  private fun copySharedPdf(uri: Uri): Map<String, Any?> {
    return try {
      var name: String? = null
      try {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
          val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (c.moveToFirst() && idx >= 0 && !c.isNull(idx)) name = c.getString(idx)
        }
      } catch (_: Exception) {}
      if (name.isNullOrBlank()) name = uri.lastPathSegment?.substringAfterLast('/')
      var safeName = (name ?: "Shared document").replace(Regex("[\\/:*?\"<>|\u0000-\u001f]"), "_").trim()
      if (safeName.isEmpty()) safeName = "Shared document"
      if (!safeName.lowercase().endsWith(".pdf")) safeName += ".pdf"

      val dir = File(context.cacheDir, "shared")
      dir.deleteRecursively()
      dir.mkdirs()
      val out = File(dir, safeName)
      val input = context.contentResolver.openInputStream(uri)
        ?: return mapOf("success" to false, "error" to "Could not read the shared file.")
      input.use { inp -> FileOutputStream(out).use { inp.copyTo(it) } }

      val head = ByteArray(5)
      val read = FileInputStream(out).use { it.read(head) }
      if (read < 5 || String(head, Charsets.US_ASCII) != "%PDF-") {
        out.delete()
        return mapOf("success" to false, "error" to "Only PDF files can be printed for now.")
      }
      mapOf("success" to true, "uri" to Uri.fromFile(out).toString(), "name" to safeName, "size" to out.length())
    } catch (e: Exception) {
      mapOf("success" to false, "error" to "Could not open the shared file: ${e.message}")
    }
  }

  /**
   * Turns a photo (JPG, PNG, WebP, HEIC) into a one-page PDF so it can go through the
   * normal page pipeline. The page is the photo's own size at 300 dpi, upright per EXIF.
   */
  private fun imageToPdf(imageUri: String, displayName: String?): Map<String, Any?> {
    var bitmap: Bitmap? = null
    var doc: PdfDocument? = null
    return try {
      val uri = Uri.parse(imageUri)
      val resolver = context.contentResolver

      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
      if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
        return mapOf("success" to false, "error" to "This file is not a photo that can be printed.")
      }
      // ~2400 px on the long side is ~200 ppi on A4: more than the halftone can show,
      // and far quicker to decode and embed than a full 12 MP photo.
      var sample = 1
      while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 2400) sample *= 2
      bitmap = resolver.openInputStream(uri)?.use {
        BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
      } ?: return mapOf("success" to false, "error" to "Could not read this photo.")

      val rotation = try {
        resolver.openInputStream(uri)?.use {
          when (ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90
            ExifInterface.ORIENTATION_ROTATE_180 -> 180
            ExifInterface.ORIENTATION_ROTATE_270 -> 270
            else -> 0
          }
        } ?: 0
      } catch (_: Exception) { 0 }

      val srcW = bitmap.width
      val srcH = bitmap.height
      val outW = if (rotation == 90 || rotation == 270) srcH else srcW
      val outH = if (rotation == 90 || rotation == 270) srcW else srcH
      // Original pixels at 300 dpi -> points (1/72 inch).
      val scaleToPt = 72f / 300f * sample
      val pageW = maxOf(1, (outW * scaleToPt).toInt())
      val pageH = maxOf(1, (outH * scaleToPt).toInt())

      doc = PdfDocument()
      val page = doc.startPage(PdfDocument.PageInfo.Builder(pageW, pageH, 1).create())
      val m = Matrix()
      m.postRotate(rotation.toFloat(), srcW / 2f, srcH / 2f)
      // After rotating around the centre, move the picture back to the top-left corner.
      m.postTranslate((outW - srcW) / 2f, (outH - srcH) / 2f)
      m.postScale(pageW.toFloat() / outW, pageH.toFloat() / outH)
      page.canvas.drawColor(Color.WHITE)
      page.canvas.drawBitmap(bitmap, m, android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG))
      doc.finishPage(page)

      val base = (displayName ?: "Photo").substringBeforeLast('.').replace(Regex("[\\/:*?\"<>|]"), "_").ifBlank { "Photo" }
      val dir = File(context.cacheDir, "photo_pdf")
      dir.deleteRecursively()
      dir.mkdirs()
      val out = File(dir, "$base.pdf")
      FileOutputStream(out).use { doc.writeTo(it) }
      mapOf("success" to true, "uri" to Uri.fromFile(out).toString(), "name" to "$base.pdf", "size" to out.length())
    } catch (e: OutOfMemoryError) {
      mapOf("success" to false, "error" to "This photo is too large to print.")
    } catch (e: Exception) {
      mapOf("success" to false, "error" to "Could not prepare the photo: ${e.message}")
    } finally {
      try { doc?.close() } catch (_: Exception) {}
      bitmap?.recycle()
    }
  }

  /** Decodes a photo upright (per EXIF), at most ~maxSide px on its long edge. */
  private fun decodeUprightBitmap(imageUri: String, maxSide: Int): Bitmap? {
    val uri = Uri.parse(imageUri)
    val resolver = context.contentResolver
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
    val raw = resolver.openInputStream(uri)?.use {
      BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
    } ?: return null
    val rotation = try {
      resolver.openInputStream(uri)?.use {
        when (ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
          ExifInterface.ORIENTATION_ROTATE_90 -> 90
          ExifInterface.ORIENTATION_ROTATE_180 -> 180
          ExifInterface.ORIENTATION_ROTATE_270 -> 270
          else -> 0
        }
      } ?: 0
    } catch (_: Exception) { 0 }
    if (rotation == 0) return raw
    val m = Matrix().apply { postRotate(rotation.toFloat()) }
    val upright = Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, m, true)
    if (upright !== raw) raw.recycle()
    return upright
  }

  /**
   * Builds an A4 PDF with passport photos at their exact size (mm), in a grid with thin
   * cut lines. Print it at "actual size" so the millimetres stay true.
   */
  private fun passportSheet(imageUri: String, widthMm: Double, heightMm: Double, count: Int, displayName: String?): Map<String, Any?> {
    var bitmap: Bitmap? = null
    var doc: PdfDocument? = null
    return try {
      // A 45 mm photo needs ~530 px at 300 ppi; 1200 px is plenty and quick.
      bitmap = decodeUprightBitmap(imageUri, 1200)
        ?: return mapOf("success" to false, "error" to "Could not read this photo.")

      val ptPerMm = 72.0 / 25.4
      val marginMm = 10.0
      val gapMm = 3.0
      val cols = maxOf(1, ((210.0 - 2 * marginMm + gapMm) / (widthMm + gapMm)).toInt())
      val rows = maxOf(1, ((297.0 - 2 * marginMm + gapMm) / (heightMm + gapMm)).toInt())
      val maxCount = cols * rows
      val placed = count.coerceIn(1, maxCount)

      // Centre-crop the photo to the passport shape.
      val target = widthMm / heightMm
      val bw = bitmap.width.toDouble()
      val bh = bitmap.height.toDouble()
      val src = if (bw / bh > target) {
        val w = bh * target
        android.graphics.Rect(((bw - w) / 2).toInt(), 0, ((bw + w) / 2).toInt(), bh.toInt())
      } else {
        val h = bw / target
        android.graphics.Rect(0, ((bh - h) / 2).toInt(), bw.toInt(), ((bh + h) / 2).toInt())
      }

      doc = PdfDocument()
      val page = doc.startPage(PdfDocument.PageInfo.Builder(595, 842, 1).create())
      val canvas = page.canvas
      canvas.drawColor(Color.WHITE)
      val photoPaint = android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)
      val linePaint = android.graphics.Paint().apply {
        color = Color.BLACK
        style = android.graphics.Paint.Style.STROKE
        strokeWidth = 0.4f
        isAntiAlias = false
      }
      val usedCols = minOf(cols, placed)
      val gridW = usedCols * widthMm + (usedCols - 1) * gapMm
      val left0 = (210.0 - gridW) / 2
      for (i in 0 until placed) {
        val c = i % cols
        val rIdx = i / cols
        val x = (left0 + c * (widthMm + gapMm)) * ptPerMm
        val y = (marginMm + rIdx * (heightMm + gapMm)) * ptPerMm
        val dst = android.graphics.RectF(x.toFloat(), y.toFloat(), (x + widthMm * ptPerMm).toFloat(), (y + heightMm * ptPerMm).toFloat())
        canvas.drawBitmap(bitmap, src, dst, photoPaint)
        canvas.drawRect(dst, linePaint)
      }
      doc.finishPage(page)

      val base = (displayName ?: "Passport photos").substringBeforeLast('.')
        .replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "Passport photos" }
      val dir = File(context.cacheDir, "passport_pdf")
      dir.deleteRecursively()
      dir.mkdirs()
      val out = File(dir, "$base - passport.pdf")
      FileOutputStream(out).use { doc.writeTo(it) }
      mapOf(
        "success" to true,
        "uri" to Uri.fromFile(out).toString(),
        "name" to out.name,
        "size" to out.length(),
        "placed" to placed,
        "maxCount" to maxCount
      )
    } catch (e: OutOfMemoryError) {
      mapOf("success" to false, "error" to "This photo is too large.")
    } catch (e: Exception) {
      mapOf("success" to false, "error" to "Could not make the passport sheet: ${e.message}")
    } finally {
      try { doc?.close() } catch (_: Exception) {}
      bitmap?.recycle()
    }
  }

  private fun openPdfFileDescriptor(fileUri: String): ParcelFileDescriptor {
    val uri = Uri.parse(fileUri)
    return when (uri.scheme) {
      "content" -> {
        context.contentResolver.openFileDescriptor(uri, "r")
          ?: throw IllegalArgumentException("Failed to open ContentResolver file descriptor for URI: $fileUri")
      }
      "file" -> {
        val file = File(uri.path ?: throw IllegalArgumentException("Invalid file path in URI: $fileUri"))
        if (!file.exists() || !file.canRead()) {
          throw IllegalArgumentException("File does not exist or cannot be read: ${file.absolutePath}")
        }
        ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
      }
      else -> {
        val file = File(fileUri)
        if (!file.exists() || !file.canRead()) {
          throw IllegalArgumentException("File does not exist or cannot be read: $fileUri")
        }
        ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
      }
    }
  }

  @Synchronized
  private fun releaseAndClose(deviceId: Int): Map<String, Any?> {
    val state = activeClaims.remove(deviceId)
      ?: return mapOf(
        "success" to true,
        "released" to false,
        "deviceId" to deviceId,
        "error" to "No active claim found for device $deviceId"
      )

    var releaseSuccess = false
    var closeError: String? = null

    try {
      releaseSuccess = state.connection.releaseInterface(state.usbInterface)
    } catch (e: Exception) {
      closeError = "Error releasing interface: ${e.message}"
    }

    try {
      state.connection.close()
    } catch (e: Exception) {
      closeError = (closeError?.let { "$it; " } ?: "") + "Error closing connection: ${e.message}"
    }

    return mapOf(
      "success" to (closeError == null),
      "released" to true,
      "deviceId" to deviceId,
      "interfaceId" to state.interfaceId,
      "error" to closeError
    )
  }

  @Synchronized
  private fun releaseAndCloseAll() {
    val keys = ArrayList(activeClaims.keys)
    for (deviceId in keys) {
      releaseAndClose(deviceId)
    }
    activeClaims.clear()
  }

  private fun cleanupStaleConnections() {
    val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager ?: return
    val currentIds = usbManager.deviceList.values.map { it.deviceId }.toSet()
    for (claimedId in ArrayList(activeClaims.keys)) {
      if (!currentIds.contains(claimedId)) {
        releaseAndClose(claimedId)
      }
    }
  }

  /**
   * Dynamically locates the printer interface using actual hardware descriptors.
   * Never hardcodes interface IDs (e.g. 0) or endpoint addresses (e.g. 0x01/0x81).
   * Prioritizes standard USB Printer Class (0x07), followed by Vendor Class (0xFF),
   * requiring bidirectional Bulk IN and Bulk OUT endpoints.
   */
  private fun locatePrinterInterface(device: UsbDevice): PrinterInterfaceCandidate? {
    var vendorCandidate: PrinterInterfaceCandidate? = null
    var genericCandidate: PrinterInterfaceCandidate? = null

    for (i in 0 until device.interfaceCount) {
      val intf = device.getInterface(i)
      var bulkOut: UsbEndpoint? = null
      var bulkIn: UsbEndpoint? = null

      for (e in 0 until intf.endpointCount) {
        val ep = intf.getEndpoint(e)
        if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK) {
          if (ep.direction == UsbConstants.USB_DIR_OUT && bulkOut == null) {
            bulkOut = ep
          } else if (ep.direction == UsbConstants.USB_DIR_IN && bulkIn == null) {
            bulkIn = ep
          }
        }
      }

      if (bulkOut != null && bulkIn != null) {
        val candidate = PrinterInterfaceCandidate(intf, bulkIn, bulkOut)
        if (intf.interfaceClass == UsbConstants.USB_CLASS_PRINTER) {
          return candidate // Best match: standard Printer Class (0x07)
        } else if (intf.interfaceClass == UsbConstants.USB_CLASS_VENDOR_SPEC && vendorCandidate == null) {
          vendorCandidate = candidate
        } else if (genericCandidate == null) {
          genericCandidate = candidate
        }
      }
    }

    return vendorCandidate ?: genericCandidate
  }



  private fun safeUnregisterReceiver(action: String, receiver: BroadcastReceiver) {
    try {
      context.unregisterReceiver(receiver)
    } catch (_: Exception) {
      // Receiver may have already been unregistered or never registered
    } finally {
      activeReceivers.remove(action)
    }
  }

  /**
   * Step 10F: Safe extraction and validation of null-terminated ASCII IPv4 address.
   * Reads bytes strictly within [offset, offset + maxLen). Never inspects outside bounds.
   * Treats "0.0.0.0", empty, malformed, or unterminated values as unavailable (null).
   */
  private fun parseAndValidateIpv4(bytes: ByteArray, offset: Int, maxLen: Int): String? {
    if (bytes.size < offset + maxLen) return null
    var nullIdx = -1
    for (i in offset until (offset + maxLen)) {
      if (bytes[i] == 0.toByte()) {
        nullIdx = i
        break
      }
    }
    if (nullIdx <= offset) return null // No null terminator found, or empty string (null at offset)
    val candidate = String(bytes, offset, nullIdx - offset, Charsets.US_ASCII).trim()
    if (candidate.isEmpty() || candidate == "0.0.0.0") return null

    val parts = candidate.split(".")
    if (parts.size != 4) return null
    for (part in parts) {
      if (part.isEmpty() || part.length > 3) return null
      if (!part.all { it.isDigit() }) return null
      val num = part.toIntOrNull() ?: return null
      if (num !in 0..255) return null
      if (part.length > 1 && part.startsWith("0")) return null // No leading zeroes
    }
    return candidate
  }

  /**
   * Step 10F: Safe extraction and validation of null-terminated ASCII IPv6 address.
   * Reads bytes strictly within [offset, offset + maxLen). Never inspects outside bounds.
   * Treats "::", empty, malformed, or unterminated values as unavailable (null).
   */
  private fun parseAndValidateIpv6(bytes: ByteArray, offset: Int, maxLen: Int): String? {
    if (bytes.size < offset + maxLen) return null
    var nullIdx = -1
    for (i in offset until (offset + maxLen)) {
      if (bytes[i] == 0.toByte()) {
        nullIdx = i
        break
      }
    }
    if (nullIdx <= offset) return null // No null terminator found, or empty string
    val candidate = String(bytes, offset, nullIdx - offset, Charsets.US_ASCII).trim()
    if (candidate.isEmpty() || candidate == "::" || candidate == "0:0:0:0:0:0:0:0") return null

    if (!candidate.contains(":") || !candidate.all { it.isDigit() || it in 'a'..'f' || it in 'A'..'F' || it == ':' || it == '%' }) {
      return null
    }

    return try {
      val cleanCandidate = candidate.substringBefore('%')
      val addr = java.net.InetAddress.getByName(cleanCandidate)
      if (addr is java.net.Inet6Address && !addr.isAnyLocalAddress) {
        candidate
      } else {
        null
      }
    } catch (_: Exception) {
      null
    }
  }

  private fun extractInterfaces(device: UsbDevice): List<Map<String, Any?>> {
    val interfacesList = ArrayList<Map<String, Any?>>()

    for (i in 0 until device.interfaceCount) {
      val intf = device.getInterface(i)
      val endpointsList = ArrayList<Map<String, Any?>>()

      var hasBulkOut = false
      var hasBulkIn = false

      for (e in 0 until intf.endpointCount) {
        val ep = intf.getEndpoint(e)
        val isBulk = ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK
        val isOut = ep.direction == UsbConstants.USB_DIR_OUT
        val isIn = ep.direction == UsbConstants.USB_DIR_IN

        if (isBulk && isOut) hasBulkOut = true
        if (isBulk && isIn) hasBulkIn = true

        val epType = when (ep.type) {
          UsbConstants.USB_ENDPOINT_XFER_BULK -> "bulk"
          UsbConstants.USB_ENDPOINT_XFER_INT -> "interrupt"
          UsbConstants.USB_ENDPOINT_XFER_CONTROL -> "control"
          UsbConstants.USB_ENDPOINT_XFER_ISOC -> "isochronous"
          else -> "unknown"
        }

        val epDir = if (isOut) "out" else "in"

        endpointsList.add(
          mapOf(
            "address" to ep.address,
            "endpointNumber" to ep.endpointNumber,
            "direction" to epDir,
            "type" to epType,
            "maxPacketSize" to ep.maxPacketSize,
            "attributes" to ep.attributes,
            "interval" to ep.interval
          )
        )
      }

      val isPrinterClass = intf.interfaceClass == UsbConstants.USB_CLASS_PRINTER
      val isVendorClass = intf.interfaceClass == UsbConstants.USB_CLASS_VENDOR_SPEC

      interfacesList.add(
        mapOf(
          "id" to intf.id,
          "interfaceClass" to intf.interfaceClass,
          "interfaceSubclass" to intf.interfaceSubclass,
          "interfaceProtocol" to intf.interfaceProtocol,
          "endpointCount" to intf.endpointCount,
          "name" to intf.name,
          "isPrinterClass" to isPrinterClass,
          "hasBulkOut" to hasBulkOut,
          "hasBulkIn" to hasBulkIn,
          "isSupportedPrinterInterface" to ((isPrinterClass || isVendorClass) && hasBulkOut && hasBulkIn),
          "endpoints" to endpointsList
        )
      )
    }

    return interfacesList
  }

  override fun definition() = ModuleDefinition {
    Name("PantumUsbHost")

    Events("onSharedFile")

    // App already open: a new share arrives here.
    OnNewIntent { intent ->
      val uri = sharedPdfUri(intent) ?: return@OnNewIntent
      synchronized(SharedIntentState) {
        if (SharedIntentState.handled === intent) return@OnNewIntent
        SharedIntentState.handled = intent
      }
      Thread {
        sendEvent("onSharedFile", copySharedPdf(uri))
      }.start()
    }

    // App opened by a share: JS asks for it once on start.
    AsyncFunction("makePassportSheet") { imageUri: String, widthMm: Double, heightMm: Double, count: Int, displayName: String? ->
      passportSheet(imageUri, widthMm, heightMm, count, displayName)
    }

    AsyncFunction("convertImageToPdf") { imageUri: String, displayName: String? ->
      imageToPdf(imageUri, displayName)
    }

    AsyncFunction("getInitialSharedFile") {
      val intent = appContext.currentActivity?.intent
      val uri = sharedPdfUri(intent) ?: return@AsyncFunction null
      synchronized(SharedIntentState) {
        if (SharedIntentState.handled === intent) return@AsyncFunction null
        SharedIntentState.handled = intent
      }
      copySharedPdf(uri)
    }

    OnDestroy {
      for ((action, receiver) in activeReceivers) {
        try {
          context.unregisterReceiver(receiver)
        } catch (_: Exception) {}
      }
      activeReceivers.clear()

      // Ensure no USB connection or interface claim leaks
      releaseAndCloseAll()
      unregisterDisconnectReceiver()
    }

    Function("isAvailable") {
      true
    }

    AsyncFunction("isUsbHostSupported") {
      val packageManager = context.packageManager
      val hasUsbHostFeature = packageManager.hasSystemFeature(PackageManager.FEATURE_USB_HOST)
      val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
      hasUsbHostFeature && usbManager != null
    }

    AsyncFunction("getConnectedUsbDevices") {
      val packageManager = context.packageManager
      if (!packageManager.hasSystemFeature(PackageManager.FEATURE_USB_HOST)) {
        return@AsyncFunction emptyList<Map<String, Any?>>()
      }

      val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
        ?: return@AsyncFunction emptyList<Map<String, Any?>>()

      val deviceList: Map<String, UsbDevice>? = try {
        usbManager.deviceList
      } catch (_: Exception) {
        null
      }

      if (deviceList == null || deviceList.isEmpty()) {
        return@AsyncFunction emptyList<Map<String, Any?>>()
      }

      val result = ArrayList<Map<String, Any?>>()

      for (device in deviceList.values) {
        val manufacturer = try {
          device.manufacturerName
        } catch (_: Exception) {
          null
        }

        val product = try {
          device.productName
        } catch (_: Exception) {
          null
        }

        val deviceMap = mapOf(
          "deviceId" to device.deviceId,
          "deviceName" to device.deviceName,
          "vendorId" to device.vendorId,
          "productId" to device.productId,
          "deviceClass" to device.deviceClass,
          "deviceSubclass" to device.deviceSubclass,
          "deviceProtocol" to device.deviceProtocol,
          "manufacturerName" to manufacturer,
          "productName" to product,
          "interfaceCount" to device.interfaceCount
        )

        result.add(deviceMap)
      }

      return@AsyncFunction result
    }

    AsyncFunction("hasUsbPermission") { deviceId: Int ->
      val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
        ?: return@AsyncFunction false

      val device = usbManager.deviceList.values.find { it.deviceId == deviceId }
        ?: return@AsyncFunction false

      usbManager.hasPermission(device)
    }

    AsyncFunction("requestUsbPermission") { deviceId: Int, promise: Promise ->
      val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
      if (usbManager == null) {
        promise.resolve(
          mapOf(
            "status" to "error",
            "granted" to false,
            "error" to "USB Service unavailable on this device"
          )
        )
        return@AsyncFunction
      }

      val device = usbManager.deviceList.values.find { it.deviceId == deviceId }
      if (device == null) {
        promise.resolve(
          mapOf(
            "status" to "error",
            "granted" to false,
            "error" to "USB device with ID $deviceId not found"
          )
        )
        return@AsyncFunction
      }

      // If already granted, resolve immediately
      if (usbManager.hasPermission(device)) {
        promise.resolve(
          mapOf(
            "status" to "granted",
            "granted" to true
          )
        )
        return@AsyncFunction
      }

      val action = "${context.packageName}.PANTUM_USB_PERMISSION_${deviceId}_${System.currentTimeMillis()}"
      val permissionFilter = IntentFilter(action).apply {
        addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
      }

      val isResolved = AtomicBoolean(false)

      val permissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(recvContext: Context, intent: Intent) {
          when (intent.action) {
            action -> {
              if (isResolved.compareAndSet(false, true)) {
                safeUnregisterReceiver(action, this)

                val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                if (granted) {
                  promise.resolve(
                    mapOf(
                      "status" to "granted",
                      "granted" to true
                    )
                  )
                } else {
                  val stillConnected = usbManager.deviceList.values.any { it.deviceId == deviceId }
                  val status = if (stillConnected) "denied" else "disconnected"
                  val error = if (stillConnected) {
                    "USB permission denied or cancelled by user"
                  } else {
                    "USB device was disconnected while requesting permission"
                  }
                  promise.resolve(
                    mapOf(
                      "status" to status,
                      "granted" to false,
                      "error" to error
                    )
                  )
                }
              }
            }
            UsbManager.ACTION_USB_DEVICE_DETACHED -> {
              val detachedDevice: UsbDevice? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
              } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
              }

              if (detachedDevice == null || detachedDevice.deviceId == deviceId) {
                if (isResolved.compareAndSet(false, true)) {
                  safeUnregisterReceiver(action, this)
                  promise.resolve(
                    mapOf(
                      "status" to "disconnected",
                      "granted" to false,
                      "error" to "USB device disconnected"
                    )
                  )
                }
              }
            }
          }
        }
      }

      try {
        activeReceivers[action] = permissionReceiver

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          context.registerReceiver(permissionReceiver, permissionFilter, Context.RECEIVER_NOT_EXPORTED)
        } else {
          context.registerReceiver(permissionReceiver, permissionFilter)
        }

        val explicitIntent = Intent(action).apply {
          setPackage(context.packageName)
        }

        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        } else {
          PendingIntent.FLAG_UPDATE_CURRENT
        }

        val permissionIntent = PendingIntent.getBroadcast(
          context,
          deviceId,
          explicitIntent,
          flags
        )

        usbManager.requestPermission(device, permissionIntent)
      } catch (e: Exception) {
        safeUnregisterReceiver(action, permissionReceiver)
        if (isResolved.compareAndSet(false, true)) {
          promise.resolve(
            mapOf(
              "status" to "error",
              "granted" to false,
              "error" to (e.message ?: "Failed to initiate USB permission request")
            )
          )
        }
      }
    }

    AsyncFunction("getDeviceInterfaces") { deviceId: Int ->
      val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
        ?: return@AsyncFunction emptyList<Map<String, Any?>>()

      val device = usbManager.deviceList.values.find { it.deviceId == deviceId }
        ?: return@AsyncFunction emptyList<Map<String, Any?>>()

      extractInterfaces(device)
    }

    AsyncFunction("inspectDevice") { deviceId: Int ->
      val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
        ?: throw Exception("USB Service not available")

      val device = usbManager.deviceList.values.find { it.deviceId == deviceId }
        ?: throw Exception("Device with ID $deviceId not found")

      val hasPerm = usbManager.hasPermission(device)
      val manufacturer = try {
        device.manufacturerName
      } catch (_: Exception) {
        null
      }

      val product = try {
        device.productName
      } catch (_: Exception) {
        null
      }

      val serial = if (hasPerm) {
        try {
          device.serialNumber
        } catch (_: Exception) {
          null
        }
      } else {
        null
      }

      val interfacesList = extractInterfaces(device)

      mapOf(
        "deviceId" to device.deviceId,
        "deviceName" to device.deviceName,
        "vendorId" to device.vendorId,
        "productId" to device.productId,
        "deviceClass" to device.deviceClass,
        "deviceSubclass" to device.deviceSubclass,
        "deviceProtocol" to device.deviceProtocol,
        "manufacturerName" to manufacturer,
        "productName" to product,
        "serialNumber" to serial,
        "interfaceCount" to device.interfaceCount,
        "hasPermission" to hasPerm,
        "interfaces" to interfacesList
      )
    }

    /**
     * Step 08B: Opens USB device connection and claims the printer interface dynamically.
     * Does NOT perform any bulk transfers or control transfers.
     */
    AsyncFunction("claimPrinterInterface") { deviceId: Int ->
      ensureDisconnectReceiver()

      val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
        ?: return@AsyncFunction mapOf(
          "success" to false,
          "claimed" to false,
          "deviceId" to deviceId,
          "error" to "USB Service unavailable on this device"
        )

      val device = usbManager.deviceList.values.find { it.deviceId == deviceId }
        ?: return@AsyncFunction mapOf(
          "success" to false,
          "claimed" to false,
          "deviceId" to deviceId,
          "error" to "Device with ID $deviceId not found"
        )

      if (!usbManager.hasPermission(device)) {
        return@AsyncFunction mapOf(
          "success" to false,
          "claimed" to false,
          "deviceId" to deviceId,
          "error" to "USB permission not granted for device $deviceId"
        )
      }

      // Check for existing claim on this device
      val existing = activeClaims[deviceId]
      if (existing != null) {
        return@AsyncFunction mapOf(
          "success" to true,
          "claimed" to true,
          "deviceId" to deviceId,
          "interfaceId" to existing.interfaceId,
          "bulkInEndpoint" to existing.bulkInAddress,
          "bulkOutEndpoint" to existing.bulkOutAddress,
          "maxPacketSize" to existing.maxPacketSize,
          "alreadyClaimed" to true
        )
      }

      // Dynamically locate printer interface using hardware descriptors
      val candidate = locatePrinterInterface(device)
        ?: return@AsyncFunction mapOf(
          "success" to false,
          "claimed" to false,
          "deviceId" to deviceId,
          "error" to "No compatible printer interface with bidirectional bulk endpoints found"
        )

      // Open USB connection
      val connection = try {
        usbManager.openDevice(device)
      } catch (e: Exception) {
        null
      }

      if (connection == null) {
        return@AsyncFunction mapOf(
          "success" to false,
          "claimed" to false,
          "deviceId" to deviceId,
          "error" to "Failed to open USB device connection via UsbManager.openDevice()"
        )
      }

      // Claim interface with force = true
      val claimed = try {
        connection.claimInterface(candidate.usbInterface, true)
      } catch (e: Exception) {
        connection.close()
        return@AsyncFunction mapOf(
          "success" to false,
          "claimed" to false,
          "deviceId" to deviceId,
          "interfaceId" to candidate.usbInterface.id,
          "error" to (e.message ?: "Exception thrown while claiming interface")
        )
      }

      if (!claimed) {
        connection.close()
        return@AsyncFunction mapOf(
          "success" to false,
          "claimed" to false,
          "deviceId" to deviceId,
          "interfaceId" to candidate.usbInterface.id,
          "error" to "UsbDeviceConnection.claimInterface() returned false"
        )
      }

      val state = ClaimedInterfaceState(
        deviceId = deviceId,
        interfaceId = candidate.usbInterface.id,
        bulkInAddress = candidate.bulkIn.address,
        bulkOutAddress = candidate.bulkOut.address,
        maxPacketSize = candidate.bulkOut.maxPacketSize,
        connection = connection,
        usbInterface = candidate.usbInterface,
        bulkInEndpoint = candidate.bulkIn,
        bulkOutEndpoint = candidate.bulkOut
      )
      activeClaims[deviceId] = state

      return@AsyncFunction mapOf(
        "success" to true,
        "claimed" to true,
        "deviceId" to deviceId,
        "interfaceId" to state.interfaceId,
        "bulkInEndpoint" to state.bulkInAddress,
        "bulkOutEndpoint" to state.bulkOutAddress,
        "maxPacketSize" to state.maxPacketSize
      )
    }

    /**
     * Step 08B: Safely releases claimed interface and closes UsbDeviceConnection.
     */
    AsyncFunction("releasePrinterInterface") { deviceId: Int ->
      releaseAndClose(deviceId)
    }

    /**
     * Step 08B: Returns current claim status for the specified device ID.
     */
    AsyncFunction("getClaimStatus") { deviceId: Int ->
      val state = activeClaims[deviceId]
      if (state == null) {
        mapOf(
          "isClaimed" to false,
          "deviceId" to deviceId
        )
      } else {
        mapOf(
          "isClaimed" to true,
          "deviceId" to state.deviceId,
          "interfaceId" to state.interfaceId,
          "bulkInEndpoint" to state.bulkInAddress,
          "bulkOutEndpoint" to state.bulkOutAddress,
          "maxPacketSize" to state.maxPacketSize
        )
      }
    }

    /**
     * Step 08C: USB Transport Layer - Controlled Bulk OUT transmission.
     * Uses only the dynamically discovered Bulk OUT endpoint. Never hardcodes addresses.
     * Handles chunking, partial writes, configurable timeouts, and disconnection.
     */
    AsyncFunction("bulkTransferOut") { deviceId: Int, dataBase64: String, timeoutMs: Int ->
      val state = activeClaims[deviceId]
        ?: return@AsyncFunction mapOf(
          "success" to false,
          "bytesTransferred" to 0,
          "endpointAddress" to 0,
          "direction" to "out",
          "timeoutMs" to timeoutMs,
          "error" to "Device $deviceId is not claimed. Claim interface first."
        )

      val data = try {
        if (dataBase64.isEmpty()) {
          ByteArray(0)
        } else {
          android.util.Base64.decode(dataBase64, android.util.Base64.DEFAULT)
        }
      } catch (e: Exception) {
        return@AsyncFunction mapOf(
          "success" to false,
          "bytesTransferred" to 0,
          "endpointAddress" to state.bulkOutAddress,
          "direction" to "out",
          "timeoutMs" to timeoutMs,
          "error" to "Invalid base64 payload: ${e.message}"
        )
      }

      val endpoint = state.bulkOutEndpoint
      val connection = state.connection
      val effectiveTimeout = if (timeoutMs > 0) timeoutMs else 3000

      // Handle 0-length transfer safely
      if (data.isEmpty()) {
        val startTime = System.currentTimeMillis()
        val result = try {
          connection.bulkTransfer(endpoint, ByteArray(0), 0, effectiveTimeout)
        } catch (e: Exception) {
          -1
        }
        val elapsed = (System.currentTimeMillis() - startTime).toInt()
        return@AsyncFunction mapOf(
          "success" to (result >= 0),
          "bytesTransferred" to 0,
          "endpointAddress" to endpoint.address,
          "direction" to "out",
          "timeoutMs" to effectiveTimeout,
          "elapsedMs" to elapsed,
          "timedOut" to (result < 0),
          "error" to if (result < 0) "Zero-byte probe transfer failed (code: $result)" else null
        )
      }

      val chunkSize = maxOf(state.maxPacketSize, 4096)
      var totalBytesSent = 0
      val startTime = System.currentTimeMillis()

      while (totalBytesSent < data.size) {
        val remaining = data.size - totalBytesSent
        val currentChunkSize = minOf(remaining, chunkSize)

        val elapsed = (System.currentTimeMillis() - startTime).toInt()
        val chunkTimeout = maxOf(100, effectiveTimeout - elapsed)
        if (elapsed >= effectiveTimeout) {
          return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to totalBytesSent,
            "endpointAddress" to endpoint.address,
            "direction" to "out",
            "timeoutMs" to effectiveTimeout,
            "elapsedMs" to elapsed,
            "timedOut" to true,
            "error" to "Bulk OUT transfer timed out after sending $totalBytesSent of ${data.size} bytes"
          )
        }

        val sent = try {
          connection.bulkTransfer(
            endpoint,
            data,
            totalBytesSent,
            currentChunkSize,
            chunkTimeout
          )
        } catch (e: Exception) {
          return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to totalBytesSent,
            "endpointAddress" to endpoint.address,
            "direction" to "out",
            "timeoutMs" to effectiveTimeout,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "error" to "Bulk OUT exception: ${e.message}"
          )
        }

        if (sent < 0) {
          return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to totalBytesSent,
            "endpointAddress" to endpoint.address,
            "direction" to "out",
            "timeoutMs" to effectiveTimeout,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "timedOut" to true,
            "error" to "Bulk OUT transfer failed at offset $totalBytesSent (code: $sent)"
          )
        }

        totalBytesSent += sent
        if (sent == 0) {
          Thread.sleep(5)
        }
      }

      val totalElapsed = (System.currentTimeMillis() - startTime).toInt()
      mapOf(
        "success" to true,
        "bytesTransferred" to totalBytesSent,
        "endpointAddress" to endpoint.address,
        "direction" to "out",
        "timeoutMs" to effectiveTimeout,
        "elapsedMs" to totalElapsed
      )
    }

    /**
     * Step 08C: USB Transport Layer - Controlled Bulk IN reception.
     * Uses only the dynamically discovered Bulk IN endpoint. Never hardcodes addresses.
     * Respects configurable timeouts; returns binary payload, hex preview, and timing.
     */
    AsyncFunction("bulkTransferIn") { deviceId: Int, maxBytes: Int, timeoutMs: Int ->
      val state = activeClaims[deviceId]
        ?: return@AsyncFunction mapOf(
          "success" to false,
          "bytesTransferred" to 0,
          "endpointAddress" to 0,
          "direction" to "in",
          "timeoutMs" to timeoutMs,
          "error" to "Device $deviceId is not claimed. Claim interface first."
        )

      val endpoint = state.bulkInEndpoint
      val connection = state.connection
      val effectiveTimeout = if (timeoutMs > 0) timeoutMs else 1000
      val bufferSize = if (maxBytes > 0) minOf(maxBytes, 65536) else state.maxPacketSize
      val buffer = ByteArray(bufferSize)

      val startTime = System.currentTimeMillis()
      val bytesRead = try {
        connection.bulkTransfer(endpoint, buffer, bufferSize, effectiveTimeout)
      } catch (e: Exception) {
        return@AsyncFunction mapOf(
          "success" to false,
          "bytesTransferred" to 0,
          "endpointAddress" to endpoint.address,
          "direction" to "in",
          "timeoutMs" to effectiveTimeout,
          "error" to "Bulk IN exception: ${e.message}"
        )
      }
      val elapsed = (System.currentTimeMillis() - startTime).toInt()

      if (bytesRead < 0) {
        return@AsyncFunction mapOf(
          "success" to false,
          "bytesTransferred" to 0,
          "endpointAddress" to endpoint.address,
          "direction" to "in",
          "timeoutMs" to effectiveTimeout,
          "elapsedMs" to elapsed,
          "timedOut" to true,
          "error" to "Bulk IN transfer timed out or no data ready (code: $bytesRead)"
        )
      }

      val receivedBytes = buffer.copyOf(bytesRead)
      val base64Data = android.util.Base64.encodeToString(receivedBytes, android.util.Base64.NO_WRAP)
      val hexData = receivedBytes.joinToString(" ") { String.format("%02X", it) }
      val asciiPreview = receivedBytes.map { if (it in 32..126) it.toInt().toChar() else '.' }.joinToString("")

      mapOf(
        "success" to true,
        "bytesTransferred" to bytesRead,
        "endpointAddress" to endpoint.address,
        "direction" to "in",
        "timeoutMs" to effectiveTimeout,
        "elapsedMs" to elapsed,
        "dataBase64" to base64Data,
        "dataHex" to hexData,
        "textPreview" to asciiPreview
      )
    }

    /**
     * Step 09B: Controlled, one-time Pantum ACL SoC inquiry on the claimed printer.
     * Transmits the exact 59-byte probe sequence identified from official desktop drivers:
     *   1. \x1b%-12345X@PJL ENTER LANGUAGE=ACL\r\n (34 bytes)
     *   2. 00 AC FF EE + 12 zero bytes (16 bytes)
     *   3. \x1b%-12345X (9 bytes)
     * Reads and parses the 16-byte header from Bulk IN, with bounded retries on 0x80FF (BUSY).
     * If cmdData == 1, reads 32-byte payload to determine PLATFORM_Z vs PLATFORM_M.
     * Prevents concurrent inquiries and guarantees safe cleanup.
     */
    AsyncFunction("queryPrinterPlatform") { deviceId: Int, timeoutMs: Int ->
      if (!isQueryInProgress.compareAndSet(false, true)) {
        return@AsyncFunction mapOf(
          "success" to false,
          "platform" to "UNKNOWN",
          "rawSentHex" to "",
          "attempts" to 0,
          "elapsedMs" to 0,
          "error" to "Another printer query is currently in progress"
        )
      }

      val startTime = System.currentTimeMillis()
      val effectiveTimeout = if (timeoutMs > 0) timeoutMs else 5000

      // Exact 59-byte sequence
      val part1Pjl = "\u001b%-12345X@PJL ENTER LANGUAGE=ACL\r\n".toByteArray(Charsets.US_ASCII)
      val part2Acl = byteArrayOf(
        0x00, 0xAC.toByte(), 0xFF.toByte(), 0xEE.toByte(),
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
      )
      val part3Uel = "\u001b%-12345X".toByteArray(Charsets.US_ASCII)

      val allSentBytes = part1Pjl + part2Acl + part3Uel
      val rawSentHex = allSentBytes.joinToString(" ") { String.format("%02X", it) }

      try {
        val state = activeClaims[deviceId]
          ?: return@AsyncFunction mapOf(
            "success" to false,
            "platform" to "UNKNOWN",
            "rawSentHex" to rawSentHex,
            "attempts" to 0,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "error" to "Device $deviceId is not claimed. Claim interface first."
          )

        val connection = state.connection
        val bulkOutEp = state.bulkOutEndpoint
        val bulkInEp = state.bulkInEndpoint

        // Write Part 1 (34 bytes PJL header)
        val sent1 = connection.bulkTransfer(bulkOutEp, part1Pjl, part1Pjl.size, 1000)
        if (sent1 < 0) {
          return@AsyncFunction mapOf(
            "success" to false,
            "platform" to "UNKNOWN",
            "rawSentHex" to rawSentHex,
            "attempts" to 0,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "error" to "Failed to send PJL header (code: $sent1)"
          )
        }

        // Write Part 2 (16 bytes ACL SoC probe)
        val sent2 = connection.bulkTransfer(bulkOutEp, part2Acl, part2Acl.size, 1000)
        if (sent2 < 0) {
          return@AsyncFunction mapOf(
            "success" to false,
            "platform" to "UNKNOWN",
            "rawSentHex" to rawSentHex,
            "attempts" to 0,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "error" to "Failed to send ACL probe frame (code: $sent2)"
          )
        }

        // Write Part 3 (9 bytes trailing UEL)
        val sent3 = connection.bulkTransfer(bulkOutEp, part3Uel, part3Uel.size, 1000)
        if (sent3 < 0) {
          return@AsyncFunction mapOf(
            "success" to false,
            "platform" to "UNKNOWN",
            "rawSentHex" to rawSentHex,
            "attempts" to 0,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "error" to "Failed to send trailing UEL (code: $sent3)"
          )
        }

        // Inter-packet delay matching driver (200 us in driver, 10 ms here for safety)
        Thread.sleep(10)

        // Read 16-byte response header with bounded retry loop on 0x80FF (BUSY)
        val headerBuffer = ByteArray(16)
        var attempts = 0
        val maxAttempts = 5
        var headerReceived = false
        var lastReadCode = -1

        while (attempts < maxAttempts) {
          attempts++
          val elapsed = (System.currentTimeMillis() - startTime).toInt()
          val remainingTime = maxOf(200, effectiveTimeout - elapsed)
          if (elapsed >= effectiveTimeout) {
            break
          }

          val readTimeout = minOf(1500, remainingTime)
          val bytesRead = connection.bulkTransfer(bulkInEp, headerBuffer, 16, readTimeout)
          lastReadCode = bytesRead

          if (bytesRead >= 16) {
            val statusWord = ((headerBuffer[3].toInt() and 0xFF) shl 8) or (headerBuffer[2].toInt() and 0xFF)
            if (statusWord == 0x80FF) {
              // STATUS_BUSY: printer is still initializing / busy
              Thread.sleep(50)
              continue
            }
            headerReceived = true
            break
          } else if (bytesRead > 0) {
            // Partial header read (less than 16 bytes)
            headerReceived = true
            break
          } else {
            // Read timed out or no data ready yet
            Thread.sleep(50)
          }
        }

        val elapsedTotal = (System.currentTimeMillis() - startTime).toInt()

        if (!headerReceived || lastReadCode <= 0) {
          return@AsyncFunction mapOf(
            "success" to false,
            "platform" to "UNKNOWN",
            "rawSentHex" to rawSentHex,
            "attempts" to attempts,
            "elapsedMs" to elapsedTotal,
            "error" to "No response received from printer on Bulk IN (code: $lastReadCode after $attempts attempts)"
          )
        }

        val rawHeaderHex = headerBuffer.copyOf(minOf(headerBuffer.size, maxOf(lastReadCode, 0)))
          .joinToString(" ") { String.format("%02X", it) }

        if (lastReadCode < 16) {
          return@AsyncFunction mapOf(
            "success" to false,
            "platform" to "UNKNOWN",
            "rawSentHex" to rawSentHex,
            "rawHeaderHex" to rawHeaderHex,
            "attempts" to attempts,
            "elapsedMs" to elapsedTotal,
            "error" to "Truncated header response: expected 16 bytes, received $lastReadCode bytes"
          )
        }

        // Parse 16-byte header
        // Header bytes 0..1: Magic (expected 00 AC)
        // Header bytes 2..3: Status code (0xEEFF = OK, 0x80FF = BUSY)
        // Header bytes 4..5: cmdData (0x0100 in LE / 0x0001 in BE = has 32-byte payload)
        val statusWord = ((headerBuffer[3].toInt() and 0xFF) shl 8) or (headerBuffer[2].toInt() and 0xFF)
        val cmdDataWord = ((headerBuffer[5].toInt() and 0xFF) shl 8) or (headerBuffer[4].toInt() and 0xFF)
        val statusCodeHex = String.format("0x%04X", statusWord)

        val statusDescription = when (statusWord) {
          0xEEFF -> "STATUS_OK"
          0x80FF -> "STATUS_BUSY"
          else -> "STATUS_UNKNOWN_$statusCodeHex"
        }

        var rawPayloadHex: String? = null
        var detectedPlatform = "UNKNOWN"

        if (statusWord == 0xEEFF) {
          // If cmdData == 0x0100 (LE) or 0x0001 (BE): read 32-byte payload
          if (cmdDataWord == 0x0100 || (headerBuffer[4].toInt() == 0 && headerBuffer[5].toInt() == 1)) {
            val payloadBuffer = ByteArray(32)
            val elapsedSoFar = (System.currentTimeMillis() - startTime).toInt()
            val payloadTimeout = maxOf(500, effectiveTimeout - elapsedSoFar)

            val payloadRead = connection.bulkTransfer(bulkInEp, payloadBuffer, 32, payloadTimeout)
            if (payloadRead > 0) {
              val actualPayload = payloadBuffer.copyOf(payloadRead)
              rawPayloadHex = actualPayload.joinToString(" ") { String.format("%02X", it) }

              // First word == 1 confirms PLATFORM_Z, otherwise PLATFORM_M
              val firstWord = if (payloadRead >= 2) {
                ((actualPayload[1].toInt() and 0xFF) shl 8) or (actualPayload[0].toInt() and 0xFF)
              } else {
                -1
              }

              detectedPlatform = if (firstWord == 1) {
                "PLATFORM_Z"
              } else {
                "PLATFORM_M"
              }
            } else {
              detectedPlatform = "PLATFORM_M"
            }
          } else {
            detectedPlatform = "PLATFORM_M"
          }
        }

        return@AsyncFunction mapOf(
          "success" to (statusWord == 0xEEFF),
          "platform" to detectedPlatform,
          "statusCode" to statusWord,
          "statusCodeHex" to statusCodeHex,
          "statusDescription" to statusDescription,
          "cmdData" to cmdDataWord,
          "rawSentHex" to rawSentHex,
          "rawHeaderHex" to rawHeaderHex,
          "rawPayloadHex" to rawPayloadHex,
          "attempts" to attempts,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt()
        )
      } catch (e: Exception) {
        return@AsyncFunction mapOf(
          "success" to false,
          "platform" to "UNKNOWN",
          "rawSentHex" to rawSentHex,
          "attempts" to 0,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "error" to "Exception during platform query: ${e.message}"
        )
      } finally {
        isQueryInProgress.set(false)
      }
    }

    /**
     * Step 09E: Manually triggered, read-only PJL printer status inquiry over USB OTG.
     * Transmits the verified 42-byte PJL status inquiry sequence:
     *   1. \x1b%-12345X (9 bytes UEL)
     *   2. @PJL\r\n (6 bytes PJL prefix)
     *   3. @PJL INFO STATUS\r\n (18 bytes status command)
     *   4. \x1b%-12345X (9 bytes UEL trailer)
     * Reads Bulk IN responses boundedly until Form Feed terminator (0x0C), timeout,
     * or maximum response size.
     * Preserves raw HEX and ASCII response, and parses CODE, DISPLAY, and ONLINE fields.
     */
    AsyncFunction("queryPrinterStatus") { deviceId: Int, timeoutMs: Int ->
      if (!isQueryInProgress.compareAndSet(false, true)) {
        return@AsyncFunction mapOf(
          "success" to false,
          "rawResponseHex" to "",
          "rawResponseText" to "",
          "bytesSent" to 0,
          "bytesReceived" to 0,
          "responseTerminated" to false,
          "parsedStatus" to null,
          "elapsedMs" to 0,
          "timedOut" to false,
          "error" to "Another printer query is currently in progress"
        )
      }

      val startTime = System.currentTimeMillis()
      val effectiveTimeout = if (timeoutMs > 0) timeoutMs else 3000

      // Verified exact 42-byte sequence
      val part1Uel = "\u001b%-12345X".toByteArray(Charsets.US_ASCII)
      val part2PjlPrefix = "@PJL\r\n".toByteArray(Charsets.US_ASCII)
      val part3StatusCommand = "@PJL INFO STATUS\r\n".toByteArray(Charsets.US_ASCII)
      val part4UelTrailer = "\u001b%-12345X".toByteArray(Charsets.US_ASCII)

      val requestBytes = part1Uel + part2PjlPrefix + part3StatusCommand + part4UelTrailer

      try {
        val state = activeClaims[deviceId]
          ?: return@AsyncFunction mapOf(
            "success" to false,
            "rawResponseHex" to "",
            "rawResponseText" to "",
            "bytesSent" to 0,
            "bytesReceived" to 0,
            "responseTerminated" to false,
            "parsedStatus" to null,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "timedOut" to false,
            "error" to "Device $deviceId is not claimed. Claim interface first."
          )

        val connection = state.connection
        val bulkOutEp = state.bulkOutEndpoint
        val bulkInEp = state.bulkInEndpoint

        // Transmit request handling partial writes
        var bytesSent = 0
        val writeTimeout = 1000
        while (bytesSent < requestBytes.size) {
          val toWrite = requestBytes.size - bytesSent
          val written = connection.bulkTransfer(bulkOutEp, requestBytes, bytesSent, toWrite, writeTimeout)
          if (written < 0) {
            return@AsyncFunction mapOf(
              "success" to false,
              "rawResponseHex" to "",
              "rawResponseText" to "",
              "bytesSent" to bytesSent,
              "bytesReceived" to 0,
              "responseTerminated" to false,
              "parsedStatus" to null,
              "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
              "timedOut" to false,
              "error" to "Bulk OUT write failed (code: $written after $bytesSent bytes sent)"
            )
          }
          bytesSent += written
        }

        // Brief delay for printer command queue processing (10 ms)
        Thread.sleep(10)

        // Read response until 0x0C (Form Feed terminator), timeout, or max size
        val readBuffer = ByteArray(512)
        val accumulatedBytes = java.io.ByteArrayOutputStream()
        var responseTerminated = false
        var timedOut = false
        val maxResponseSize = 4096

        while (System.currentTimeMillis() - startTime < effectiveTimeout) {
          val elapsed = (System.currentTimeMillis() - startTime).toInt()
          val remainingTime = maxOf(100, effectiveTimeout - elapsed)
          val readTimeout = minOf(500, remainingTime)

          val bytesRead = connection.bulkTransfer(bulkInEp, readBuffer, 512, readTimeout)
          if (bytesRead > 0) {
            accumulatedBytes.write(readBuffer, 0, bytesRead)
            for (i in 0 until bytesRead) {
              if (readBuffer[i] == 0x0C.toByte()) {
                responseTerminated = true
                break
              }
            }
            if (responseTerminated || accumulatedBytes.size() >= maxResponseSize) {
              break
            }
          } else {
            if (System.currentTimeMillis() - startTime >= effectiveTimeout) {
              timedOut = true
              break
            }
            Thread.sleep(20)
          }
        }

        if (!responseTerminated && System.currentTimeMillis() - startTime >= effectiveTimeout) {
          timedOut = true
        }

        val responseBytes = accumulatedBytes.toByteArray()
        val rawResponseHex = responseBytes.joinToString(" ") { String.format("%02X", it) }
        val rawResponseText = String(responseBytes, Charsets.US_ASCII)

        // Parse CODE, DISPLAY, and ONLINE only when actual response fields are present
        var parsedCode: Int? = null
        var parsedDisplay: String? = null
        var parsedOnline: Boolean? = null

        val codeRegex = Regex("""(?i)CODE\s*=\s*(\d+)""")
        val displayRegex = Regex("""(?i)DISPLAY\s*=\s*(?:"([^"]*)"|([^\r\n]+))""")
        val onlineRegex = Regex("""(?i)ONLINE\s*=\s*(TRUE|FALSE)""")

        codeRegex.find(rawResponseText)?.let {
          parsedCode = it.groupValues[1].toIntOrNull()
        }
        displayRegex.find(rawResponseText)?.let {
          parsedDisplay = it.groupValues[1].ifEmpty { it.groupValues[2] }
        }
        onlineRegex.find(rawResponseText)?.let {
          parsedOnline = it.groupValues[1].equals("TRUE", ignoreCase = true)
        }

        val parsedStatusMap = if (parsedCode != null || parsedDisplay != null || parsedOnline != null) {
          val m = mutableMapOf<String, Any>()
          parsedCode?.let { m["code"] = it }
          parsedDisplay?.let { m["display"] = it }
          parsedOnline?.let { m["online"] = it }
          m
        } else {
          null
        }

        val elapsedTotal = (System.currentTimeMillis() - startTime).toInt()
        val isSuccess = responseBytes.isNotEmpty() && (responseTerminated || parsedStatusMap != null)

        val errorMessage = when {
          responseBytes.isEmpty() && timedOut -> "Query timed out: 0 bytes received after ${elapsedTotal}ms"
          responseBytes.isEmpty() -> "No response received from printer on Bulk IN"
          !responseTerminated -> "Response received (${responseBytes.size} bytes) but Form Feed terminator (0x0C) was not found"
          else -> null
        }

        return@AsyncFunction mapOf(
          "success" to isSuccess,
          "rawResponseHex" to rawResponseHex,
          "rawResponseText" to rawResponseText,
          "bytesSent" to bytesSent,
          "bytesReceived" to responseBytes.size,
          "responseTerminated" to responseTerminated,
          "parsedStatus" to parsedStatusMap,
          "elapsedMs" to elapsedTotal,
          "timedOut" to timedOut,
          "error" to errorMessage
        )
      } catch (e: Exception) {
        return@AsyncFunction mapOf(
          "success" to false,
          "rawResponseHex" to "",
          "rawResponseText" to "",
          "bytesSent" to 0,
          "bytesReceived" to 0,
          "responseTerminated" to false,
          "parsedStatus" to null,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "timedOut" to false,
          "error" to "Exception during status query: ${e.message}"
        )
      } finally {
        isQueryInProgress.set(false)
      }
    }

    /**
     * Step 09F: Pantum USB Real-Time Status Control-Transfer Inquiry.
     * Issues an official vendor control transfer over the default control pipe (Endpoint 0).
     * Request setup packet:
     *   bmRequestType: 0xC1 (Device-to-Host, Vendor, Recipient: Interface)
     *   bRequest:      0x03 (Vendor Status Request)
     *   wValue:        0x0000
     *   wIndex:        0x0000 (Interface 0)
     *   wLength:       256 bytes
     *   timeout:       2000 ms
     * Uses Android UsbDeviceConnection.controlTransfer().
     * Does NOT release or modify the claimed bulk interface.
     * Parses the first 4 bytes as unsigned little-endian 32-bit integer if received.
     * Does NOT automatically fall back to 0xC0 (per Step 09F requirements).
     */
    AsyncFunction("queryPrinterRealTimeStatus") { deviceId: Int, timeoutMs: Int ->
      if (!isQueryInProgress.compareAndSet(false, true)) {
        return@AsyncFunction mapOf(
          "success" to false,
          "transferResult" to -1,
          "bytesReceived" to 0,
          "rawResponseHex" to "",
          "requestParams" to mapOf(
            "bmRequestType" to "0xC1",
            "bRequest" to "0x03",
            "wValue" to "0x0000",
            "wIndex" to "0x0000",
            "wLength" to 256,
            "timeoutMs" to (if (timeoutMs > 0) timeoutMs else 2000)
          ),
          "statusWord" to null,
          "statusWordHex" to null,
          "elapsedMs" to 0,
          "error" to "Another printer query is currently in progress"
        )
      }

      val startTime = System.currentTimeMillis()
      val effectiveTimeout = if (timeoutMs > 0) timeoutMs else 2000
      val bmRequestType = 0xC1 // Device-to-Host (0x80) | Vendor (0x40) | Interface (0x01)
      val bRequest = 0x03      // Vendor status request
      val wValue = 0x0000
      val wIndex = 0x0000
      val wLength = 256

      val requestParamsMap = mapOf(
        "bmRequestType" to "0xC1",
        "bRequest" to "0x03",
        "wValue" to "0x0000",
        "wIndex" to "0x0000",
        "wLength" to wLength,
        "timeoutMs" to effectiveTimeout
      )

      var temporaryConnection: UsbDeviceConnection? = null

      try {
        val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
          ?: return@AsyncFunction mapOf(
            "success" to false,
            "transferResult" to -1,
            "bytesReceived" to 0,
            "rawResponseHex" to "",
            "requestParams" to requestParamsMap,
            "statusWord" to null,
            "statusWordHex" to null,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "error" to "UsbManager is not available"
          )

        val device = usbManager.deviceList.values.firstOrNull { it.deviceId == deviceId }
          ?: return@AsyncFunction mapOf(
            "success" to false,
            "transferResult" to -1,
            "bytesReceived" to 0,
            "rawResponseHex" to "",
            "requestParams" to requestParamsMap,
            "statusWord" to null,
            "statusWordHex" to null,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "error" to "Device $deviceId not found"
          )

        if (!usbManager.hasPermission(device)) {
          return@AsyncFunction mapOf(
            "success" to false,
            "transferResult" to -1,
            "bytesReceived" to 0,
            "rawResponseHex" to "",
            "requestParams" to requestParamsMap,
            "statusWord" to null,
            "statusWordHex" to null,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "error" to "USB permission not granted for device $deviceId"
          )
        }

        // Use active claimed connection if available; otherwise open a temporary connection
        val state = activeClaims[deviceId]
        val connection: UsbDeviceConnection
        if (state != null) {
          connection = state.connection
        } else {
          val opened = usbManager.openDevice(device)
            ?: return@AsyncFunction mapOf(
              "success" to false,
              "transferResult" to -1,
              "bytesReceived" to 0,
              "rawResponseHex" to "",
              "requestParams" to requestParamsMap,
              "statusWord" to null,
              "statusWordHex" to null,
              "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
              "error" to "Failed to open UsbDeviceConnection for device $deviceId"
            )
          temporaryConnection = opened
          connection = opened
        }

        val buffer = ByteArray(wLength)
        val transferResult = connection.controlTransfer(
          bmRequestType,
          bRequest,
          wValue,
          wIndex,
          buffer,
          wLength,
          effectiveTimeout
        )

        val elapsedTotal = (System.currentTimeMillis() - startTime).toInt()

        if (transferResult < 0) {
          // Transfer failed (pipe stalled or timeout)
          return@AsyncFunction mapOf(
            "success" to false,
            "transferResult" to transferResult,
            "bytesReceived" to 0,
            "rawResponseHex" to "",
            "requestParams" to requestParamsMap,
            "statusWord" to null,
            "statusWordHex" to null,
            "elapsedMs" to elapsedTotal,
            "error" to "Control transfer failed or stalled (result: $transferResult). bmRequestType 0xC1 was rejected or not handled by printer firmware."
          )
        }

        val receivedBytes = if (transferResult > 0) buffer.copyOf(transferResult) else ByteArray(0)
        val rawResponseHex = receivedBytes.joinToString(" ") { String.format("%02X", it) }

        var statusWordLong: Long? = null
        var statusWordHex: String? = null

        if (transferResult >= 4) {
          val b0 = (receivedBytes[0].toLong() and 0xFF)
          val b1 = (receivedBytes[1].toLong() and 0xFF) shl 8
          val b2 = (receivedBytes[2].toLong() and 0xFF) shl 16
          val b3 = (receivedBytes[3].toLong() and 0xFF) shl 24
          val combined = b0 or b1 or b2 or b3
          statusWordLong = combined
          statusWordHex = String.format("0x%08X", combined)
        }

        val isSuccess = transferResult > 0
        val errorMessage = if (transferResult == 0) {
          "Control transfer returned 0 bytes"
        } else {
          null
        }

        return@AsyncFunction mapOf(
          "success" to isSuccess,
          "transferResult" to transferResult,
          "bytesReceived" to transferResult,
          "rawResponseHex" to rawResponseHex,
          "requestParams" to requestParamsMap,
          "statusWord" to statusWordLong,
          "statusWordHex" to statusWordHex,
          "elapsedMs" to elapsedTotal,
          "error" to errorMessage
        )
      } catch (e: Exception) {
        return@AsyncFunction mapOf(
          "success" to false,
          "transferResult" to -1,
          "bytesReceived" to 0,
          "rawResponseHex" to "",
          "requestParams" to requestParamsMap,
          "statusWord" to null,
          "statusWordHex" to null,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "error" to "Exception during control transfer: ${e.message}"
        )
      } finally {
        temporaryConnection?.close()
        isQueryInProgress.set(false)
      }
    }

    /**
     * Step 09G: Pantum USB Real-Time Status — Device Recipient Test.
     * Issues an official vendor control transfer over the default control pipe (Endpoint 0)
     * using bmRequestType = 0xC0 (Device-to-Host, Vendor, Recipient: Device).
     * Request setup packet:
     *   bmRequestType: 0xC0 (Device-to-Host, Vendor, Recipient: Device)
     *   bRequest:      0x03 (Vendor Status Request)
     *   wValue:        0x0000
     *   wIndex:        0x0000
     *   wLength:       256 bytes
     *   timeout:       2000 ms
     * Uses Android UsbDeviceConnection.controlTransfer().
     * Reuses existing active claimed connection; does NOT release the claimed interface.
     * Parses the first 4 bytes as unsigned little-endian 32-bit integer if received.
     * Does NOT automatically retry with 0xC1.
     */
    AsyncFunction("queryPrinterRealTimeStatusDeviceRecipient") { deviceId: Int, timeoutMs: Int ->
      if (!isQueryInProgress.compareAndSet(false, true)) {
        return@AsyncFunction mapOf(
          "success" to false,
          "transferResult" to -1,
          "bytesReceived" to 0,
          "rawResponseHex" to "",
          "requestParams" to mapOf(
            "bmRequestType" to "0xC0",
            "bRequest" to "0x03",
            "wValue" to "0x0000",
            "wIndex" to "0x0000",
            "wLength" to 256,
            "timeoutMs" to (if (timeoutMs > 0) timeoutMs else 2000)
          ),
          "statusWord" to null,
          "statusWordHex" to null,
          "elapsedMs" to 0,
          "error" to "Another printer query is currently in progress"
        )
      }

      val startTime = System.currentTimeMillis()
      val effectiveTimeout = if (timeoutMs > 0) timeoutMs else 2000
      val bmRequestType = 0xC0 // Device-to-Host (0x80) | Vendor (0x40) | Device (0x00)
      val bRequest = 0x03      // Vendor status request
      val wValue = 0x0000
      val wIndex = 0x0000
      val wLength = 256

      val requestParamsMap = mapOf(
        "bmRequestType" to "0xC0",
        "bRequest" to "0x03",
        "wValue" to "0x0000",
        "wIndex" to "0x0000",
        "wLength" to wLength,
        "timeoutMs" to effectiveTimeout
      )

      var temporaryConnection: UsbDeviceConnection? = null

      try {
        val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
          ?: return@AsyncFunction mapOf(
            "success" to false,
            "transferResult" to -1,
            "bytesReceived" to 0,
            "rawResponseHex" to "",
            "requestParams" to requestParamsMap,
            "statusWord" to null,
            "statusWordHex" to null,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "error" to "UsbManager is not available"
          )

        val device = usbManager.deviceList.values.firstOrNull { it.deviceId == deviceId }
          ?: return@AsyncFunction mapOf(
            "success" to false,
            "transferResult" to -1,
            "bytesReceived" to 0,
            "rawResponseHex" to "",
            "requestParams" to requestParamsMap,
            "statusWord" to null,
            "statusWordHex" to null,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "error" to "Device $deviceId not found"
          )

        if (!usbManager.hasPermission(device)) {
          return@AsyncFunction mapOf(
            "success" to false,
            "transferResult" to -1,
            "bytesReceived" to 0,
            "rawResponseHex" to "",
            "requestParams" to requestParamsMap,
            "statusWord" to null,
            "statusWordHex" to null,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "error" to "USB permission not granted for device $deviceId"
          )
        }

        // Reuse active claimed connection if available; otherwise open a temporary connection
        val state = activeClaims[deviceId]
        val connection: UsbDeviceConnection
        if (state != null) {
          connection = state.connection
        } else {
          val opened = usbManager.openDevice(device)
            ?: return@AsyncFunction mapOf(
              "success" to false,
              "transferResult" to -1,
              "bytesReceived" to 0,
              "rawResponseHex" to "",
              "requestParams" to requestParamsMap,
              "statusWord" to null,
              "statusWordHex" to null,
              "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
              "error" to "Failed to open UsbDeviceConnection for device $deviceId"
            )
          temporaryConnection = opened
          connection = opened
        }

        val buffer = ByteArray(wLength)
        val transferResult = connection.controlTransfer(
          bmRequestType,
          bRequest,
          wValue,
          wIndex,
          buffer,
          wLength,
          effectiveTimeout
        )

        val elapsedTotal = (System.currentTimeMillis() - startTime).toInt()

        if (transferResult < 0) {
          // Transfer failed (pipe stalled or timeout)
          return@AsyncFunction mapOf(
            "success" to false,
            "transferResult" to transferResult,
            "bytesReceived" to 0,
            "rawResponseHex" to "",
            "requestParams" to requestParamsMap,
            "statusWord" to null,
            "statusWordHex" to null,
            "elapsedMs" to elapsedTotal,
            "error" to "Control transfer failed or stalled (result: $transferResult). bmRequestType 0xC0 was rejected or not handled by printer firmware."
          )
        }

        val receivedBytes = if (transferResult > 0) buffer.copyOf(transferResult) else ByteArray(0)
        val rawResponseHex = receivedBytes.joinToString(" ") { String.format("%02X", it) }

        var statusWordLong: Long? = null
        var statusWordHex: String? = null

        if (transferResult >= 4) {
          val b0 = (receivedBytes[0].toLong() and 0xFF)
          val b1 = (receivedBytes[1].toLong() and 0xFF) shl 8
          val b2 = (receivedBytes[2].toLong() and 0xFF) shl 16
          val b3 = (receivedBytes[3].toLong() and 0xFF) shl 24
          val combined = b0 or b1 or b2 or b3
          statusWordLong = combined
          statusWordHex = String.format("0x%08X", combined)
        }

        val isSuccess = transferResult > 0
        val errorMessage = if (transferResult == 0) {
          "Control transfer returned 0 bytes"
        } else {
          null
        }

        return@AsyncFunction mapOf(
          "success" to isSuccess,
          "transferResult" to transferResult,
          "bytesReceived" to transferResult,
          "rawResponseHex" to rawResponseHex,
          "requestParams" to requestParamsMap,
          "statusWord" to statusWordLong,
          "statusWordHex" to statusWordHex,
          "elapsedMs" to elapsedTotal,
          "error" to errorMessage
        )
      } catch (e: Exception) {
        return@AsyncFunction mapOf(
          "success" to false,
          "transferResult" to -1,
          "bytesReceived" to 0,
          "rawResponseHex" to "",
          "requestParams" to requestParamsMap,
          "statusWord" to null,
          "statusWordHex" to null,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "error" to "Exception during control transfer: ${e.message}"
        )
      } finally {
        temporaryConnection?.close()
        isQueryInProgress.set(false)
      }
    }

    /**
     * Step 10B: Pantum P2500 USB Bulk ACL Status Inquiry.
     * Transmits the documented 59-byte PJL-ACL envelope with read-only Opcode 0x0F:
     *   1. 34-byte PJL prefix: \x1b%-12345X@PJL ENTER LANGUAGE=ACL\r\n
     *   2. 16-byte ACL command frame:
     *      - 00 AC (Magic 0xAC00)
     *      - FF 0F (Opcode 0x0FFF)
     *      - 00 02 (Parameter 0x0200 from official macOS driver)
     *      - 10 zero bytes (padding)
     *   3. 9-byte UEL trailer: \x1b%-12345X
     * Reads 16-byte response header on Bulk IN with bounded polling on 0x80FF (STATUS_BUSY)
     * using the documented 200-microsecond inter-packet delay.
     * When 0xEEFF (STATUS_OK) is returned, reads the documented 240-byte payload.
     * Extracts sanitized network/system info without exposing secrets or raw payloads.
     */
    AsyncFunction("queryPrinterAclStatus") { deviceId: Int, timeoutMs: Int ->
      if (!isQueryInProgress.compareAndSet(false, true)) {
        return@AsyncFunction mapOf(
          "success" to false,
          "statusCode" to null,
          "statusCodeHex" to null,
          "statusDescription" to null,
          "cmdData" to null,
          "bytesTransmitted" to 0,
          "bytesReceived" to 0,
          "headerBytesReceived" to 0,
          "payloadBytesReceived" to 0,
          "rawHeaderHex" to null,
          "ipv4Address" to null,
          "ipv6Address" to null,
          "ipv4Available" to false,
          "ipv6Available" to false,
          "networkConfigurationStatus" to "UNKNOWN",
          "attempts" to 0,
          "elapsedMs" to 0,
          "endpoints" to null,
          "error" to "Another printer query is currently in progress"
        )
      }

      val startTime = System.currentTimeMillis()
      val effectiveTimeout = if (timeoutMs > 0) timeoutMs else 5000

      // Exact 59-byte PJL-ACL sequence for Opcode 0x0F
      val part1Pjl = "\u001b%-12345X@PJL ENTER LANGUAGE=ACL\r\n".toByteArray(Charsets.US_ASCII)
      val part2Acl = byteArrayOf(
        0x00, 0xAC.toByte(), 0xFF.toByte(), 0x0F.toByte(),
        0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
      )
      val part3Uel = "\u001b%-12345X".toByteArray(Charsets.US_ASCII)

      val allSentBytes = part1Pjl + part2Acl + part3Uel

      try {
        val state = activeClaims[deviceId]
          ?: return@AsyncFunction mapOf(
            "success" to false,
            "statusCode" to null,
            "statusCodeHex" to null,
            "statusDescription" to null,
            "cmdData" to null,
            "bytesTransmitted" to 0,
            "bytesReceived" to 0,
            "headerBytesReceived" to 0,
            "payloadBytesReceived" to 0,
            "rawHeaderHex" to null,
            "ipv4Address" to null,
            "ipv6Address" to null,
            "ipv4Available" to false,
            "ipv6Available" to false,
            "networkConfigurationStatus" to "UNKNOWN",
            "attempts" to 0,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "endpoints" to null,
            "error" to "Device $deviceId is not claimed. Claim interface first."
          )

        val connection = state.connection
        val bulkOutEp = state.bulkOutEndpoint
        val bulkInEp = state.bulkInEndpoint
        val endpointsMap = mapOf(
          "bulkOut" to bulkOutEp.address,
          "bulkIn" to bulkInEp.address
        )

        // Write Part 1 (34 bytes PJL header)
        val sent1 = connection.bulkTransfer(bulkOutEp, part1Pjl, part1Pjl.size, 1000)
        if (sent1 < 0) {
          return@AsyncFunction mapOf(
            "success" to false,
            "statusCode" to null,
            "statusCodeHex" to null,
            "statusDescription" to null,
            "cmdData" to null,
            "bytesTransmitted" to 0,
            "bytesReceived" to 0,
            "headerBytesReceived" to 0,
            "payloadBytesReceived" to 0,
            "rawHeaderHex" to null,
            "ipv4Address" to null,
            "ipv6Address" to null,
            "ipv4Available" to false,
            "ipv6Available" to false,
            "networkConfigurationStatus" to "UNKNOWN",
            "attempts" to 0,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "endpoints" to endpointsMap,
            "error" to "Failed to send PJL header (code: $sent1)"
          )
        }

        // Write Part 2 (16 bytes ACL command frame: Opcode 0x0F)
        val sent2 = connection.bulkTransfer(bulkOutEp, part2Acl, part2Acl.size, 1000)
        if (sent2 < 0) {
          return@AsyncFunction mapOf(
            "success" to false,
            "statusCode" to null,
            "statusCodeHex" to null,
            "statusDescription" to null,
            "cmdData" to null,
            "bytesTransmitted" to sent1,
            "bytesReceived" to 0,
            "headerBytesReceived" to 0,
            "payloadBytesReceived" to 0,
            "rawHeaderHex" to null,
            "ipv4Address" to null,
            "ipv6Address" to null,
            "ipv4Available" to false,
            "ipv6Available" to false,
            "networkConfigurationStatus" to "UNKNOWN",
            "attempts" to 0,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "endpoints" to endpointsMap,
            "error" to "Failed to send ACL opcode 0x0F frame (code: $sent2)"
          )
        }

        // Write Part 3 (9 bytes trailing UEL)
        val sent3 = connection.bulkTransfer(bulkOutEp, part3Uel, part3Uel.size, 1000)
        if (sent3 < 0) {
          return@AsyncFunction mapOf(
            "success" to false,
            "statusCode" to null,
            "statusCodeHex" to null,
            "statusDescription" to null,
            "cmdData" to null,
            "bytesTransmitted" to (sent1 + sent2),
            "bytesReceived" to 0,
            "headerBytesReceived" to 0,
            "payloadBytesReceived" to 0,
            "rawHeaderHex" to null,
            "ipv4Address" to null,
            "ipv6Address" to null,
            "ipv4Available" to false,
            "ipv6Available" to false,
            "networkConfigurationStatus" to "UNKNOWN",
            "attempts" to 0,
            "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
            "endpoints" to endpointsMap,
            "error" to "Failed to send trailing UEL (code: $sent3)"
          )
        }

        val totalSent = sent1 + sent2 + sent3

        // Documented 200 us delay after writing
        java.util.concurrent.locks.LockSupport.parkNanos(200_000)

        // Read 16-byte response header with bounded retry loop on 0x80FF (BUSY)
        val headerBuffer = ByteArray(16)
        var attempts = 0
        val maxAttempts = 10
        var headerReceived = false
        var lastReadCode = -1

        while (attempts < maxAttempts) {
          attempts++
          val elapsed = (System.currentTimeMillis() - startTime).toInt()
          val remainingTime = maxOf(200, effectiveTimeout - elapsed)
          if (elapsed >= effectiveTimeout) {
            break
          }

          val readTimeout = minOf(1500, remainingTime)
          val bytesRead = connection.bulkTransfer(bulkInEp, headerBuffer, 16, readTimeout)
          lastReadCode = bytesRead

          if (bytesRead >= 16) {
            val statusWord = ((headerBuffer[3].toInt() and 0xFF) shl 8) or (headerBuffer[2].toInt() and 0xFF)
            if (statusWord == 0x80FF) {
              // STATUS_BUSY: printer is still initializing / busy
              // Documented 200-microsecond delay between retries
              java.util.concurrent.locks.LockSupport.parkNanos(200_000)
              if (attempts % 3 == 0) {
                Thread.sleep(5)
              }
              continue
            }
            headerReceived = true
            break
          } else if (bytesRead > 0) {
            headerReceived = true
            break
          } else {
            java.util.concurrent.locks.LockSupport.parkNanos(200_000)
            if (attempts % 3 == 0) {
              Thread.sleep(5)
            }
          }
        }

        val elapsedTotal = (System.currentTimeMillis() - startTime).toInt()

        if (!headerReceived || lastReadCode <= 0) {
          return@AsyncFunction mapOf(
            "success" to false,
            "statusCode" to null,
            "statusCodeHex" to null,
            "statusDescription" to "TIMEOUT_NO_RESPONSE",
            "cmdData" to null,
            "bytesTransmitted" to totalSent,
            "bytesReceived" to 0,
            "headerBytesReceived" to 0,
            "payloadBytesReceived" to 0,
            "rawHeaderHex" to null,
            "ipv4Address" to null,
            "ipv6Address" to null,
            "ipv4Available" to false,
            "ipv6Available" to false,
            "networkConfigurationStatus" to "UNKNOWN",
            "attempts" to attempts,
            "elapsedMs" to elapsedTotal,
            "endpoints" to endpointsMap,
            "error" to "No response received on Bulk IN (code: $lastReadCode after $attempts attempts, elapsed: ${elapsedTotal}ms)"
          )
        }

        val rawHeaderHex = headerBuffer.copyOf(minOf(headerBuffer.size, maxOf(lastReadCode, 0)))
          .joinToString(" ") { String.format("%02X", it) }

        if (lastReadCode < 16) {
          return@AsyncFunction mapOf(
            "success" to false,
            "statusCode" to null,
            "statusCodeHex" to null,
            "statusDescription" to "TRUNCATED_HEADER",
            "cmdData" to null,
            "bytesTransmitted" to totalSent,
            "bytesReceived" to lastReadCode,
            "headerBytesReceived" to lastReadCode,
            "payloadBytesReceived" to 0,
            "rawHeaderHex" to rawHeaderHex,
            "ipv4Address" to null,
            "ipv6Address" to null,
            "ipv4Available" to false,
            "ipv6Available" to false,
            "networkConfigurationStatus" to "UNKNOWN",
            "attempts" to attempts,
            "elapsedMs" to elapsedTotal,
            "endpoints" to endpointsMap,
            "error" to "Truncated header response: expected 16 bytes, received $lastReadCode bytes"
          )
        }

        // Validate Header Magic (expected 00 AC -> Little-endian uint16 0xAC00)
        val isMagicValid = (headerBuffer[0] == 0x00.toByte() && (headerBuffer[1].toInt() and 0xFF) == 0xAC)
        val opcodeEchoWord = ((headerBuffer[3].toInt() and 0xFF) shl 8) or (headerBuffer[2].toInt() and 0xFF)
        val opcodeEchoHex = String.format("0x%04X", opcodeEchoWord)
        val cmdDataWord = ((headerBuffer[5].toInt() and 0xFF) shl 8) or (headerBuffer[4].toInt() and 0xFF)

        // Opcode 0x0F echoes 0x0FFF (bytes: FF 0F) on success
        val isOpcodeAcknowledged = isMagicValid && (opcodeEchoWord == 0x0FFF)
        val isBusy = isMagicValid && (opcodeEchoWord == 0x80FF)

        val statusDescription = when {
          isOpcodeAcknowledged -> "OPCODE_ACKNOWLEDGED"
          isBusy -> "STATUS_BUSY"
          !isMagicValid -> "INVALID_MAGIC"
          else -> "STATUS_UNEXPECTED_$opcodeEchoHex"
        }

        var payloadBytesReceived = 0
        var payloadReadSuccess = false
        var payloadReadError: String? = null
        var parsedIpv4: String? = null
        var parsedIpv6: String? = null

        // If Opcode 0x0F acknowledged (0x0FFF), read the documented 240-byte payload from Bulk IN
        if (isOpcodeAcknowledged) {
          val payloadBuffer = ByteArray(240)
          val elapsedSoFar = (System.currentTimeMillis() - startTime).toInt()
          val payloadTimeout = maxOf(1000, effectiveTimeout - elapsedSoFar)

          try {
            val payloadRead = connection.bulkTransfer(bulkInEp, payloadBuffer, 240, payloadTimeout)
            if (payloadRead > 0) {
              payloadBytesReceived = payloadRead
              payloadReadSuccess = true

              // Step 10F: Safely extract confirmed IPv4 (offset 0x00, 48B) and IPv6 (offset 0x30, 48B)
              // Strictly do NOT inspect offsets 0x60..0xEF
              if (payloadRead >= 48) {
                parsedIpv4 = parseAndValidateIpv4(payloadBuffer, 0x00, 48)
              }
              if (payloadRead >= 96) {
                parsedIpv6 = parseAndValidateIpv6(payloadBuffer, 0x30, 48)
              }
            } else if (payloadRead == 0) {
              payloadReadError = "Bulk IN returned 0 bytes for 240-byte payload"
            } else {
              payloadReadError = "Payload transfer failed with USB error code $payloadRead"
            }
          } finally {
            // Security: Clear temporary payload buffer immediately in volatile memory
            payloadBuffer.fill(0)
          }
        }

        val ipv4Available = parsedIpv4 != null
        val ipv6Available = parsedIpv6 != null
        val networkConfigurationStatus = when {
          !payloadReadSuccess -> "UNKNOWN"
          ipv4Available || ipv6Available -> "IP_ASSIGNED"
          else -> "NO_IP_ASSIGNED"
        }

        val totalReceived = lastReadCode + payloadBytesReceived
        val overallSuccess = isOpcodeAcknowledged && payloadReadSuccess

        val finalError = when {
          !isMagicValid -> "Invalid response magic (expected 00 AC)"
          !isOpcodeAcknowledged -> "Unexpected opcode echo: $opcodeEchoHex (expected 0x0FFF)"
          !payloadReadSuccess -> (payloadReadError ?: "Failed to read 240-byte payload")
          else -> null
        }

        return@AsyncFunction mapOf(
          "success" to overallSuccess,
          "statusDescription" to statusDescription,
          "opcodeEcho" to opcodeEchoHex,
          "opcodeEchoWord" to opcodeEchoWord,
          "statusCode" to opcodeEchoWord,
          "statusCodeHex" to opcodeEchoHex,
          "cmdData" to cmdDataWord,
          "bytesTransmitted" to totalSent,
          "bytesReceived" to totalReceived,
          "headerBytesReceived" to lastReadCode,
          "payloadExpected" to 240,
          "payloadBytesReceived" to payloadBytesReceived,
          "payloadReadSuccess" to payloadReadSuccess,
          "ipv4Address" to parsedIpv4,
          "ipv6Address" to parsedIpv6,
          "ipv4Available" to ipv4Available,
          "ipv6Available" to ipv6Available,
          "networkConfigurationStatus" to networkConfigurationStatus,
          "rawHeaderHex" to rawHeaderHex,
          "attempts" to attempts,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "endpoints" to endpointsMap,
          "error" to finalError
        )
      } catch (e: Exception) {
        return@AsyncFunction mapOf(
          "success" to false,
          "statusCode" to null,
          "statusCodeHex" to null,
          "statusDescription" to "EXCEPTION",
          "cmdData" to null,
          "bytesTransmitted" to 0,
          "bytesReceived" to 0,
          "headerBytesReceived" to 0,
          "payloadBytesReceived" to 0,
          "rawHeaderHex" to null,
          "ipv4Address" to null,
          "ipv6Address" to null,
          "ipv4Available" to false,
          "ipv6Available" to false,
          "networkConfigurationStatus" to "UNKNOWN",
          "attempts" to 0,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "endpoints" to null,
          "error" to "Exception during ACL status query: ${e.message}"
        )
      } finally {
        isQueryInProgress.set(false)
      }
    }

    /**
     * Inspects a local PDF document using Android's native PdfRenderer.
     * Extracts page count, first page dimensions (points), and file size.
     */
    AsyncFunction("getPdfMetadata") { fileUri: String ->
      val startTime = System.currentTimeMillis()
      var pfd: ParcelFileDescriptor? = null
      var renderer: PdfRenderer? = null
      try {
        pfd = openPdfFileDescriptor(fileUri)
        val fileSizeBytes = pfd.statSize
        renderer = PdfRenderer(pfd)
        val pageCount = renderer.pageCount
        var pageWidthPoints = 0
        var pageHeightPoints = 0
        if (pageCount > 0) {
          val firstPage = renderer.openPage(0)
          pageWidthPoints = firstPage.width
          pageHeightPoints = firstPage.height
          firstPage.close()
        }
        val elapsed = (System.currentTimeMillis() - startTime).toInt()
        mapOf(
          "success" to true,
          "fileUri" to fileUri,
          "pageCount" to pageCount,
          "pageWidthPoints" to pageWidthPoints,
          "pageHeightPoints" to pageHeightPoints,
          "fileSizeBytes" to fileSizeBytes,
          "elapsedMs" to elapsed,
          "error" to null
        )
      } catch (e: Exception) {
        mapOf(
          "success" to false,
          "fileUri" to fileUri,
          "pageCount" to 0,
          "pageWidthPoints" to 0,
          "pageHeightPoints" to 0,
          "fileSizeBytes" to 0L,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "error" to (e.message ?: e.toString())
        )
      } finally {
        try { renderer?.close() } catch (_: Exception) {}
        try { pfd?.close() } catch (_: Exception) {}
      }
    }

    /**
     * Renders a single PDF page into a 1-bpp monochrome packed raster stream at 600 DPI.
     * Target geometry: 4,736 px width (592 bytes/line) x 6,780 lines = 4,007,760 bytes.
     * Uses bounded-strip rendering (256 scanlines per strip) to eliminate full-frame ARGB memory spikes.
     * Streams output directly to a temporary raw spool file in cacheDir.
     */
    /**
     * Renders a small JPEG preview of one PDF page into cacheDir/pantum_thumbs.
     * Returns a file:// URI the UI can show directly.
     */
    AsyncFunction("renderPdfPageThumbnail") { fileUri: String, pageIndex: Int, maxWidthPx: Int ->
      var pfd: ParcelFileDescriptor? = null
      var renderer: PdfRenderer? = null
      var page: PdfRenderer.Page? = null
      var bitmap: Bitmap? = null
      try {
        pfd = openPdfFileDescriptor(fileUri)
        renderer = PdfRenderer(pfd)
        if (pageIndex < 0 || pageIndex >= renderer.pageCount) {
          throw IllegalArgumentException("Invalid pageIndex $pageIndex")
        }
        page = renderer.openPage(pageIndex)
        val width = maxWidthPx.coerceIn(64, 1024)
        val height = maxOf(1, (width.toFloat() * page.height / page.width).toInt())
        bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.WHITE)
        page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)

        val thumbDir = File(context.cacheDir, "pantum_thumbs").apply { mkdirs() }
        val outFile = File(thumbDir, "thumb_p${pageIndex}_${System.currentTimeMillis()}.jpg")
        FileOutputStream(outFile).use { bitmap.compress(Bitmap.CompressFormat.JPEG, 80, it) }
        mapOf(
          "success" to true,
          "pageIndex" to pageIndex,
          "uri" to Uri.fromFile(outFile).toString(),
          "width" to width,
          "height" to height,
          "pageWidthPoints" to page.width,
          "pageHeightPoints" to page.height,
          "error" to null
        )
      } catch (e: Exception) {
        mapOf(
          "success" to false,
          "pageIndex" to pageIndex,
          "uri" to null,
          "width" to 0,
          "height" to 0,
          "pageWidthPoints" to 0,
          "pageHeightPoints" to 0,
          "error" to (e.message ?: e.toString())
        )
      } finally {
        try { bitmap?.recycle() } catch (_: Exception) {}
        try { page?.close() } catch (_: Exception) {}
        try { renderer?.close() } catch (_: Exception) {}
        try { pfd?.close() } catch (_: Exception) {}
      }
    }

    /** Deletes all page previews made by renderPdfPageThumbnail. */
    AsyncFunction("clearPdfThumbnails") {
      try {
        File(context.cacheDir, "pantum_thumbs").listFiles()?.forEach { it.delete() }
        true
      } catch (_: Exception) {
        false
      }
    }

    /**
     * scaleMode:
     *  - "fit" (default): keep the page's proportions, scale it to fit the printable area, centre it.
     *    Landscape pages are rotated 90° so they use the whole sheet.
     *  - "actual": print at 100% (72 pt = 600 px), centred; landscape pages are rotated too.
     *    Anything outside the printable area is cut off.
     *  - "stretch": old behaviour, stretch width and height independently to fill the area.
     */
    AsyncFunction("renderPdfPageToMonochrome") { fileUri: String, pageIndex: Int, ditherMode: String, scaleMode: String? ->
      val startTime = System.currentTimeMillis()
      var pfd: ParcelFileDescriptor? = null
      var renderer: PdfRenderer? = null
      var page: PdfRenderer.Page? = null
      var stripBitmap: Bitmap? = null
      var spoolFile: File? = null

      try {
        pfd = openPdfFileDescriptor(fileUri)
        renderer = PdfRenderer(pfd)
        val pageCount = renderer.pageCount
        if (pageIndex < 0 || pageIndex >= pageCount) {
          throw IllegalArgumentException("Invalid pageIndex $pageIndex: document has $pageCount pages (0 to ${pageCount - 1})")
        }

        page = renderer.openPage(pageIndex)
        val srcWidthPt = page.width
        val srcHeightPt = page.height

        val targetWidth = 4736
        val targetHeight = 6780
        val bytesPerRow = 592
        val expectedTotalBytes = targetHeight.toLong() * bytesPerRow.toLong() // Exactly 4,013,760 bytes (6780 x 592)

        val mode = scaleMode ?: "fit"
        // Page-to-raster transform, built once; each strip only shifts it up by yStart.
        val pageMatrix = Matrix()
        if (mode == "stretch") {
          pageMatrix.postScale(targetWidth.toFloat() / srcWidthPt, targetHeight.toFloat() / srcHeightPt)
        } else {
          val rotate = srcWidthPt > srcHeightPt
          val effW = if (rotate) srcHeightPt.toFloat() else srcWidthPt.toFloat()
          val effH = if (rotate) srcWidthPt.toFloat() else srcHeightPt.toFloat()
          val scale = if (mode == "actual") 600f / 72f else minOf(targetWidth / effW, targetHeight / effH)
          pageMatrix.postScale(scale, scale)
          if (rotate) {
            // Rotate 90° clockwise around the origin, then move the page back into positive x.
            pageMatrix.postRotate(90f)
            pageMatrix.postTranslate(srcHeightPt * scale, 0f)
          }
          pageMatrix.postTranslate((targetWidth - effW * scale) / 2f, (targetHeight - effH * scale) / 2f)
        }

        val stripHeight = 256
        val totalStripes = (targetHeight + stripHeight - 1) / stripHeight // 27 stripes

        // Ensure spool directory exists in cacheDir
        val spoolDir = File(context.cacheDir, "pantum_spool")
        if (!spoolDir.exists()) {
          spoolDir.mkdirs()
        }
        // Clean up any stale raster files
        spoolDir.listFiles()?.filter { it.name.startsWith("raster_") }?.forEach { it.delete() }

        spoolFile = File(spoolDir, "raster_p${pageIndex}_${System.currentTimeMillis()}.raw")

        // Allocate a single reusable 4.62 MB ARGB strip bitmap (4736 x 256 x 4)
        stripBitmap = Bitmap.createBitmap(targetWidth, stripHeight, Bitmap.Config.ARGB_8888)
        val rowPixels = IntArray(targetWidth)
        val rowBuffer = ByteArray(bytesPerRow)

        // "photo": clustered-dot halftone, so grey shades become dot patterns (good on a laser).
        // "threshold" (default): every pixel is plain black or white, best for text.
        val photoMode = ditherMode == "photo"
        // Lighten mid-tones a little: laser dots spread and would make photos too dark.
        val toneLut = IntArray(256) { v -> (255.0 * Math.pow(v / 255.0, 0.8)).toInt().coerceIn(0, 255) }

        BufferedOutputStream(FileOutputStream(spoolFile), 65536).use { outStream ->
          for (s in 0 until totalStripes) {
            val yStart = s * stripHeight
            val linesThisStripe = minOf(stripHeight, targetHeight - yStart)

            // Erase strip background to white before rendering
            stripBitmap.eraseColor(Color.WHITE)

            // Transform PDF page coordinates into current strip bounds
            val matrix = Matrix(pageMatrix)
            matrix.postTranslate(0f, -yStart.toFloat())

            page.render(stripBitmap, null, matrix, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)

            for (line in 0 until linesThisStripe) {
              stripBitmap.getPixels(rowPixels, 0, targetWidth, 0, line, targetWidth, 1)
              val htRow = HALFTONE_8X8[(yStart + line) and 7]

              for (byteIdx in 0 until bytesPerRow) {
                var packed = 0
                val xBase = byteIdx * 8
                for (bit in 0 until 8) {
                  val x = xBase + bit
                  val pixel = rowPixels[x]
                  val r = (pixel shr 16) and 0xFF
                  val g = (pixel shr 8) and 0xFF
                  val b = pixel and 0xFF
                  // Rec. 601 luminance calculation
                  val lum = (r * 299 + g * 587 + b * 114) / 1000
                  // Threshold mode: lum < 128 is black toner (bit 1), otherwise paper (bit 0)
                  val black = if (photoMode) toneLut[lum] < htRow[x and 7] else lum < 128
                  if (black) {
                    packed = packed or (1 shl (7 - bit))
                  }
                }
                rowBuffer[byteIdx] = packed.toByte()
              }
              outStream.write(rowBuffer, 0, bytesPerRow)
            }
          }
          outStream.flush()
        }

        val actualBytes = spoolFile.length()
        val elapsed = (System.currentTimeMillis() - startTime).toInt()

        if (actualBytes != expectedTotalBytes) {
          throw IllegalStateException("Raster size mismatch: expected $expectedTotalBytes bytes, wrote $actualBytes bytes")
        }

        mapOf(
          "success" to true,
          "fileUri" to fileUri,
          "pageIndex" to pageIndex,
          "sourceWidthPoints" to srcWidthPt,
          "sourceHeightPoints" to srcHeightPt,
          "outputWidthPixels" to targetWidth,
          "outputHeightPixels" to targetHeight,
          "bitsPerPixel" to 1,
          "bytesPerRow" to bytesPerRow,
          "totalBytes" to actualBytes,
          "outputFilePath" to spoolFile.absolutePath,
          "elapsedMs" to elapsed,
          "ditherMode" to ditherMode,
          "scaleMode" to mode,
          "error" to null
        )
      } catch (e: Exception) {
        try { spoolFile?.delete() } catch (_: Exception) {}
        mapOf(
          "success" to false,
          "fileUri" to fileUri,
          "pageIndex" to pageIndex,
          "sourceWidthPoints" to 0,
          "sourceHeightPoints" to 0,
          "outputWidthPixels" to 4736,
          "outputHeightPixels" to 6780,
          "bitsPerPixel" to 1,
          "bytesPerRow" to 592,
          "totalBytes" to 0L,
          "outputFilePath" to "",
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "ditherMode" to ditherMode,
          "error" to (e.message ?: e.toString())
        )
      } finally {
        try { stripBitmap?.recycle() } catch (_: Exception) {}
        try { page?.close() } catch (_: Exception) {}
        try { renderer?.close() } catch (_: Exception) {}
        try { pfd?.close() } catch (_: Exception) {}
      }
    }

    /**
     * Step 11C: Compresses a 1-bpp monochrome raster spool file stripe-by-stripe into JBIG1 PSCD.
     * Geometry: 4,736 px width x 6,780 lines, partitioned into 27 discrete stripes (26 x 256 + 1 x 124).
     * Compresses each stripe with libjbig (JBG_ILEAVE | JBG_SMID, JBG_TPBON).
     * Validates that every stripe ends with the 0xFF 0x02 SDNORM marker.
     * Round-trip decodes each stripe to verify 100% mathematical raster equivalence against input.
     * Writes 48-byte Pantum PL stripe header + compressed PSCD directly to output spool file.
     */
    AsyncFunction("compressRasterToJbigStripes") { inputRawPath: String, applyBitReversal: Boolean ->
      val startTime = System.currentTimeMillis()
      val inFile = File(inputRawPath)
      if (!inFile.exists() || !inFile.canRead()) {
        return@AsyncFunction mapOf(
          "success" to false,
          "inputRawPath" to inputRawPath,
          "outputSpoolPath" to "",
          "totalStripes" to 0,
          "rawTotalBytes" to 0L,
          "compressedPayloadBytes" to 0L,
          "totalSpoolBytes" to 0L,
          "allMarkersFF02" to false,
          "allStripesRasterEquivalent" to false,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "bitReversalApplied" to applyBitReversal,
          "stripes" to emptyList<Map<String, Any>>(),
          "error" to "Input raster file does not exist or cannot be read: $inputRawPath"
        )
      }

      val spoolDir = File(context.cacheDir, "pantum_spool")
      if (!spoolDir.exists()) {
        spoolDir.mkdirs()
      }
      val outFile = File(spoolDir, "spool_stripes_${System.currentTimeMillis()}.jbig")

      try {
        val result = nativeCompressRasterFile(inFile.absolutePath, outFile.absolutePath, applyBitReversal)
        result
      } catch (e: Exception) {
        try { outFile.delete() } catch (_: Exception) {}
        mapOf(
          "success" to false,
          "inputRawPath" to inputRawPath,
          "outputSpoolPath" to "",
          "totalStripes" to 0,
          "rawTotalBytes" to 0L,
          "compressedPayloadBytes" to 0L,
          "totalSpoolBytes" to 0L,
          "allMarkersFF02" to false,
          "allStripesRasterEquivalent" to false,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "bitReversalApplied" to applyBitReversal,
          "stripes" to emptyList<Map<String, Any>>(),
          "error" to (e.message ?: e.toString())
        )
      }
    }

    /**
     * Assembles the complete wire-level Pantum PL print stream (Step 11D).
     * Strictly offline: generates the full .prn file containing the PJL preamble,
     * 7 setup ACL frames, 27 stripe frames (48B header + PSCD), teardown frames, and PJL EOJ.
     * Validates frame delimiters, lengths, and two's-complement checksums.
     */
    AsyncFunction("assemblePrintStream") { inputJbigPath: String, jobTitle: String? ->
      val startTime = System.currentTimeMillis()
      val jbigFile = File(inputJbigPath)
      if (!jbigFile.exists() || !jbigFile.canRead()) {
        return@AsyncFunction mapOf(
          "success" to false,
          "inputJbigPath" to inputJbigPath,
          "outputStreamPath" to "",
          "pjlHeaderBytes" to 0L,
          "setupFramesBytes" to 0L,
          "stripesPayloadBytes" to 0L,
          "teardownFramesBytes" to 0L,
          "pjlTrailerBytes" to 0L,
          "totalStreamBytes" to 0L,
          "allChecksumsValid" to false,
          "allSdnormValid" to false,
          "framingValid" to false,
          "stripeCount" to 0,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "error" to "Input JBIG file not found: $inputJbigPath"
        )
      }

      val spoolDir = File(context.cacheDir, "pantum_spool").apply { mkdirs() }
      val outFile = File(spoolDir, "print_job_${System.currentTimeMillis()}.prn")

      try {
        val result = nativeAssemblePrintStream(jbigFile.absolutePath, outFile.absolutePath, jobTitle)
        result
      } catch (e: Exception) {
        try { outFile.delete() } catch (_: Exception) {}
        mapOf(
          "success" to false,
          "inputJbigPath" to inputJbigPath,
          "outputStreamPath" to "",
          "pjlHeaderBytes" to 0L,
          "setupFramesBytes" to 0L,
          "stripesPayloadBytes" to 0L,
          "teardownFramesBytes" to 0L,
          "pjlTrailerBytes" to 0L,
          "totalStreamBytes" to 0L,
          "allChecksumsValid" to false,
          "allSdnormValid" to false,
          "framingValid" to false,
          "stripeCount" to 0,
          "elapsedMs" to (System.currentTimeMillis() - startTime).toInt(),
          "error" to (e.message ?: e.toString())
        )
      }
    }

    /**
     * Step 11E: Controlled USB Bulk OUT Transmission & Physical Print Execution.
     * Streams the validated .prn spool file chunk-by-chunk to the Pantum P2500 Bulk OUT endpoint.
     * Enforces strict safety guarantees:
     * - Complete pre-flight verification: spool file existence, exact size (52,492 bytes), and wire stream framing/checksums.
     * - Strict USB hardware assertions: VID 0x232B, PID 0xA43A, Bulk OUT 0x01, USB_DIR_OUT, USB_ENDPOINT_XFER_BULK, maxPacketSize 512.
     * - Single-pass chunked transmission: ZERO automatic full-job or partial retries.
     * - On error or short-write, the loop terminates immediately. Confirmed bytes transferred are distinguished
     *   from indeterminate bytes accepted by the hardware during a failed bulkTransfer operation.
     * - Cancellation semantics: AtomicBoolean sets a flag checked between chunk dispatches. It does NOT interrupt
     *   an active synchronous Linux kernel bulkTransfer call in progress; cancellation latency is bounded by the
     *   active chunk transfer completion (< 2 ms under normal flow) or the 5,000 ms chunk timeout if the bus is stalled.
     * - Interface release and concurrent-job protection.
     */
    AsyncFunction("transmitPrintJob") { deviceId: Int, filePath: String, chunkSizeArg: Int?, timeoutPerChunkMsArg: Int? ->
      if (isTransmissionActive.getAndSet(true)) {
        return@AsyncFunction mapOf(
          "success" to false,
          "bytesTransferred" to 0,
          "confirmedBytesTransferred" to 0,
          "indeterminateBytesOnFailure" to 0,
          "totalBytes" to 0L,
          "chunksSent" to 0,
          "chunkSize" to 0,
          "elapsedMs" to 0,
          "throughputKBps" to 0.0,
          "endpointAddress" to 0,
          "partialTransmission" to false,
          "cancelled" to false,
          "error" to "A print transmission is already in progress"
        )
      }
      isTransmissionCancelled.set(false)

      try {
        val file = File(filePath)
        if (!file.exists() || !file.canRead()) {
          return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to 0,
            "confirmedBytesTransferred" to 0,
            "indeterminateBytesOnFailure" to 0,
            "totalBytes" to 0L,
            "chunksSent" to 0,
            "chunkSize" to 0,
            "elapsedMs" to 0,
            "throughputKBps" to 0.0,
            "endpointAddress" to 0,
            "partialTransmission" to false,
            "cancelled" to false,
            "error" to "Print spool file does not exist or cannot be read: $filePath"
          )
        }
        val totalBytes = file.length()
        val minRequiredSize = 138L + 88L + (27L * 50L) + 2L + 8L + 36L // 1,622 bytes
        if (totalBytes < minRequiredSize) {
          return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to 0,
            "confirmedBytesTransferred" to 0,
            "indeterminateBytesOnFailure" to 0,
            "totalBytes" to totalBytes,
            "chunksSent" to 0,
            "chunkSize" to 0,
            "elapsedMs" to 0,
            "throughputKBps" to 0.0,
            "endpointAddress" to 0,
            "partialTransmission" to false,
            "cancelled" to false,
            "error" to "Print spool file size $totalBytes is smaller than minimum required wire stream length ($minRequiredSize bytes)"
          )
        }

        // 1. Complete Spool Wire Stream Pre-Flight Validation
        val spoolBytes = file.readBytes()
        val wireValidationError = validateSpoolFileWireStream(spoolBytes)
        if (wireValidationError != null) {
          return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to 0,
            "confirmedBytesTransferred" to 0,
            "indeterminateBytesOnFailure" to 0,
            "totalBytes" to totalBytes,
            "chunksSent" to 0,
            "chunkSize" to 0,
            "elapsedMs" to 0,
            "throughputKBps" to 0.0,
            "endpointAddress" to 0,
            "partialTransmission" to false,
            "cancelled" to false,
            "error" to "Complete spool wire validation failed: $wireValidationError"
          )
        }

        // 2. Validate USB Manager & Device Identity (VID = 0x232B, PID = 0xA43A)
        val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
          ?: return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to 0,
            "confirmedBytesTransferred" to 0,
            "indeterminateBytesOnFailure" to 0,
            "totalBytes" to totalBytes,
            "chunksSent" to 0,
            "chunkSize" to 0,
            "elapsedMs" to 0,
            "throughputKBps" to 0.0,
            "endpointAddress" to 0,
            "partialTransmission" to false,
            "cancelled" to false,
            "error" to "UsbManager service unavailable"
          )

        val device = usbManager.deviceList.values.find { it.deviceId == deviceId }
          ?: return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to 0,
            "confirmedBytesTransferred" to 0,
            "indeterminateBytesOnFailure" to 0,
            "totalBytes" to totalBytes,
            "chunksSent" to 0,
            "chunkSize" to 0,
            "elapsedMs" to 0,
            "throughputKBps" to 0.0,
            "endpointAddress" to 0,
            "partialTransmission" to false,
            "cancelled" to false,
            "error" to "Pantum printer not detected — connect printer via USB OTG."
          )

        if (device.vendorId != 0x232B) {
          return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to 0,
            "confirmedBytesTransferred" to 0,
            "indeterminateBytesOnFailure" to 0,
            "totalBytes" to totalBytes,
            "chunksSent" to 0,
            "chunkSize" to 0,
            "elapsedMs" to 0,
            "throughputKBps" to 0.0,
            "endpointAddress" to 0,
            "partialTransmission" to false,
            "cancelled" to false,
            "error" to "Device VID 0x${device.vendorId.toString(16).uppercase()} does not match Pantum (0x232B)"
          )
        }

        if (device.productId != 0xA43A) {
          return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to 0,
            "confirmedBytesTransferred" to 0,
            "indeterminateBytesOnFailure" to 0,
            "totalBytes" to totalBytes,
            "chunksSent" to 0,
            "chunkSize" to 0,
            "elapsedMs" to 0,
            "throughputKBps" to 0.0,
            "endpointAddress" to 0,
            "partialTransmission" to false,
            "cancelled" to false,
            "error" to "Device PID 0x${device.productId.toString(16).uppercase()} does not match Pantum P2500 (0xA43A)"
          )
        }

        if (!usbManager.hasPermission(device)) {
          return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to 0,
            "confirmedBytesTransferred" to 0,
            "indeterminateBytesOnFailure" to 0,
            "totalBytes" to totalBytes,
            "chunksSent" to 0,
            "chunkSize" to 0,
            "elapsedMs" to 0,
            "throughputKBps" to 0.0,
            "endpointAddress" to 0,
            "partialTransmission" to false,
            "cancelled" to false,
            "error" to "USB permission not granted for device $deviceId"
          )
        }

        // 3. Ensure Interface is Claimed & Descriptors are Verified
        var state = activeClaims[deviceId]
        if (state == null) {
          val candidate = locatePrinterInterface(device)
            ?: return@AsyncFunction mapOf(
              "success" to false,
              "bytesTransferred" to 0,
              "confirmedBytesTransferred" to 0,
              "indeterminateBytesOnFailure" to 0,
              "totalBytes" to totalBytes,
              "chunksSent" to 0,
              "chunkSize" to 0,
              "elapsedMs" to 0,
              "throughputKBps" to 0.0,
              "endpointAddress" to 0,
              "partialTransmission" to false,
              "cancelled" to false,
              "error" to "No valid printer interface found on device $deviceId"
            )

          // Explicit candidate descriptor verification before claiming
          if (candidate.bulkOut.address != 0x01) {
            return@AsyncFunction mapOf(
              "success" to false,
              "bytesTransferred" to 0,
              "confirmedBytesTransferred" to 0,
              "indeterminateBytesOnFailure" to 0,
              "totalBytes" to totalBytes,
              "chunksSent" to 0,
              "chunkSize" to 0,
              "elapsedMs" to 0,
              "throughputKBps" to 0.0,
              "endpointAddress" to candidate.bulkOut.address,
              "partialTransmission" to false,
              "cancelled" to false,
              "error" to "Bulk OUT endpoint address 0x${candidate.bulkOut.address.toString(16)} != 0x01"
            )
          }
          if (candidate.bulkOut.direction != UsbConstants.USB_DIR_OUT) {
            return@AsyncFunction mapOf(
              "success" to false,
              "bytesTransferred" to 0,
              "confirmedBytesTransferred" to 0,
              "indeterminateBytesOnFailure" to 0,
              "totalBytes" to totalBytes,
              "chunksSent" to 0,
              "chunkSize" to 0,
              "elapsedMs" to 0,
              "throughputKBps" to 0.0,
              "endpointAddress" to candidate.bulkOut.address,
              "partialTransmission" to false,
              "cancelled" to false,
              "error" to "Bulk OUT endpoint direction is not USB_DIR_OUT"
            )
          }
          if (candidate.bulkOut.type != UsbConstants.USB_ENDPOINT_XFER_BULK) {
            return@AsyncFunction mapOf(
              "success" to false,
              "bytesTransferred" to 0,
              "confirmedBytesTransferred" to 0,
              "indeterminateBytesOnFailure" to 0,
              "totalBytes" to totalBytes,
              "chunksSent" to 0,
              "chunkSize" to 0,
              "elapsedMs" to 0,
              "throughputKBps" to 0.0,
              "endpointAddress" to candidate.bulkOut.address,
              "partialTransmission" to false,
              "cancelled" to false,
              "error" to "Bulk OUT endpoint type is not USB_ENDPOINT_XFER_BULK"
            )
          }
          if (candidate.bulkOut.maxPacketSize != 512) {
            return@AsyncFunction mapOf(
              "success" to false,
              "bytesTransferred" to 0,
              "confirmedBytesTransferred" to 0,
              "indeterminateBytesOnFailure" to 0,
              "totalBytes" to totalBytes,
              "chunksSent" to 0,
              "chunkSize" to 0,
              "elapsedMs" to 0,
              "throughputKBps" to 0.0,
              "endpointAddress" to candidate.bulkOut.address,
              "partialTransmission" to false,
              "cancelled" to false,
              "error" to "Bulk OUT maxPacketSize ${candidate.bulkOut.maxPacketSize} != 512 bytes"
            )
          }

          val connection = usbManager.openDevice(device)
            ?: return@AsyncFunction mapOf(
              "success" to false,
              "bytesTransferred" to 0,
              "confirmedBytesTransferred" to 0,
              "indeterminateBytesOnFailure" to 0,
              "totalBytes" to totalBytes,
              "chunksSent" to 0,
              "chunkSize" to 0,
              "elapsedMs" to 0,
              "throughputKBps" to 0.0,
              "endpointAddress" to 0,
              "partialTransmission" to false,
              "cancelled" to false,
              "error" to "Failed to open UsbDeviceConnection for device $deviceId"
            )

          if (!connection.claimInterface(candidate.usbInterface, true)) {
            connection.close()
            return@AsyncFunction mapOf(
              "success" to false,
              "bytesTransferred" to 0,
              "confirmedBytesTransferred" to 0,
              "indeterminateBytesOnFailure" to 0,
              "totalBytes" to totalBytes,
              "chunksSent" to 0,
              "chunkSize" to 0,
              "elapsedMs" to 0,
              "throughputKBps" to 0.0,
              "endpointAddress" to 0,
              "partialTransmission" to false,
              "cancelled" to false,
              "error" to "Failed to claim printer interface on device $deviceId"
            )
          }

          state = ClaimedInterfaceState(
            deviceId = deviceId,
            interfaceId = candidate.usbInterface.id,
            bulkInAddress = candidate.bulkIn.address,
            bulkOutAddress = candidate.bulkOut.address,
            maxPacketSize = candidate.bulkOut.maxPacketSize,
            connection = connection,
            usbInterface = candidate.usbInterface,
            bulkInEndpoint = candidate.bulkIn,
            bulkOutEndpoint = candidate.bulkOut
          )
          activeClaims[deviceId] = state
          ensureDisconnectReceiver()
        }

        val endpoint = state.bulkOutEndpoint
        val connection = state.connection

        // Explicit descriptor assertions on active claimed state endpoint immediately before transmitting
        if (endpoint.address != 0x01 ||
            endpoint.direction != UsbConstants.USB_DIR_OUT ||
            endpoint.type != UsbConstants.USB_ENDPOINT_XFER_BULK ||
            endpoint.maxPacketSize != 512) {
          return@AsyncFunction mapOf(
            "success" to false,
            "bytesTransferred" to 0,
            "confirmedBytesTransferred" to 0,
            "indeterminateBytesOnFailure" to 0,
            "totalBytes" to totalBytes,
            "chunksSent" to 0,
            "chunkSize" to 0,
            "elapsedMs" to 0,
            "throughputKBps" to 0.0,
            "endpointAddress" to endpoint.address,
            "partialTransmission" to false,
            "cancelled" to false,
            "error" to "Claimed endpoint verification failed: address=0x${endpoint.address.toString(16)} (expected 0x01), dir=${endpoint.direction}, type=${endpoint.type}, maxPacketSize=${endpoint.maxPacketSize} (expected 512)"
          )
        }

        val chunkSize = (chunkSizeArg ?: 4096).coerceIn(512, 16384)
        val timeoutPerChunk = (timeoutPerChunkMsArg ?: 5000).coerceAtLeast(1000)

        // 4. Chunked Transmission Loop (Strictly Single-Pass, NO Automatic Retries)
        var confirmedBytesTransferred = 0
        var indeterminateBytesOnFailure = 0
        var chunkIndex = 0
        val buffer = ByteArray(chunkSize)
        val startTime = System.currentTimeMillis()
        var transmissionError: String? = null
        var wasCancelled = false

        FileInputStream(file).use { fis ->
          while (confirmedBytesTransferred < totalBytes) {
            // Cancellation check occurs between chunk dispatches.
            // Note: AtomicBoolean does NOT abort an active blocking bulkTransfer call in progress.
            // Cancellation latency is bounded by the active chunk completion (< 2 ms) or timeoutPerChunk (5,000 ms).
            if (isTransmissionCancelled.get()) {
              wasCancelled = true
              transmissionError = "Transmission cancelled by user after $confirmedBytesTransferred confirmed bytes"
              break
            }

            val readBytes = fis.read(buffer, 0, chunkSize)
            if (readBytes <= 0) break

            val sentBytes = try {
              connection.bulkTransfer(endpoint, buffer, 0, readBytes, timeoutPerChunk)
            } catch (e: Exception) {
              -1
            }

            if (sentBytes < 0) {
              // Negative result from bulkTransfer indicates failure/timeout.
              // We record confirmedBytesTransferred as known; bytes accepted by hardware in this chunk are indeterminate.
              indeterminateBytesOnFailure = readBytes
              transmissionError = "USB bulkTransfer failed at chunk $chunkIndex (code $sentBytes, attempted $readBytes bytes). Confirmed completed: $confirmedBytesTransferred bytes. Exact bytes accepted by hardware during the failed chunk are indeterminate. Partial transmission: NO RETRY."
              break
            } else if (sentBytes < readBytes) {
              // Short-write: host controller acknowledged sentBytes.
              confirmedBytesTransferred += sentBytes
              transmissionError = "USB partial chunk write at chunk $chunkIndex (sent $sentBytes of $readBytes bytes). Confirmed completed: $confirmedBytesTransferred bytes. Partial transmission: NO RETRY."
              break
            }

            confirmedBytesTransferred += sentBytes
            chunkIndex++
          }
        }

        val elapsedMs = (System.currentTimeMillis() - startTime).toInt()
        val isSuccess = (confirmedBytesTransferred.toLong() == totalBytes && transmissionError == null && !wasCancelled)
        val throughputKBps = if (elapsedMs > 0) (confirmedBytesTransferred / 1024.0) / (elapsedMs / 1000.0) else 0.0

        mapOf(
          "success" to isSuccess,
          "bytesTransferred" to confirmedBytesTransferred,
          "confirmedBytesTransferred" to confirmedBytesTransferred,
          "indeterminateBytesOnFailure" to indeterminateBytesOnFailure,
          "totalBytes" to totalBytes,
          "chunksSent" to chunkIndex,
          "chunkSize" to chunkSize,
          "elapsedMs" to elapsedMs,
          "throughputKBps" to throughputKBps,
          "endpointAddress" to endpoint.address,
          "partialTransmission" to (confirmedBytesTransferred > 0 && confirmedBytesTransferred.toLong() < totalBytes),
          "cancelled" to wasCancelled,
          "error" to transmissionError
        )
      } finally {
        isTransmissionActive.set(false)
      }
    }

    /**
     * Validates all pre-flight conditions for physical print transmission WITHOUT sending any bytes to Bulk OUT.
     * Verifies:
     * - Spool file existence, readability, exact size (52,492 bytes).
     * - Complete wire stream validation: UEL preamble, all 7 setup ACL checksums, 27 PL stripes, 27 SDNORM markers, teardown checksums, PJL EOJ.
     * - USB device presence, VID 0x232B, PID 0xA43A, USB permissions.
     * - Printer interface candidate: Bulk OUT endpoint 0x01, USB_DIR_OUT, USB_ENDPOINT_XFER_BULK, maxPacketSize 512.
     */
    AsyncFunction("validatePrintJobPreflight") { deviceId: Int, filePath: String ->
      val file = File(filePath)
      if (!file.exists() || !file.canRead()) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to 0,
          "pid" to 0,
          "interfaceId" to -1,
          "interfaceClass" to 0,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to 0,
          "endpointDirection" to 0,
          "endpointType" to 0,
          "maxPacketSize" to 0,
          "fileSizeBytes" to 0L,
          "spoolValidated" to false,
          "error" to "Print spool file does not exist or cannot be read: $filePath"
        )
      }

      val totalBytes = file.length()
      val minRequiredSize = 138L + 88L + (27L * 50L) + 2L + 8L + 36L // 1,622 bytes
      if (totalBytes < minRequiredSize) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to 0,
          "pid" to 0,
          "interfaceId" to -1,
          "interfaceClass" to 0,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to 0,
          "endpointDirection" to 0,
          "endpointType" to 0,
          "maxPacketSize" to 0,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to false,
          "error" to "Print spool file size $totalBytes is smaller than minimum required wire stream length ($minRequiredSize bytes)"
        )
      }

      val spoolBytes = file.readBytes()
      val wireValidationError = validateSpoolFileWireStream(spoolBytes)
      if (wireValidationError != null) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to 0,
          "pid" to 0,
          "interfaceId" to -1,
          "interfaceClass" to 0,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to 0,
          "endpointDirection" to 0,
          "endpointType" to 0,
          "maxPacketSize" to 0,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to false,
          "error" to "Spool wire stream validation failed: $wireValidationError"
        )
      }

      val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
        ?: return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to 0,
          "pid" to 0,
          "interfaceId" to -1,
          "interfaceClass" to 0,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to 0,
          "endpointDirection" to 0,
          "endpointType" to 0,
          "maxPacketSize" to 0,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "UsbManager service unavailable"
        )

      val device = usbManager.deviceList.values.find { it.deviceId == deviceId }
        ?: return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to 0,
          "pid" to 0,
          "interfaceId" to -1,
          "interfaceClass" to 0,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to 0,
          "endpointDirection" to 0,
          "endpointType" to 0,
          "maxPacketSize" to 0,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "Pantum printer not detected — connect printer via USB OTG."
        )

      if (device.vendorId != 0x232B) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to device.vendorId,
          "pid" to device.productId,
          "interfaceId" to -1,
          "interfaceClass" to 0,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to 0,
          "endpointDirection" to 0,
          "endpointType" to 0,
          "maxPacketSize" to 0,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "Device VID 0x${device.vendorId.toString(16).uppercase()} != Pantum (0x232B)"
        )
      }

      if (device.productId != 0xA43A) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to device.vendorId,
          "pid" to device.productId,
          "interfaceId" to -1,
          "interfaceClass" to 0,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to 0,
          "endpointDirection" to 0,
          "endpointType" to 0,
          "maxPacketSize" to 0,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "Device PID 0x${device.productId.toString(16).uppercase()} != Pantum P2500 (0xA43A)"
        )
      }

      if (!usbManager.hasPermission(device)) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to device.vendorId,
          "pid" to device.productId,
          "interfaceId" to -1,
          "interfaceClass" to 0,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to 0,
          "endpointDirection" to 0,
          "endpointType" to 0,
          "maxPacketSize" to 0,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "USB permission not granted for device $deviceId"
        )
      }

      val candidate = locatePrinterInterface(device)
        ?: return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to device.vendorId,
          "pid" to device.productId,
          "interfaceId" to -1,
          "interfaceClass" to 0,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to 0,
          "endpointDirection" to 0,
          "endpointType" to 0,
          "maxPacketSize" to 0,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "No valid printer interface candidate found on device $deviceId"
        )

      if (candidate.usbInterface.id != 0) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to device.vendorId,
          "pid" to device.productId,
          "interfaceId" to candidate.usbInterface.id,
          "interfaceClass" to candidate.usbInterface.interfaceClass,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to candidate.bulkOut.address,
          "endpointDirection" to candidate.bulkOut.direction,
          "endpointType" to candidate.bulkOut.type,
          "maxPacketSize" to candidate.bulkOut.maxPacketSize,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "Printer USB interface ID ${candidate.usbInterface.id} != 0"
        )
      }

      if (candidate.usbInterface.interfaceClass != UsbConstants.USB_CLASS_PRINTER) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to device.vendorId,
          "pid" to device.productId,
          "interfaceId" to candidate.usbInterface.id,
          "interfaceClass" to candidate.usbInterface.interfaceClass,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to candidate.bulkOut.address,
          "endpointDirection" to candidate.bulkOut.direction,
          "endpointType" to candidate.bulkOut.type,
          "maxPacketSize" to candidate.bulkOut.maxPacketSize,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "Printer USB interface class 0x${candidate.usbInterface.interfaceClass.toString(16)} != 0x07 (PRINTER)"
        )
      }

      if (candidate.bulkOut.address != 0x01) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to device.vendorId,
          "pid" to device.productId,
          "interfaceId" to candidate.usbInterface.id,
          "interfaceClass" to candidate.usbInterface.interfaceClass,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to candidate.bulkOut.address,
          "endpointDirection" to candidate.bulkOut.direction,
          "endpointType" to candidate.bulkOut.type,
          "maxPacketSize" to candidate.bulkOut.maxPacketSize,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "Bulk OUT endpoint address 0x${candidate.bulkOut.address.toString(16)} != 0x01"
        )
      }

      if (candidate.bulkOut.direction != UsbConstants.USB_DIR_OUT) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to device.vendorId,
          "pid" to device.productId,
          "interfaceId" to candidate.usbInterface.id,
          "interfaceClass" to candidate.usbInterface.interfaceClass,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to candidate.bulkOut.address,
          "endpointDirection" to candidate.bulkOut.direction,
          "endpointType" to candidate.bulkOut.type,
          "maxPacketSize" to candidate.bulkOut.maxPacketSize,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "Bulk OUT endpoint direction != USB_DIR_OUT"
        )
      }

      if (candidate.bulkOut.type != UsbConstants.USB_ENDPOINT_XFER_BULK) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to device.vendorId,
          "pid" to device.productId,
          "interfaceId" to candidate.usbInterface.id,
          "interfaceClass" to candidate.usbInterface.interfaceClass,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to candidate.bulkOut.address,
          "endpointDirection" to candidate.bulkOut.direction,
          "endpointType" to candidate.bulkOut.type,
          "maxPacketSize" to candidate.bulkOut.maxPacketSize,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "Bulk OUT endpoint type != USB_ENDPOINT_XFER_BULK"
        )
      }

      if (candidate.bulkOut.maxPacketSize != 512) {
        return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to device.vendorId,
          "pid" to device.productId,
          "interfaceId" to candidate.usbInterface.id,
          "interfaceClass" to candidate.usbInterface.interfaceClass,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to candidate.bulkOut.address,
          "endpointDirection" to candidate.bulkOut.direction,
          "endpointType" to candidate.bulkOut.type,
          "maxPacketSize" to candidate.bulkOut.maxPacketSize,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "Bulk OUT maxPacketSize ${candidate.bulkOut.maxPacketSize} != 512 bytes"
        )
      }

      // Live Connection & Exclusive Kernel Interface Claim Lifecycle Test (Zero Bulk OUT Data)
      val connection = usbManager.openDevice(device)
        ?: return@AsyncFunction mapOf(
          "valid" to false,
          "vid" to device.vendorId,
          "pid" to device.productId,
          "interfaceId" to candidate.usbInterface.id,
          "interfaceClass" to candidate.usbInterface.interfaceClass,
          "interfaceClaimed" to false,
          "interfaceReleased" to false,
          "connectionClosed" to false,
          "endpointAddress" to candidate.bulkOut.address,
          "endpointDirection" to candidate.bulkOut.direction,
          "endpointType" to candidate.bulkOut.type,
          "maxPacketSize" to candidate.bulkOut.maxPacketSize,
          "fileSizeBytes" to totalBytes,
          "spoolValidated" to true,
          "error" to "Failed to open UsbDeviceConnection for device $deviceId"
        )

      var interfaceClaimed = false
      var interfaceReleased = false
      var connectionClosed = false
      var lifecycleError: String? = null

      try {
        interfaceClaimed = connection.claimInterface(candidate.usbInterface, true)
        if (!interfaceClaimed) {
          lifecycleError = "UsbDeviceConnection.claimInterface() returned false for Interface ${candidate.usbInterface.id}"
        } else {
          try {
            interfaceReleased = connection.releaseInterface(candidate.usbInterface)
            if (!interfaceReleased) {
              lifecycleError = "UsbDeviceConnection.releaseInterface() returned false for Interface ${candidate.usbInterface.id}"
            }
          } catch (e: Exception) {
            lifecycleError = "Exception during releaseInterface(): ${e.message}"
          }
        }
      } catch (e: Exception) {
        lifecycleError = "Exception during claimInterface(): ${e.message}"
      } finally {
        try {
          connection.close()
          connectionClosed = true
        } catch (e: Exception) {
          connectionClosed = false
          if (lifecycleError == null) {
            lifecycleError = "Exception closing UsbDeviceConnection: ${e.message}"
          }
        }
      }

      val preflightSucceeded = (interfaceClaimed && interfaceReleased && connectionClosed && lifecycleError == null)

      mapOf(
        "valid" to preflightSucceeded,
        "vid" to device.vendorId,
        "pid" to device.productId,
        "interfaceId" to candidate.usbInterface.id,
        "interfaceClass" to candidate.usbInterface.interfaceClass,
        "interfaceClaimed" to interfaceClaimed,
        "interfaceReleased" to interfaceReleased,
        "connectionClosed" to connectionClosed,
        "endpointAddress" to candidate.bulkOut.address,
        "endpointDirection" to candidate.bulkOut.direction,
        "endpointType" to candidate.bulkOut.type,
        "maxPacketSize" to candidate.bulkOut.maxPacketSize,
        "fileSizeBytes" to totalBytes,
        "spoolValidated" to true,
        "error" to lifecycleError
      )
    }

    /**
     * Cancels an ongoing print transmission safely.
     */
    AsyncFunction("cancelPrintJob") {
      if (isTransmissionActive.get()) {
        isTransmissionCancelled.set(true)
        true
      } else {
        false
      }
    }

    /**
     * Deletes all temporary raw spool files from cacheDir.
     */
    AsyncFunction("cleanupTemporaryRasterFiles") {
      try {
        val spoolDir = File(context.cacheDir, "pantum_spool")
        if (spoolDir.exists() && spoolDir.isDirectory) {
          spoolDir.listFiles()?.forEach { it.delete() }
        }
        true
      } catch (_: Exception) {
        false
      }
    }
  }
}

/** Remembers the last share handled, so a JS reload does not open it twice. */
private object SharedIntentState {
  var handled: Intent? = null
}

/**
 * 8x8 clustered-dot threshold matrix (two dots per cell, 45 degrees), values 0..255.
 * At 600 dpi it gives about 106 lines per inch, which a laser printer holds well.
 */
private val HALFTONE_8X8: Array<IntArray> = arrayOf(
  intArrayOf(24, 10, 12, 26, 35, 47, 49, 37),
  intArrayOf(8, 0, 2, 14, 45, 59, 61, 51),
  intArrayOf(22, 6, 4, 16, 43, 57, 63, 53),
  intArrayOf(30, 20, 18, 28, 33, 41, 55, 39),
  intArrayOf(34, 46, 48, 36, 25, 11, 13, 27),
  intArrayOf(44, 58, 60, 50, 9, 1, 3, 15),
  intArrayOf(42, 56, 62, 52, 23, 7, 5, 17),
  intArrayOf(32, 40, 54, 38, 31, 21, 19, 29),
).map { row -> IntArray(8) { i -> row[i] * 4 + 2 } }.toTypedArray()

