#include <jni.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <time.h>
#include <android/log.h>
#include "jbig.h"

#define LOG_TAG "PantumJbigNative"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

#define PANTUM_WIDTH_PIXELS 4736
#define PANTUM_BYTES_PER_ROW 592
#define PANTUM_TOTAL_LINES 6780
#define PANTUM_TOTAL_STRIPES 27
#define PANTUM_STANDARD_STRIPE_HEIGHT 256
#define PANTUM_FINAL_STRIPE_HEIGHT 124

// Precomputed 256-entry bit-reversal lookup table for 1-bpp packed scanlines.
// Step 11O: Restores exact 180° spatial rotation by reversing bit ordering within each byte
// (MSB <-> LSB) along with row and byte reversal.
static const uint8_t BIT_REVERSAL_TABLE[256] = {
    0x00, 0x80, 0x40, 0xc0, 0x20, 0xa0, 0x60, 0xe0, 0x10, 0x90, 0x50, 0xd0, 0x30, 0xb0, 0x70, 0xf0,
    0x08, 0x88, 0x48, 0xc8, 0x28, 0xa8, 0x68, 0xe8, 0x18, 0x98, 0x58, 0xd8, 0x38, 0xb8, 0x78, 0xf8,
    0x04, 0x84, 0x44, 0xc4, 0x24, 0xa4, 0x64, 0xe4, 0x14, 0x94, 0x54, 0xd4, 0x34, 0xb4, 0x74, 0xf4,
    0x0c, 0x8c, 0x4c, 0xcc, 0x2c, 0xac, 0x6c, 0xec, 0x1c, 0x9c, 0x5c, 0xdc, 0x3c, 0xbc, 0x7c, 0xfc,
    0x02, 0x82, 0x42, 0xc2, 0x22, 0xa2, 0x62, 0xe2, 0x12, 0x92, 0x52, 0xd2, 0x32, 0xb2, 0x72, 0xf2,
    0x0a, 0x8a, 0x4a, 0xca, 0x2a, 0xaa, 0x6a, 0xea, 0x1a, 0x9a, 0x5a, 0xda, 0x3a, 0xba, 0x7a, 0xfa,
    0x06, 0x86, 0x46, 0xc6, 0x26, 0xa6, 0x66, 0xe6, 0x16, 0x96, 0x56, 0xd6, 0x36, 0xb6, 0x76, 0xf6,
    0x0e, 0x8e, 0x4e, 0xce, 0x2e, 0xae, 0x6e, 0xee, 0x1e, 0x9e, 0x5e, 0xde, 0x3e, 0xbe, 0x7e, 0xfe,
    0x01, 0x81, 0x41, 0xc1, 0x21, 0xa1, 0x61, 0xe1, 0x11, 0x91, 0x51, 0xd1, 0x31, 0xb1, 0x71, 0xf1,
    0x09, 0x89, 0x49, 0xc9, 0x29, 0xa9, 0x69, 0xe9, 0x19, 0x99, 0x59, 0xd9, 0x39, 0xb9, 0x79, 0xf9,
    0x05, 0x85, 0x45, 0xc5, 0x25, 0xa5, 0x65, 0xe5, 0x15, 0x95, 0x55, 0xd5, 0x35, 0xb5, 0x75, 0xf5,
    0x0d, 0x8d, 0x4d, 0xcd, 0x2d, 0xad, 0x6d, 0xed, 0x1d, 0x9d, 0x5d, 0xdd, 0x3d, 0xbd, 0x7d, 0xfd,
    0x03, 0x83, 0x43, 0xc3, 0x23, 0xa3, 0x63, 0xe3, 0x13, 0x93, 0x53, 0xd3, 0x33, 0xb3, 0x73, 0xf3,
    0x0b, 0x8b, 0x4b, 0xcb, 0x2b, 0xab, 0x6b, 0xeb, 0x1b, 0x9b, 0x5b, 0xdb, 0x3b, 0xbb, 0x7b, 0xfb,
    0x07, 0x87, 0x47, 0xc7, 0x27, 0xa7, 0x67, 0xe7, 0x17, 0x97, 0x57, 0xd7, 0x37, 0xb7, 0x77, 0xf7,
    0x0f, 0x8f, 0x4f, 0xcf, 0x2f, 0xaf, 0x6f, 0xef, 0x1f, 0x9f, 0x5f, 0xdf, 0x3f, 0xbf, 0x7f, 0xff
};

// Dynamic output buffer callback for libjbig
struct JbigOutputBuffer {
    uint8_t *data;
    size_t size;
    size_t capacity;
};

