# Pantum Mobile Application Architecture

## 1. Architectural Overview

The `pantum-mobile` application is a cross-platform mobile printing application built with React Native, Expo, and TypeScript. It is designed to enable direct document printing from mobile devices to Pantum laser printers (including P2200, P2500, P2600, M6500, M6600, and M6800 series) via both USB OTG and Wi-Fi/LAN connections.

The architecture strictly enforces separation of concerns across presentation, state management, transport layers, and protocol encoding.

```
┌─────────────────────────────────────────────────────────────┐
│                       Presentation Layer                    │
│   src/app/ (Expo Router Routes)                             │
│   src/components/ (common, printer, document)               │
└──────────────────────────────┬──────────────────────────────┘
                               │
┌──────────────────────────────▼──────────────────────────────┐
│                    Feature & State Layer                    │
│   src/features/ (printers, documents, settings)             │
│   src/hooks/ (usePrinterDiscovery, usePrintJob, etc.)       │
└──────────────┬──────────────────────────────┬───────────────┘
               │                              │
┌──────────────▼──────────────┐┌──────────────▼───────────────┐
│     Document Pipeline       ││      Pantum Protocol Engine  │
│  src/services/document/     ││   src/protocols/pantum/      │
│  - Rasterizer (PDF/Image)   ││   - PL / ACL Frame Generator │
│  - Monochrome 1-bpp Dither  ││   - JBIG1 Stripe Encoder     │
│  - Bit Inversion/Reversal   ││   - PJL Envelope Builder     │
└──────────────┬──────────────┘│   - Status Response Decoder  │
               │               └──────────────┬───────────────┘
               │                              │
               │   Monochrome Raster Data     │
               └──────────────►───────────────┘
                               │
                               │ Formatted Print Stream (.pl / ACL)
                               ▼
┌─────────────────────────────────────────────────────────────┐
│                    Transport Abstraction                    │
│   src/services/printer/ (PrinterManager, Common Interface)  │
└──────────────┬──────────────────────────────┬───────────────┘
               │                              │
┌──────────────▼──────────────┐┌──────────────▼───────────────┐
│        USB Transport        ││       Network Transport      │
│     src/services/usb/       ││     src/services/network/    │
│  - Android UsbManager       ││  - TCP Port 9100 / Raw Socket│
│  - Bulk OUT / Bulk IN       ││  - UDP Port 65002 Discovery  │
│  - USB Transfer Timeouts    ││  - mDNS / Bonjour Discovery  │
└─────────────────────────────┘└──────────────────────────────┘
```

---

## 2. Directory Responsibilities

### `src/app/`
- **Responsibility:** Expo Router file-based route definitions and navigation hierarchy.
- **Rules:**
  - Contains screens and layout files (`_layout.tsx`, `index.tsx`).
  - Must remain strictly declarative.
  - Must not directly call hardware or transport APIs.

### `src/components/`
- **Responsibility:** Reusable, presentational React components.
- **Subdirectories:**
  - `common/`: General UI widgets (buttons, badges, spinners, modal dialogs).
  - `printer/`: Printer UI components (printer status card, signal strength, USB connection badge, error banners).
  - `document/`: Document preview widgets (page carousel, thumbnail grid, print layout preview).
- **Rules:**
  - Must be stateless or rely only on local UI state.
  - Must communicate through props and callbacks.
  - No direct access to USB, TCP sockets, or file system internals.

### `src/features/`
- **Responsibility:** High-level application feature coordination, business logic, and UI-facing state machines.
- **Subdirectories:**
  - `printers/`: Printer discovery state, active printer selection, connection state machines (disconnected, connecting, ready, printing, error).
  - `documents/`: Document loading, page selection, orientation, copies, and print configuration.
  - `settings/`: User preferences, default paper sizes (A4/Letter), custom printer IP configurations.

### `src/services/`
- **Responsibility:** Hardware abstraction, transport implementations, and document rasterization services.
- **Subdirectories:**
  - `printer/`: Universal printer service providing a unified interface (`PrinterTransport`) that coordinates device discovery, status polling, and stream transmission.
  - `usb/`: USB OTG transport implementation. Manages USB permission requests, device attachment/detachment events, bulk endpoints, and chunked buffer writes.
  - `network/`: Network transport implementation. Manages raw TCP socket streaming (port 9100), mDNS/Bonjour discovery, and Pantum UDP broadcast polling (port 65002).
  - `document/`: File ingestion, PDF rendering, image processing, scaling, dithering to monochrome 1-bpp, and geometry formatting.

