<div align="center">

# 🖨️ Pantum Mobile Print

**Print from your Android phone to a Pantum P2500 Series monochrome laser printer over a USB OTG cable.**
No Wi-Fi, no computer and no driver needed. Tested on the **Pantum P2518** (P2500 Series).

[![Download APK](https://img.shields.io/badge/Download-APK-14161C?style=for-the-badge&logo=android&logoColor=white)](https://github.com/RiteshDev99/pantum-mobile-print/releases/latest/download/pantum-mobile-print.apk)
&nbsp;
![Platform](https://img.shields.io/badge/Android-USB%20OTG-22C55E?style=for-the-badge)
&nbsp;
![Built with](https://img.shields.io/badge/Expo%20%2B%20Kotlin-14161C?style=for-the-badge)

*Unofficial project, not affiliated with or endorsed by Pantum.*

</div>

---

## 📱 Screenshots

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/01-splash.jpg" width="170" alt="Splash screen"/></td>
    <td align="center"><img src="docs/screenshots/02-home.jpg" width="170" alt="Home"/></td>
    <td align="center"><img src="docs/screenshots/03-printer.jpg" width="170" alt="Printer"/></td>
    <td align="center"><img src="docs/screenshots/04-print.jpg" width="170" alt="Print"/></td>
    <td align="center"><img src="docs/screenshots/05-settings.jpg" width="170" alt="Settings"/></td>
  </tr>
  <tr>
    <td align="center"><b>Splash</b><br/><sub>Animated launch</sub></td>
    <td align="center"><b>Home</b><br/><sub>Quick print and stats</sub></td>
    <td align="center"><b>Printer</b><br/><sub>Live USB status</sub></td>
    <td align="center"><b>Print</b><br/><sub>PDF, photo, passport</sub></td>
    <td align="center"><b>Settings</b><br/><sub>Defaults and storage</sub></td>
  </tr>
</table>

---

## ⬇️ Install

1. **[Download the APK](https://github.com/RiteshDev99/pantum-mobile-print/releases/latest/download/pantum-mobile-print.apk)** on your Android phone. All versions are on the [Releases](https://github.com/RiteshDev99/pantum-mobile-print/releases) page.
2. Open the file. If Android asks, allow **Install unknown apps** for your browser or file manager.
3. Turn the printer on and plug it into the phone with a **USB OTG cable or adapter**.
4. When Android asks to open **Pantum** for the USB device, tap **OK**. That's it.

> **What you need:** an Android phone that supports USB OTG (most do) and a **Pantum P2500 Series** monochrome laser printer (tested on the **Pantum P2518**).

---

## ✅ Compatibility

- **Printer series:** Pantum P2500 Series
- **Printer type:** Monochrome (Black & White) Laser Printer
- **Tested printer:** Pantum P2518 (part of the Pantum P2500 Series)
- **Tested connection:** USB OTG
- **Tested Android version:** Android 15

The **Pantum P2518** is the only confirmed tested model. Other Pantum P2500 Series models have not yet been independently tested, and compatibility is not guaranteed across the entire series. The P2200 and P2600 series use the same driver family and have also not been tested.

---

## ✨ Features

| | Feature | What it does |
|---|---|---|
| 📄 | **PDF printing** | See every page as a thumbnail, pick the pages you want and print in one tap |
| 📐 | **Fit to paper / Actual size** | Shrink a page to fit A4, or print it at its real size |
| 🔁 | **Copies** | Prints full sets in order (1, 2, 3, then 1, 2, 3) |
| 🖼️ | **Photo printing** | Any picture from the gallery, with a halftone mode tuned for laser toner |
| 🪪 | **Passport photos** | Crop once and get an A4 sheet of 35 × 45 mm or 2 × 2 inch photos with cut lines |
| 💬 | **Share to print** | Share a PDF from WhatsApp, Files or Gmail, pick Pantum, and it opens ready to print |
| 🔌 | **Live printer status** | Shows whether the printer is plugged in, allowed and ready, with clear steps if not |
| 📊 | **Print stats** | Pages printed, documents and a 7-day chart, stored only on the phone |

**Coming soon:** printing on both sides, darkness control, camera scan, pages per sheet and typed page ranges.

---

## 🔬 How it works: the reverse-engineered protocol

Pantum does not publish the language the Pantum P2500 Series printers understand, and there is no Android driver.
To print from a phone, the print format had to be **worked out from Pantum's own desktop drivers**
and then **rebuilt from scratch** inside the app.

### 1. Taking the drivers apart

- The official **macOS driver** was unpacked and its CUPS filter **`pt2500Filter`** was disassembled.
  This filter turns a rendered page into the bytes the printer reads.
- The **Windows driver** (`PtRender.dll`) was compared against it to confirm that both build the same stream.
- Real print jobs from the official drivers were captured to get reference output.

### 2. What the printer expects

Each page is sent as one job, made of three parts:

```
┌─────────────────────────────────────────────────────────────┐
│  PJL envelope    ESC%-12345X @PJL ENTER LANGUAGE=PL         │
│  Setup frames    paper size, resolution, copies ...         │
├─────────────────────────────────────────────────────────────┤
│  27 raster stripes  (A4 at 600 dpi = 4736 × 6780 dots)      │
│  ┌──────────────────────┬──────────────────────────────┐    │
│  │ 48-byte header       │ JBIG1-compressed image data  │ ×27│
│  │ magic 0B 30 1A ...   │ (ITU-T T.82, ends FF 02)     │    │
│  └──────────────────────┴──────────────────────────────┘    │
├─────────────────────────────────────────────────────────────┤
│  End of job      teardown frame + @PJL EOJ                  │
└─────────────────────────────────────────────────────────────┘
```

Key findings from the disassembly:

- **Page geometry:** every line is **4736 dots (592 bytes)** wide at **600 dpi**. A page is split into
  **27 stripes**: 26 of 256 lines and a last one of 124 lines.
- **Stripe header:** 48 bytes starting with the magic **`0B 30 1A`**. It holds the line width, the stripe height
  (stored twice), the compressed size (also stored twice), a stripe index, and ends with a
  **one-byte two's-complement checksum**, so all 48 bytes add up to 0.
- **Image data:** lines are **flipped vertically and bit-reversed**, then compressed with **JBIG1**,
  an old fax-era image codec.
- **Status:** the printer does not report "page finished" over USB, so the app tracks progress on its own side.

### 3. Proving it before touching paper

1. A standalone C generator rebuilt the stream and compared it **byte for byte** with the official driver's output.
2. All 27 generated stripes were decoded with the reference **JBIG-KIT** library to confirm the images.
3. Only then was the stream sent to a real **Pantum P2518** (P2500 Series). The page came out.

### 4. Inside the app

```mermaid
flowchart LR
    A[PDF / photo] --> B[Android PdfRenderer<br/>600 dpi, strip by strip]
    B --> C[1-bit black and white<br/>threshold or halftone]
    C --> D[Flip + bit-reverse<br/>JBIG1 compress]
    D --> E[48-byte stripe headers<br/>+ PJL envelope]
    E --> F[USB bulk transfer<br/>over OTG]
    F --> G["🖨️ Pantum P2500 Series (tested: P2518)"]
```

The heavy work runs in a custom **Kotlin + C native module** (`modules/pantum-usb-host`).
It renders the page in 256-line strips so even large PDFs fit in phone memory,
then encodes and streams them to the printer over Android's USB host API.

No Pantum code or driver files are included in this repository.
The format was re-implemented from scratch only so the printer works with phones.

---

## 🛠️ Build from source

```bash
git clone https://github.com/RiteshDev99/pantum-mobile-print.git
cd pantum-mobile-print
npm install

# Generate the native Android project
npx expo prebuild --platform android

# Build and install on a connected phone
npx expo run:android

# Or build a standalone release APK
cd android && ./gradlew assembleRelease
```

You need Node.js, the Android SDK and NDK (for the JBIG native code), and a phone with USB debugging on.
The app talks to real USB hardware, so it cannot run in Expo Go or an emulator.

---

## 📂 Project layout

```
src/
  app/(tabs)/          Home, Printer, Print and Settings screens (Expo Router)
  components/          Tab bar, animated icons, print options, loaders
  hooks/               Printer connection, print history, shared files
modules/pantum-usb-host/
  android/…/PantumUsbHostModule.kt   USB transport, PDF rendering, stream builder
  android/src/main/cpp/              JBIG1 encoder (JBIG-KIT) + JNI bridge
plugins/withUsbHost.js  Adds the USB host feature to the Android manifest
docs/                   Architecture notes and screenshots
```

**Stack:** Expo SDK 58 · React Native · TypeScript · Expo Router · Reanimated · Kotlin · C (NDK)

---

## 📜 Third-party code

- **[JBIG-KIT](https://www.cl.cam.ac.uk/~mgk25/jbigkit/)** by Markus Kuhn, used for JBIG1 compression.
  It is licensed under the **GNU GPL v2 or later**. Its source is in `modules/pantum-usb-host/android/src/main/cpp/libjbig/`.

---

<div align="center">

*Pantum and P2500 Series are trademarks of their respective owner. This project is independent and unofficial.*

</div>