static void jbig_output_callback(unsigned char *start, size_t len, void *file) {
    struct JbigOutputBuffer *buf = (struct JbigOutputBuffer *)file;
    if (buf->size + len > buf->capacity) {
        size_t new_cap = (buf->size + len) * 2 + 1024;
        uint8_t *new_data = (uint8_t *)realloc(buf->data, new_cap);
        if (new_data) {
            buf->data = new_data;
            buf->capacity = new_cap;
        } else {
            return;
        }
    }
    memcpy(buf->data + buf->size, start, len);
    buf->size += len;
}

// Pantum ACL Two's Complement Checksum: (-sum(bytes 0..length-1)) & 0xFF
static uint8_t acl_checksum(const uint8_t *data, int length) {
    uint8_t sum = 0;
    for (int i = 0; i < length; i++) {
        sum += data[i];
    }
    return (uint8_t)((-sum) & 0xFF);
}

// Assemble exact 48-byte PL stripe header matching pt2500Filter disassembly
static void build_stripe_header(uint8_t *hdr, uint32_t width, uint32_t stripe_h, uint32_t pscd_len, uint32_t stripe_idx) {
    memset(hdr, 0, 48);
    // 0x00..0x02: cmdRasterStripe frame header
    hdr[0] = 0x0B;
    hdr[1] = 0x30;
    hdr[2] = 0x1A;
    // 0x03..0x06: Channel monochrome (0), JBIG1 compression (1)
    hdr[3] = 0x00;
    hdr[4] = 0x00;
    hdr[5] = 0x01;
    hdr[6] = 0x00;
    // 0x07..0x0A: Width in pixels (4736 = 0x1280 LE)
    hdr[7] = (uint8_t)(width & 0xFF);
    hdr[8] = (uint8_t)((width >> 8) & 0xFF);
    hdr[9] = 0x00;
    hdr[10] = 0x00;
    // 0x0B..0x0E: Stripe height in lines (256 or 124 LE)
    hdr[11] = (uint8_t)(stripe_h & 0xFF);
    hdr[12] = (uint8_t)((stripe_h >> 8) & 0xFF);
    hdr[13] = 0x00;
    hdr[14] = 0x00;
    // 0x0F..0x12: Duplicate stripe height
    hdr[15] = hdr[11];
    hdr[16] = hdr[12];
    hdr[17] = 0x00;
    hdr[18] = 0x00;
    // 0x13..0x16: Hardware ASIC coordinate / buffer constant 00 00 03 58
    hdr[19] = 0x00;
    hdr[20] = 0x00;
    hdr[21] = 0x03;
    hdr[22] = 0x58;
    // 0x17..0x1A: Payload length (LE uint32)
    hdr[23] = (uint8_t)(pscd_len & 0xFF);
    hdr[24] = (uint8_t)((pscd_len >> 8) & 0xFF);
    hdr[25] = (uint8_t)((pscd_len >> 16) & 0xFF);
    hdr[26] = (uint8_t)((pscd_len >> 24) & 0xFF);
    // 0x1B..0x1E: Duplicate payload length (LE uint32)
    hdr[27] = hdr[23];
    hdr[28] = hdr[24];
    hdr[29] = hdr[25];
    hdr[30] = hdr[26];
    // 0x1F..0x23: Fixed zero padding (already zeroed)
    // 0x24..0x26: Sequential stripe index (LE 24-bit)
    hdr[36] = (uint8_t)(stripe_idx & 0xFF);
    hdr[37] = (uint8_t)((stripe_idx >> 8) & 0xFF);
    hdr[38] = (uint8_t)((stripe_idx >> 16) & 0xFF);
    // 0x27: Structural marker byte
    hdr[39] = 0x03;
    // 0x28..0x2E: Trailing zero padding (already zeroed)
    // 0x2F: Two's complement checksum
    hdr[47] = acl_checksum(hdr, 47);
}

// JNI helper functions to construct Map and List objects
static jobject create_hashmap(JNIEnv *env) {
    jclass mapClass = (*env)->FindClass(env, "java/util/HashMap");
    jmethodID init = (*env)->GetMethodID(env, mapClass, "<init>", "()V");
    return (*env)->NewObject(env, mapClass, init);
}