### `src/protocols/`
- **Responsibility:** Complete protocol framing, encoding, and decoding for Pantum printers.
- **Subdirectories:**
  - `pantum/`: Implementation of the Pantum PL / ACL printing pipeline:
    - PJL envelope generation (`@PJL ENTER LANGUAGE = PL\r\n\x00\x00`, `@PJL SET DENSITY`, `@PJL SET COPIES`, `@PJL SET PAPERTYPE`).
    - Setup frame construction (7 initial ACL setup frames: Init, Flags, StartPage, Resolution, Color, JBIG Params, Geometry).
    - 48-byte stripe header construction (`0x0B 0x30 0x1A`) strictly adhering to audited byte offsets.
    - Bit reversal table and JBIG1 stripe compression (QM-coded PSCD payloads).
    - One-byte two's-complement header checksum at offset `0x2F`.
    - Teardown frame construction (`0x0C 0x30 0x1A` and `@PJL EOJ`).
    - Status query and response parsing (`0x1B 0x23 0x23 0x50 0x54 0x4D 0x31` and 16-byte ACL status frames).

### `src/types/`
- **Responsibility:** Shared TypeScript interfaces, types, enums, and data models.
- **Contents:** Printer status enums, connection types, print job configuration, Pantum protocol headers, and transport contracts.

### `src/constants/`
- **Responsibility:** Immutable domain constants.
- **Contents:** Protocol magic bytes, default TCP/UDP ports (9100, 65002), paper geometry tables (A4, Letter), USB vendor/product IDs (Pantum VID `0x232B`), and timeout thresholds.

### `src/hooks/`
- **Responsibility:** Custom React hooks providing clean APIs for UI components to consume feature state and services.
- **Examples:** `usePrinterDiscovery`, `useActivePrinter`, `usePrintJob`, `usePrinterStatus`.

### `src/utils/`
- **Responsibility:** Pure, side-effect-free utility functions.
- **Contents:** Byte buffer manipulation, bit reversal tables, endianness converters, checksum calculators, and data formatting.

### `src/config/`
- **Responsibility:** Static configuration files, environment variables, default connection timeouts, and debugging flags.

---

## 3. Architectural Boundaries & Constraints

To prevent technical debt and ensure stability across Android and iOS platforms, all code must adhere to the following strict boundaries:

### Boundary 1: UI Components Must Never Access Hardware or Transports
- React components in `src/components/` and `src/app/` must **never** import `react-native-tcp-socket`, native USB modules, or protocol encoders.
- All hardware interactions flow through hooks (`src/hooks/`) that talk to feature controllers (`src/features/`), which interact with `src/services/`.

### Boundary 2: Strict Separation of USB and Network Transports
- USB transport (`src/services/usb/`) and Network transport (`src/services/network/`) must remain entirely independent modules.
- Both transports must implement a shared byte-stream transport interface (`PrinterTransport`):
  ```typescript
  export interface PrinterTransport {
    connect(target: string | number): Promise<void>;
    send(data: Uint8Array): Promise<void>;
    receive(timeoutMs?: number): Promise<Uint8Array>;
    disconnect(): Promise<void>;
    isConnected(): boolean;
  }
  ```
- Neither transport knows about the other, and neither contains protocol logic.

### Boundary 3: Printer Transport Must Be Separated from Protocol Encoding
- Transports are byte-agnostic pipelines. They do not parse PJL, inspect ACL frames, or understand JBIG.
- The Pantum protocol engine (`src/protocols/pantum/`) produces a raw `Uint8Array` print stream. It has no knowledge of how or where those bytes will be transmitted.

### Boundary 4: Document Rendering Must Remain Independent of Printer Transports
- Converting a PDF or image into a monochrome 1-bpp bitmap occurs entirely in `src/services/document/`.
- The rasterizer has zero knowledge of printer hardware, USB connections, or network sockets. It outputs pure raster geometry (width, height, dpi, and packed monochrome bytes).

### Boundary 5: Pantum Protocol Implementation Must Strictly Adhere to Verified Evidence
All protocol encoding in `src/protocols/pantum/` must strictly match the empirical findings established during native binary reverse engineering and software verification:

#### A. Audited 48-Byte Stripe Header (`0x0B 0x30 0x1A`)
Disassembly of `pt2500Filter` (`0x100004180` - `0x100004430`) establishes the exact 48-byte layout:
- `0x00..0x02`: Magic bytes `0x0B 0x30 0x1A` (`cmdRasterStripe`, header length 48 bytes).
- `0x03`: Channel / Plane (`0x00` = Monochrome plane).
- `0x05`: Compression method (`0x01` = JBIG1).
- `0x07..0x0A`: Line width in pixels (Little-Endian uint32, e.g. `0x00001280` = 4736 px = 592 BPL).
- `0x0B..0x0E`: Stripe height in scanlines (Little-Endian uint32, e.g. 256 lines for stripes 0–25; 124 lines for stripe 26 on A4).
- `0x0F..0x12`: Duplicate stripe height (Little-Endian uint32, identical mirror of `0x0B..0x0E`).
- `0x13..0x16`: Hardware coordinate / ASIC stripe capacity constant (`00 00 03 58`).
- `0x17..0x1A`: **Compressed JBIG payload length** in bytes (Little-Endian uint32). *(Note: Offsets 0x17 and 0x1B do not contain mode flags; both contain compressed payload length).*
- `0x1B..0x1E`: **Duplicate compressed JBIG payload length** (Little-Endian uint32, exact duplicate of `0x17..0x1A`).
- `0x1F..0x23`: Fixed zero padding / alignment bytes (`0x00`).
- `0x24..0x26`: Sequential stripe index (Little-Endian 24-bit integer, 0-based: `0x00` to `0x1A`).
- `0x27`: Structural stripe marker byte (`0x03`).
- `0x28..0x2E`: Trailing zero padding (7 bytes of `0x00`).
- `0x2F`: **One-byte two's-complement checksum** calculated as `(-sum(bytes 0..46)) & 0xFF`. *(The sum of all 48 header bytes modulo 256 equals 0. There is no 3-byte checksum in the stripe header).*

#### B. Bit Reversal & JBIG1 Compression
- Input raster lines are normalized (cropped to 592 bytes / 4736 pixels at 600 DPI).
- Image lines undergo vertical flip and horizontal bit reversal before compression.
- Payloads are compressed using ITU-T T.82 JBIG1 QM-coding, producing valid PSCD streams terminated with `0xFF 0x02`.

#### C. PJL Envelope Boundaries
- Print jobs use `@PJL ENTER LANGUAGE = PL\r\n\x00\x00` followed by setup frames.
- Diagnostics and Wi-Fi configuration use `@PJL ENTER LANGUAGE = ACL`.
- Clean job termination requires `@PJL EOJ\r\n` with standard PJL reset escapes (`\x1B%-12345X`).

---

## 4. Verification Evidence & Grounding Matrix

To maintain rigorous technical integrity, protocol assumptions are strictly categorized:

| Category | Definition | Components / Claims in this Category |
|---|---|---|
| **Statically Verified** | Confirmed directly through native disassembly, symbols, or decompilation of `pt2500Filter`, `WifiConfig.app`, `PtRender.dll`, or PPDs. | - 48-byte stripe header offset map (`pt2500Filter` `0x100004180-0x100004430`)<br>- Duplicate payload length at `0x17..0x1A` and `0x1B..0x1E`<br>- One-byte two's-complement checksum at `0x2F`<br>- Print stream entry language `@PJL ENTER LANGUAGE = PL\r\n\x00\x00`<br>- Wi-Fi setup language `@PJL ENTER LANGUAGE = ACL`<br>- 592-byte (4736 px) line normalization<br>- 16-byte ACL status response buffer format |
| **Software Experimentally Verified** | Validated by independent software generation, bytecode compilation, or decoding using open-source engines (`libjbig`). | - Standalone C stream generation matching official filter output<br>- Successful decoding of all 27 generated JBIG stripes with `libjbig.a`<br>- Initial 7 ACL setup frames byte-for-byte matching official output |
| **Hardware-Unverified Assumptions** | Technical aspects that cannot be validated in software alone and require a physically connected Pantum printer. | - Physical paper movement and fuser feeding<br>- Live mechanical error status bitmasks (paper jam, cover open, toner low)<br>- Real-time USB bulk-in latency and endpoint buffer timeouts under physical load |