static void map_put_string(JNIEnv *env, jobject map, const char *key, const char *val) {
    jclass mapClass = (*env)->FindClass(env, "java/util/HashMap");
    jmethodID put = (*env)->GetMethodID(env, mapClass, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;");
    jstring k = (*env)->NewStringUTF(env, key);
    jstring v = val ? (*env)->NewStringUTF(env, val) : NULL;
    (*env)->CallObjectMethod(env, map, put, k, v);
    (*env)->DeleteLocalRef(env, k);
    if (v) (*env)->DeleteLocalRef(env, v);
}

static void map_put_int(JNIEnv *env, jobject map, const char *key, int val) {
    jclass mapClass = (*env)->FindClass(env, "java/util/HashMap");
    jmethodID put = (*env)->GetMethodID(env, mapClass, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;");
    jclass intClass = (*env)->FindClass(env, "java/lang/Integer");
    jmethodID init = (*env)->GetMethodID(env, intClass, "<init>", "(I)V");
    jobject v = (*env)->NewObject(env, intClass, init, val);
    jstring k = (*env)->NewStringUTF(env, key);
    (*env)->CallObjectMethod(env, map, put, k, v);
    (*env)->DeleteLocalRef(env, k);
    (*env)->DeleteLocalRef(env, v);
}

static void map_put_long(JNIEnv *env, jobject map, const char *key, jlong val) {
    jclass mapClass = (*env)->FindClass(env, "java/util/HashMap");
    jmethodID put = (*env)->GetMethodID(env, mapClass, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;");
    jclass longClass = (*env)->FindClass(env, "java/lang/Long");
    jmethodID init = (*env)->GetMethodID(env, longClass, "<init>", "(J)V");
    jobject v = (*env)->NewObject(env, longClass, init, val);
    jstring k = (*env)->NewStringUTF(env, key);
    (*env)->CallObjectMethod(env, map, put, k, v);
    (*env)->DeleteLocalRef(env, k);
    (*env)->DeleteLocalRef(env, v);
}

static void map_put_bool(JNIEnv *env, jobject map, const char *key, jboolean val) {
    jclass mapClass = (*env)->FindClass(env, "java/util/HashMap");
    jmethodID put = (*env)->GetMethodID(env, mapClass, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;");
    jclass boolClass = (*env)->FindClass(env, "java/lang/Boolean");
    jmethodID init = (*env)->GetMethodID(env, boolClass, "<init>", "(Z)V");
    jobject v = (*env)->NewObject(env, boolClass, init, val);
    jstring k = (*env)->NewStringUTF(env, key);
    (*env)->CallObjectMethod(env, map, put, k, v);
    (*env)->DeleteLocalRef(env, k);
    (*env)->DeleteLocalRef(env, v);
}

static void map_put_object(JNIEnv *env, jobject map, const char *key, jobject val) {
    jclass mapClass = (*env)->FindClass(env, "java/util/HashMap");
    jmethodID put = (*env)->GetMethodID(env, mapClass, "put", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;");
    jstring k = (*env)->NewStringUTF(env, key);
    (*env)->CallObjectMethod(env, map, put, k, val);
    (*env)->DeleteLocalRef(env, k);
}

static jobject create_arraylist(JNIEnv *env) {
    jclass listClass = (*env)->FindClass(env, "java/util/ArrayList");
    jmethodID init = (*env)->GetMethodID(env, listClass, "<init>", "()V");
    return (*env)->NewObject(env, listClass, init);
}

static void list_add(JNIEnv *env, jobject list, jobject item) {
    jclass listClass = (*env)->FindClass(env, "java/util/ArrayList");
    jmethodID add = (*env)->GetMethodID(env, listClass, "add", "(Ljava/lang/Object;)Z");
    (*env)->CallBooleanMethod(env, list, add, item);
}

/**
 * JNI implementation: Compress the 1-bpp monochrome raster file stripe-by-stripe into JBIG1 PSCD.
 *
 * Package: expo.modules.pantumusbhost
 * Class: PantumUsbHostModule
 * Function: nativeCompressRasterFile(String inputRawPath, String outputSpoolPath, boolean applyBitReversal)
 */
JNIEXPORT jobject JNICALL
Java_expo_modules_pantumusbhost_PantumUsbHostModule_nativeCompressRasterFile(
    JNIEnv *env,
    jobject thiz,
    jstring jInputRawPath,
    jstring jOutputSpoolPath,
    jboolean jApplyBitReversal)
{
    const char *inputRawPath = (*env)->GetStringUTFChars(env, jInputRawPath, NULL);
    const char *outputSpoolPath = (*env)->GetStringUTFChars(env, jOutputSpoolPath, NULL);
    jboolean applyBitReversal = jApplyBitReversal;

    struct timespec ts_start, ts_end;
    clock_gettime(CLOCK_MONOTONIC, &ts_start);

    jobject resultMap = create_hashmap(env);
    jobject stripeList = create_arraylist(env);

    FILE *in_fp = fopen(inputRawPath, "rb");
    if (!in_fp) {
        map_put_bool(env, resultMap, "success", JNI_FALSE);
        map_put_string(env, resultMap, "error", "Failed to open input raster file");
        (*env)->ReleaseStringUTFChars(env, jInputRawPath, inputRawPath);
        (*env)->ReleaseStringUTFChars(env, jOutputSpoolPath, outputSpoolPath);
        return resultMap;
    }

    FILE *out_fp = fopen(outputSpoolPath, "wb");
    if (!out_fp) {
        fclose(in_fp);
        map_put_bool(env, resultMap, "success", JNI_FALSE);
        map_put_string(env, resultMap, "error", "Failed to open output spool file");
        (*env)->ReleaseStringUTFChars(env, jInputRawPath, inputRawPath);
        (*env)->ReleaseStringUTFChars(env, jOutputSpoolPath, outputSpoolPath);
        return resultMap;
    }

    // Allocate single stripe raw buffer (max 256 lines * 592 bytes = 151,552 bytes)
    const size_t max_stripe_bytes = PANTUM_STANDARD_STRIPE_HEIGHT * PANTUM_BYTES_PER_ROW;
    uint8_t *stripe_raw = (uint8_t *)malloc(max_stripe_bytes);
    uint8_t *stripe_processed = (uint8_t *)malloc(max_stripe_bytes);

    if (!stripe_raw || !stripe_processed) {
        fclose(in_fp);
        fclose(out_fp);
        if (stripe_raw) free(stripe_raw);
        if (stripe_processed) free(stripe_processed);
        map_put_bool(env, resultMap, "success", JNI_FALSE);
        map_put_string(env, resultMap, "error", "Out of native memory allocating stripe buffers");
        (*env)->ReleaseStringUTFChars(env, jInputRawPath, inputRawPath);
        (*env)->ReleaseStringUTFChars(env, jOutputSpoolPath, outputSpoolPath);
        return resultMap;
    }

    uint32_t total_raw_bytes = 0;
    uint32_t total_compressed_payload_bytes = 0;
    uint32_t total_spool_bytes_written = 0;
    int all_markers_ff02 = 1;
    int all_raster_equivalent = 1;
    int encoder_error_occurred = 0;
    char error_msg[256] = {0};

    uint32_t y_prime_start = 0;

    for (uint32_t s = 0; s < PANTUM_TOTAL_STRIPES; s++) {
        uint32_t stripe_h = (s < PANTUM_TOTAL_STRIPES - 1) ? PANTUM_STANDARD_STRIPE_HEIGHT : PANTUM_FINAL_STRIPE_HEIGHT;
        size_t stripe_bytes = (size_t)stripe_h * PANTUM_BYTES_PER_ROW;

        if (applyBitReversal) {
            // Step 11G-B: Official Pantum Rotate180() transformation.
            // In rotated coordinates, stripe s spans rotated lines [y_prime_start, y_prime_start + stripe_h).
            // Line y' in rotated coordinates corresponds to line y_orig = (PANTUM_TOTAL_LINES - 1) - y' in the input raw file.
            // The lowest raw line in this stripe is y_min = (PANTUM_TOTAL_LINES - 1) - y_prime_start - stripe_h + 1.
            long start_offset = (long)((PANTUM_TOTAL_LINES - 1) - y_prime_start - stripe_h + 1) * PANTUM_BYTES_PER_ROW;
            if (fseek(in_fp, start_offset, SEEK_SET) != 0) {
                encoder_error_occurred = 1;
                snprintf(error_msg, sizeof(error_msg), "Seek failure on stripe %u to offset %ld", s, start_offset);
                break;
            }

            size_t read_bytes = fread(stripe_raw, 1, stripe_bytes, in_fp);
            if (read_bytes != stripe_bytes) {
                encoder_error_occurred = 1;
                snprintf(error_msg, sizeof(error_msg), "Short read on stripe %u: expected %zu, got %zu", s, stripe_bytes, read_bytes);
                break;
            }
            total_raw_bytes += (uint32_t)stripe_bytes;

            // Apply 180° rotation (Step 11O - Restored Correct 1-Bit 180° Spatial Rotation):
            // 1. Vertical flip: row i in stripe comes from row (stripe_h - 1 - i) in stripe_raw.
            // 2. Horizontal byte reverse: byte b comes from (PANTUM_BYTES_PER_ROW - 1 - b).
            // 3. In-byte bit reflection: BIT_REVERSAL_TABLE restores bit ordering (MSB <-> LSB)
            //    so that individual pixels within each 8-pixel byte cell are correctly rotated.
            for (uint32_t i = 0; i < stripe_h; i++) {
                uint32_t src_row = stripe_h - 1 - i;
                const uint8_t *src_line = &stripe_raw[src_row * PANTUM_BYTES_PER_ROW];
                uint8_t *dst_line = &stripe_processed[i * PANTUM_BYTES_PER_ROW];
                for (size_t b = 0; b < PANTUM_BYTES_PER_ROW; b++) {
                    dst_line[b] = BIT_REVERSAL_TABLE[src_line[PANTUM_BYTES_PER_ROW - 1 - b]];
                }
            }
        } else {
            // Direct unrotated read (for testing/bypass)
            size_t read_bytes = fread(stripe_raw, 1, stripe_bytes, in_fp);
            if (read_bytes != stripe_bytes) {
                encoder_error_occurred = 1;
                snprintf(error_msg, sizeof(error_msg), "Short read on stripe %u: expected %zu, got %zu", s, stripe_bytes, read_bytes);
                break;
            }
            total_raw_bytes += (uint32_t)stripe_bytes;
            memcpy(stripe_processed, stripe_raw, stripe_bytes);
        }

        y_prime_start += stripe_h;

        // Initialize libjbig encoder
        uint8_t *planes[1] = { stripe_processed };
        struct jbg_enc_state s_jbig;
        struct JbigOutputBuffer jbuf;
        jbuf.data = (uint8_t *)malloc(4096);
        jbuf.size = 0;
        jbuf.capacity = 4096;

        jbg_enc_init(&s_jbig, PANTUM_WIDTH_PIXELS, stripe_h, 1, planes, jbig_output_callback, &jbuf);
        // Step 11J: Official Pantum P2500 (PLATFORM_Z) JBIG1 encoder configuration:
        // Order: JBG_ILEAVE | JBG_SMID (0x03)
        // Options: JBG_LRLTWO | JBG_TPDON | JBG_TPBON (0x40 | 0x10 | 0x08 = 0x58) -> 2-line template with Typical Prediction
        jbg_enc_options(&s_jbig, JBG_ILEAVE | JBG_SMID, JBG_LRLTWO | JBG_TPDON | JBG_TPBON, stripe_h, 0, 0);
        jbg_enc_out(&s_jbig);
        jbg_enc_free(&s_jbig);

        if (jbuf.size <= 20) {
            encoder_error_occurred = 1;
            snprintf(error_msg, sizeof(error_msg), "Invalid JBIG output on stripe %u: size %zu <= 20", s, jbuf.size);
            free(jbuf.data);
            break;
        }

        // Strip the 20-byte BIH to extract raw PSCD
        uint8_t *pscd_data = jbuf.data + 20;
        uint32_t pscd_len = (uint32_t)(jbuf.size - 20);
        total_compressed_payload_bytes += pscd_len;

        // Check for 0xFF 0x02 termination marker (SDNORM)
        int ends_with_ff02 = (pscd_len >= 2 && pscd_data[pscd_len - 2] == 0xFF && pscd_data[pscd_len - 1] == 0x02);
        if (!ends_with_ff02) {
            all_markers_ff02 = 0;
        }

        // Self-validation: Round-trip decode test on stripe using libjbig decoder
        struct jbg_dec_state s_dec;
        jbg_dec_init(&s_dec);
        size_t cnt = 0;
        int dec_res = jbg_dec_in(&s_dec, jbuf.data, jbuf.size, &cnt);
        int decode_valid = (dec_res == JBG_EOK);
        int raster_equivalent = 0;

        if (decode_valid) {
            unsigned char *decoded_img = jbg_dec_getimage(&s_dec, 0);
            if (decoded_img && memcmp(decoded_img, stripe_processed, stripe_bytes) == 0) {
                raster_equivalent = 1;
            }
        }
        jbg_dec_free(&s_dec);

        if (!raster_equivalent) {
            all_raster_equivalent = 0;
        }

        // Build 48-byte Pantum PL stripe header
        uint8_t hdr[48];
        build_stripe_header(hdr, PANTUM_WIDTH_PIXELS, stripe_h, pscd_len, s);

        // Write 48-byte header and PSCD payload to output spool file
        fwrite(hdr, 1, 48, out_fp);
        fwrite(pscd_data, 1, pscd_len, out_fp);
        total_spool_bytes_written += (48 + pscd_len);

        // Record stripe diagnostic map
        jobject stripeMap = create_hashmap(env);
        map_put_int(env, stripeMap, "stripeIndex", s);
        map_put_int(env, stripeMap, "stripeHeight", stripe_h);
        map_put_int(env, stripeMap, "rawBytes", (int)stripe_bytes);
        map_put_int(env, stripeMap, "compressedBytes", (int)pscd_len);
        map_put_bool(env, stripeMap, "hasTerminationMarker", (jboolean)ends_with_ff02);
        map_put_bool(env, stripeMap, "rasterEquivalent", (jboolean)raster_equivalent);
        list_add(env, stripeList, stripeMap);
        (*env)->DeleteLocalRef(env, stripeMap);

        free(jbuf.data);
    }

    free(stripe_raw);
    free(stripe_processed);
    fclose(in_fp);
    fflush(out_fp);
    fclose(out_fp);

    clock_gettime(CLOCK_MONOTONIC, &ts_end);
    long elapsed_ms = (ts_end.tv_sec - ts_start.tv_sec) * 1000 + (ts_end.tv_nsec - ts_start.tv_nsec) / 1000000;

    map_put_bool(env, resultMap, "success", (jboolean)(!encoder_error_occurred));
    map_put_string(env, resultMap, "inputRawPath", inputRawPath);
    map_put_string(env, resultMap, "outputSpoolPath", outputSpoolPath);
    map_put_int(env, resultMap, "totalStripes", PANTUM_TOTAL_STRIPES);
    map_put_long(env, resultMap, "rawTotalBytes", (jlong)total_raw_bytes);
    map_put_long(env, resultMap, "compressedPayloadBytes", (jlong)total_compressed_payload_bytes);
    map_put_long(env, resultMap, "totalSpoolBytes", (jlong)total_spool_bytes_written);
    map_put_bool(env, resultMap, "allMarkersFF02", (jboolean)all_markers_ff02);
    map_put_bool(env, resultMap, "allStripesRasterEquivalent", (jboolean)all_raster_equivalent);
    map_put_int(env, resultMap, "elapsedMs", (int)elapsed_ms);
    map_put_bool(env, resultMap, "bitReversalApplied", applyBitReversal);
    map_put_object(env, resultMap, "stripes", stripeList);
    map_put_string(env, resultMap, "error", encoder_error_occurred ? error_msg : NULL);

    (*env)->DeleteLocalRef(env, stripeList);
    (*env)->ReleaseStringUTFChars(env, jInputRawPath, inputRawPath);
    (*env)->ReleaseStringUTFChars(env, jOutputSpoolPath, outputSpoolPath);

    return resultMap;
}

/**
 * JNI implementation: Assemble complete Pantum PL print wire stream (Step 11D).
 *
 * Package: expo.modules.pantumusbhost
 * Class: PantumUsbHostModule
 * Function: nativeAssemblePrintStream(String inputJbigPath, String outputStreamPath, String jobTitle)
 */
JNIEXPORT jobject JNICALL
Java_expo_modules_pantumusbhost_PantumUsbHostModule_nativeAssemblePrintStream(
    JNIEnv *env,
    jobject thiz,
    jstring jInputJbigPath,
    jstring jOutputStreamPath,
    jstring jJobTitle)
{
    const char *inputJbigPath = (*env)->GetStringUTFChars(env, jInputJbigPath, NULL);
    const char *outputStreamPath = (*env)->GetStringUTFChars(env, jOutputStreamPath, NULL);
    const char *jobTitle = jJobTitle ? (*env)->GetStringUTFChars(env, jJobTitle, NULL) : "PantumMobile";

    struct timespec ts_start, ts_end;
    clock_gettime(CLOCK_MONOTONIC, &ts_start);

    jobject resultMap = create_hashmap(env);

    FILE *jbig_fp = fopen(inputJbigPath, "rb");
    if (!jbig_fp) {
        map_put_bool(env, resultMap, "success", JNI_FALSE);
        map_put_string(env, resultMap, "error", "Failed to open input JBIG spool file");
        (*env)->ReleaseStringUTFChars(env, jInputJbigPath, inputJbigPath);
        (*env)->ReleaseStringUTFChars(env, jOutputStreamPath, outputStreamPath);
        if (jJobTitle) (*env)->ReleaseStringUTFChars(env, jJobTitle, jobTitle);
        return resultMap;
    }

    FILE *out_fp = fopen(outputStreamPath, "wb");
    if (!out_fp) {
        fclose(jbig_fp);
        map_put_bool(env, resultMap, "success", JNI_FALSE);
        map_put_string(env, resultMap, "error", "Failed to open output print stream file");
        (*env)->ReleaseStringUTFChars(env, jInputJbigPath, inputJbigPath);
        (*env)->ReleaseStringUTFChars(env, jOutputStreamPath, outputStreamPath);
        if (jJobTitle) (*env)->ReleaseStringUTFChars(env, jJobTitle, jobTitle);
        return resultMap;
    }

    // 1. Format and write 138-byte PJL Preamble (136B text + 2B alignment nulls)
    time_t rawtime;
    time(&rawtime);
    struct tm *ti = localtime(&rawtime);
    char pjl_header[384];
    int pjl_len = snprintf(pjl_header, sizeof(pjl_header),
        "\x1b%%-12345X@PJL\r\n"
        "@PJL LANGUAGEVERSION=1.0\r\n"
        "@PJL JOBTIME=%02d:%02d:%02d:%02d:%02d:%04d\r\n"
        "@PJL JOBOWNER=PantumMobile-Android2\r\n"
        "@PJL ENTER LANGUAGE=PL\r\n",
        ti ? ti->tm_hour : 12, ti ? ti->tm_min : 0, ti ? ti->tm_sec : 0,
        ti ? ti->tm_mday : 1, ti ? (ti->tm_mon + 1) : 1, ti ? (ti->tm_year + 1900) : 2026
    );
    fwrite(pjl_header, 1, (size_t)pjl_len, out_fp);
    uint8_t enter_align[2] = {0x00, 0x00};
    fwrite(enter_align, 1, 2, out_fp);
    size_t pjl_header_len = (size_t)pjl_len + 2;

    // 2. Write 7 Setup ACL Frames (88 bytes total)
    // Frame 1: Engine Init (0x1F, 7 bytes)
    uint8_t f_init[7] = {0x0B, 0x05, 0x1F, 0x00, 0xD1, 0x00, 0x00};
    fwrite(f_init, 1, 7, out_fp);

    // Frame 2: Page Configuration Flags (0x11, 11 bytes)
    uint8_t f_flags[11] = {0x0B, 0x09, 0x11, 0x10, 0x01, 0x00, 0x00, 0x00, 0xCA, 0x00, 0x00};
    fwrite(f_flags, 1, 11, out_fp);

    // Frame 3: Start Page (0x15, 9 bytes)
    uint8_t f_startpage[9] = {0x0B, 0x05, 0x15, 0x02, 0xD9, 0x00, 0x00, 0x00, 0x00};
    fwrite(f_startpage, 1, 9, out_fp);

    // Frame 4: Resolution & Media 600x600 DPI (0x12, 20 bytes)
    uint8_t f_res[20] = {0x0B, 0x12, 0x12, 0x01, 0x00, 0x3C, 0x3C, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x56, 0x00, 0x00};
    fwrite(f_res, 1, 20, out_fp);

    // Frame 5: Color Space Monochrome (0x13, 14 bytes)
    uint8_t f_col[14] = {0x0B, 0x0C, 0x13, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xD6, 0x00, 0x00};
    fwrite(f_col, 1, 14, out_fp);

    // Frame 6: JBIG Parameters (0x19, 9 bytes)
    uint8_t f_jparam[9] = {0x0B, 0x07, 0x19, 0x18, 0x3D, 0x00, 0x80, 0x00, 0x00};
    fwrite(f_jparam, 1, 9, out_fp);

    // Frame 7: Page Geometry 4736x6780 px (0x0C, 18 bytes)
    uint8_t f_geo[18] = {0x0B, 0x12, 0x0C, 0x00, 0x20, 0x80, 0x12, 0x7C, 0x1A, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x8F};
    fwrite(f_geo, 1, 18, out_fp);

    const size_t setup_frames_len = 7 + 11 + 9 + 20 + 14 + 9 + 18; // 88 bytes

    // 3. Stream 27 Stripe Frames from inputJbigPath
    size_t stripes_bytes_copied = 0;
    uint32_t stripe_count = 0;
    int all_checksums_valid = 1;
    int all_sdnorm_valid = 1;

    while (1) {
        uint8_t hdr[48];
        size_t n_hdr = fread(hdr, 1, 48, jbig_fp);
        if (n_hdr == 0) break; // EOF
        if (n_hdr < 48) {
            all_checksums_valid = 0;
            break;
        }

        // Validate 48B header magic & checksum
        if (hdr[0] != 0x0B || hdr[1] != 0x30 || hdr[2] != 0x1A) {
            all_checksums_valid = 0;
        }
        uint8_t expected_csum = acl_checksum(hdr, 47);
        if (hdr[47] != expected_csum) {
            all_checksums_valid = 0;
        }

        uint32_t pscd_len = (uint32_t)hdr[23] | ((uint32_t)hdr[24] << 8) |
                            ((uint32_t)hdr[25] << 16) | ((uint32_t)hdr[26] << 24);

        // Write 48B header to output stream
        fwrite(hdr, 1, 48, out_fp);
        stripes_bytes_copied += 48;

        // Read and copy PSCD payload
        uint8_t *pscd = (uint8_t *)malloc(pscd_len);
        if (pscd) {
            size_t n_pscd = fread(pscd, 1, pscd_len, jbig_fp);
            if (n_pscd == pscd_len) {
                // Verify 0xFF 0x02 SDNORM
                if (pscd_len < 2 || pscd[pscd_len - 2] != 0xFF || pscd[pscd_len - 1] != 0x02) {
                    all_sdnorm_valid = 0;
                }
                fwrite(pscd, 1, pscd_len, out_fp);
                stripes_bytes_copied += pscd_len;
            } else {
                all_checksums_valid = 0;
            }
            free(pscd);
        }
        stripe_count++;
    }
    fclose(jbig_fp);

    // 3b. Write 2-byte PL raster-termination delimiter (Insert00() parity matching official pt2500Filter)
    uint8_t pl_delimiter[2] = {0x00, 0x00};
    fwrite(pl_delimiter, 1, 2, out_fp);
    const size_t pl_delimiter_len = 2;

    // 4. Write Teardown Frames (8 bytes)
    // Frame 1: Density Reset Frame (0x18, 4 bytes)
    uint8_t f_density[4] = {0x0B, 0x04, 0x18, 0xD9};
    fwrite(f_density, 1, 4, out_fp);

    // Frame 2: Toner Density Reset Frame (0x17, 4 bytes)
    uint8_t f_toner[4] = {0x0B, 0x04, 0x17, 0xDA};
    fwrite(f_toner, 1, 4, out_fp);
    const size_t teardown_len = 4 + 4; // 8 bytes

    // 5. Write PJL Trailer (36 bytes)
    const char *pjl_trailer = "\x1b%-12345X@PJL\r\n@PJL EOJ\r\n\x1b%-12345X\r\n";
    size_t pjl_trailer_len = strlen(pjl_trailer);
    fwrite(pjl_trailer, 1, pjl_trailer_len, out_fp);

    fflush(out_fp);
    long total_stream_bytes = ftell(out_fp);
    fclose(out_fp);

    clock_gettime(CLOCK_MONOTONIC, &ts_end);
    long elapsed_ms = (ts_end.tv_sec - ts_start.tv_sec) * 1000 + (ts_end.tv_nsec - ts_start.tv_nsec) / 1000000;

    int success = (stripe_count == PANTUM_TOTAL_STRIPES && all_checksums_valid && all_sdnorm_valid);

    map_put_bool(env, resultMap, "success", (jboolean)success);
    map_put_string(env, resultMap, "inputJbigPath", inputJbigPath);
    map_put_string(env, resultMap, "outputStreamPath", outputStreamPath);
    map_put_long(env, resultMap, "pjlHeaderBytes", (jlong)pjl_header_len);
    map_put_long(env, resultMap, "setupFramesBytes", (jlong)setup_frames_len);
    map_put_long(env, resultMap, "stripesPayloadBytes", (jlong)stripes_bytes_copied);
    map_put_long(env, resultMap, "plDelimiterBytes", (jlong)pl_delimiter_len);
    map_put_long(env, resultMap, "teardownFramesBytes", (jlong)teardown_len);
    map_put_long(env, resultMap, "pjlTrailerBytes", (jlong)pjl_trailer_len);
    map_put_long(env, resultMap, "totalStreamBytes", (jlong)total_stream_bytes);
    map_put_bool(env, resultMap, "allChecksumsValid", (jboolean)all_checksums_valid);
    map_put_bool(env, resultMap, "allSdnormValid", (jboolean)all_sdnorm_valid);
    map_put_bool(env, resultMap, "framingValid", (jboolean)success);
    map_put_int(env, resultMap, "stripeCount", (int)stripe_count);
    map_put_int(env, resultMap, "elapsedMs", (int)elapsed_ms);
    map_put_string(env, resultMap, "error", success ? NULL : "Print stream validation failed");

    (*env)->ReleaseStringUTFChars(env, jInputJbigPath, inputJbigPath);
    (*env)->ReleaseStringUTFChars(env, jOutputStreamPath, outputStreamPath);
    if (jJobTitle) (*env)->ReleaseStringUTFChars(env, jJobTitle, jobTitle);

    return resultMap;
}


