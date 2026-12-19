import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Image,
  useWindowDimensions,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { ResultToast } from '../../components/common/ResultToast';
import { PrintOptionsCard, SoonBadge, type PrintQuality } from '../../components/print/PrintOptionsCard';
import { PreparingLoader } from '../../components/print/PreparingLoader';
import { DisconnectedArt } from '../../components/print/DisconnectedArt';
import { BlurTargetView, BlurView } from 'expo-blur';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { PassportCard, PASSPORT_SIZES, type PassportSizeKey } from '../../components/print/PassportCard';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import {
  getPdfMetadata,
  convertImageToPdf,
  makePassportSheet,
  renderPdfPageThumbnail,
  clearPdfThumbnails,
  renderPdfPageToMonochrome,
  compressRasterToJbigStripes,
  assemblePrintStream,
  cleanupTemporaryRasterFiles,
  transmitPrintJob,
  cancelPrintJob,
  validatePrintJobPreflight,
  getConnectedUsbDevices,
  hasUsbPermission,
  requestUsbPermission,
  type PdfMetadataResult,
  type PrintScaleMode,
  type PrintTransmissionResult,
} from '../../../modules/pantum-usb-host/src';
import { PANTUM_VID, PANTUM_P2500_PID, usePrinterConnection } from '../../hooks/usePrinterConnection';
import { getAppSettings } from '../../hooks/useAppSettings';
import { recordPrint } from '../../hooks/usePrintHistory';
import { useTabBarSpace } from '../../components/common/CustomTabBar';
import { PrinterHero, HERO_OVERLAP } from '../../components/common/PrinterHero';
import { AppIcon } from '../../components/common/AppIcon';

/**
 * The P2500 does not report when a page has left the printer: tested on the real
 * printer, its status replies stay the same before, during and after printing.
 * So after the job is sent we show "Printing on paper" for an estimated time.
 * Pantum P2500: first page out ≈ 7.8 s from ready, then ~22 pages per minute.
 */
const FIRST_PAGE_ESTIMATE_MS = 12000;
const NEXT_PAGE_ESTIMATE_MS = 3000;

const GRID_COLUMNS = 3;
const GRID_GAP = 12;
const SCREEN_PADDING = 16;
/** Room kept under the content for the floating print dock. */
const DOCK_SPACE = 88;

/** Second line under the loader, per step. */
const BUSY_HINTS: Record<string, string> = {
  'Opening your PDF': 'Reading the pages',
  'Preparing your photo': 'Turning it into a printable page',
  'Making passport sheet': 'Placing your photos on A4',
};

const SCALE_OPTIONS: { key: PrintScaleMode; title: string; desc: string }[] = [
  {
    key: 'fit',
    title: 'Fit to paper',
    desc: 'Whole page fits on A4, shape kept',
  },
  {
    key: 'actual',
    title: 'Actual size',
    desc: 'Prints at 100%, edges may be cut',
  },
];

type PrintState = 'idle' | 'printing' | 'done' | 'error' | 'cancelled';
type Phase = 'connect' | 'prepare' | 'send' | 'paper';

type DocKind = 'pdf' | 'photo' | 'passport';

interface Progress {
  phase: Phase;
  /** 0-based position in the list of selected pages */
  current: number;
  total: number;
  /** 1-based page number in the PDF */
  pageNumber: number;
  /** 1-based copy being printed, and how many copies in all */
  copy: number;
  copies: number;
}

/** Error with a message that is safe to show to the user as-is. */
class PrintError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Wall-clock time; only called from event handlers and timers, never during render. */
const currentTime = () => Date.now();

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

/** "1, 3, 5-7" from sorted 0-based indexes. */
function describePages(indexes: number[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < indexes.length) {
    let j = i;
    while (j + 1 < indexes.length && indexes[j + 1] === indexes[j] + 1) j++;
    parts.push(
      j - i >= 2
        ? `${indexes[i] + 1}-${indexes[j] + 1}`
        : indexes
            .slice(i, j + 1)
            .map((n) => n + 1)
            .join(', '),
    );
    i = j + 1;
  }
  return parts.join(', ');
}

/** Finds the USB printer and makes sure we have permission to use it. Returns its deviceId. */
async function connectToPrinter(): Promise<number> {
  const devices = await getConnectedUsbDevices();
  const printer = devices.find((d) => d.vendorId === PANTUM_VID && d.productId === PANTUM_P2500_PID);
  if (!printer) {
    throw new PrintError(
      'Printer not found. Connect the Pantum printer to this phone with the USB OTG cable and turn it on.',
    );
  }
  if (!(await hasUsbPermission(printer.deviceId))) {
    const perm = await requestUsbPermission(printer.deviceId);
    if (!perm.granted) {
      throw new PrintError('USB permission was denied. Tap Print again and allow access to the printer.');
    }
  }
  return printer.deviceId;
}

/** Renders, compresses, builds and sends one PDF page as its own print job. */
async function printOnePage(
  deviceId: number,
  fileUri: string,
  pageIndex: number,
  jobTitle: string,
  scaleMode: PrintScaleMode,
  quality: PrintQuality,
  onSending: () => void,
): Promise<PrintTransmissionResult> {
  const raster = await renderPdfPageToMonochrome(
    fileUri,
    pageIndex,
    quality === 'photo' ? 'photo' : 'threshold',
    scaleMode,
  );
  if (!raster.success || !raster.outputFilePath) {
    throw new PrintError(`Page ${pageIndex + 1}: ${raster.error || 'could not prepare the page.'}`);
  }
  const jbig = await compressRasterToJbigStripes(raster.outputFilePath, true);
  if (!jbig.success || !jbig.outputSpoolPath) {
    throw new PrintError(`Page ${pageIndex + 1}: ${jbig.error || 'could not compress the page.'}`);
  }
  const stream = await assemblePrintStream(jbig.outputSpoolPath, jobTitle);
  if (!stream.success || !stream.outputStreamPath) {
    throw new PrintError(`Page ${pageIndex + 1}: ${stream.error || 'could not build the print job.'}`);
  }
  const preflight = await validatePrintJobPreflight(deviceId, stream.outputStreamPath);
  if (!preflight.valid) {
    throw new PrintError(`Page ${pageIndex + 1}: ${preflight.error || 'the print job failed its safety check.'}`);
  }

  onSending();
  const transmission = await transmitPrintJob(deviceId, stream.outputStreamPath, 4096, 5000);
  // Free the ~4 MB raster and spool files of this page before the next one.
  await cleanupTemporaryRasterFiles().catch(() => false);
  return transmission;
}

export default function DocumentsScreen() {
  const { pick, sharedUri, sharedName, sharedSize } = useLocalSearchParams<{
    pick?: string;
    sharedUri?: string;
    sharedName?: string;
    sharedSize?: string;
  }>();
  const { width: screenWidth } = useWindowDimensions();
  const {
    status: printerStatus,
    isRequesting: isRequestingAccess,
    requestPermission,
    refresh: refreshPrinter,
  } = usePrinterConnection();
  // Files are only picked once the printer is plugged in and allowed.
  const printerReady = printerStatus === 'ready';
  const tabBarSpace = useTabBarSpace();
  const tileWidth = (screenWidth - SCREEN_PADDING * 2 - GRID_GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS;

  const [selectedAsset, setSelectedAsset] = useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const [pdfMetadata, setPdfMetadata] = useState<PdfMetadataResult | null>(null);
  const [isInspecting, setIsInspecting] = useState(false);
  // Shown over the screen while a picked file is turned into pages.
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const blurTargetRef = useRef<React.ComponentRef<typeof View>>(null);
  const [thumbnails, setThumbnails] = useState<Record<number, string | null>>({});
  const [selectedPages, setSelectedPages] = useState<boolean[]>([]);
  const [scaleMode, setScaleMode] = useState<PrintScaleMode>(() => getAppSettings().defaultScale);
  const [copies, setCopies] = useState(1);
  const [docKind, setDocKind] = useState<DocKind>('pdf');
  // Passport sheet: the cropped photo it is built from, and its layout.
  const [passportSrc, setPassportSrc] = useState<{
    uri: string;
    name: string;
  } | null>(null);
  const [passportSize, setPassportSize] = useState<PassportSizeKey>('35x45');
  const [passportCount, setPassportCount] = useState(8);
  const [passportMax, setPassportMax] = useState(25);
  const [passportBusy, setPassportBusy] = useState(false);
  const [quality, setQuality] = useState<PrintQuality>('text');

  const [printState, setPrintState] = useState<PrintState>('idle');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [printedCount, setPrintedCount] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastOpen, setToastOpen] = useState(false);
  const closeToast = useCallback(() => setToastOpen(false), []);
  const [paperWait, setPaperWait] = useState<{
    start: number;
    duration: number;
  } | null>(null);
  const [now, setNow] = useState(0);

  const pickerOpenRef = useRef(false);
  const thumbLoadIdRef = useRef(0);
  const cancelRequestedRef = useRef(false);

  const isPrinting = printState === 'printing';
  const pageCount = pdfMetadata?.pageCount ?? 0;
  const selectedIndexes = selectedPages.flatMap((sel, i) => (sel ? [i] : []));

  // Ticks the "Printing on paper" progress bar.
  useEffect(() => {
    if (paperWait === null) return;
    const id = setInterval(() => setNow(currentTime()), 200);
    return () => clearInterval(id);
  }, [paperWait]);

  /** Renders page previews one after another; stops if another PDF is chosen meanwhile. */
  const loadThumbnails = async (fileUri: string, count: number) => {
    const loadId = ++thumbLoadIdRef.current;
    for (let i = 0; i < count; i++) {
      const res = await renderPdfPageThumbnail(fileUri, i, 300);
      if (thumbLoadIdRef.current !== loadId) return;
      setThumbnails((prev) => ({
        ...prev,
        [i]: res.success && res.uri ? res.uri : null,
      }));
    }
  };

  const resetJob = () => {
    setPrintState('idle');
    setProgress(null);
    setErrorMessage(null);
    setPrintedCount(0);
    setToastOpen(false);
  };

  /** Shows a PDF (picked or shared) with its pages, ready to print. */
  const openAsset = async (asset: DocumentPicker.DocumentPickerAsset, kind: DocKind = 'pdf') => {
    try {
      setDocKind(kind);
      // Photos need grey shades; documents print sharper as plain black and white.
      setQuality(kind === 'pdf' ? 'text' : 'photo');
      thumbLoadIdRef.current++;
      await clearPdfThumbnails();
      setSelectedAsset(asset);
      setPdfMetadata(null);
      setThumbnails({});
      setSelectedPages([]);
      setCopies(1);
      resetJob();
      setIsInspecting(true);

      const meta = await getPdfMetadata(asset.uri);
      if (meta.success) {
        setPdfMetadata(meta);
        const prefs = getAppSettings();
        // A photo or passport sheet is one page: always selected.
        setSelectedPages(new Array(meta.pageCount).fill(kind === 'pdf' ? prefs.selectAllPages : true));
        // Passport photos must print at their exact size in mm.
        setScaleMode(kind === 'passport' ? 'actual' : prefs.defaultScale);
        loadThumbnails(asset.uri, meta.pageCount);
      } else {
        setErrorMessage(meta.error || 'Could not read this PDF.');
        setToastOpen(true);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not open the document.');
      setToastOpen(true);
    } finally {
      setIsInspecting(false);
    }
  };

  const handleSelectPdf = async () => {
    if (pickerOpenRef.current || isPrinting || !printerReady) return;
    pickerOpenRef.current = true;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/pdf',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }
      setBusyLabel('Opening your PDF');
      await openAsset(result.assets[0]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not open the document.');
      setToastOpen(true);
    } finally {
      setBusyLabel(null);
      pickerOpenRef.current = false;
    }
  };

  /** Picks a photo from the gallery, turns it into a one-page PDF and opens it. */
  const handleSelectPhoto = async () => {
    if (pickerOpenRef.current || isPrinting || !printerReady) return;
    pickerOpenRef.current = true;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) return;
      const photo = result.assets[0];
      setBusyLabel('Preparing your photo');
      setIsInspecting(true);
      const pdf = await convertImageToPdf(photo.uri, photo.fileName);
      if (!pdf.success) {
        setIsInspecting(false);
        setErrorMessage(pdf.error);
        setToastOpen(true);
        return;
      }
      await openAsset(
        {
          uri: pdf.uri,
          name: photo.fileName || pdf.name,
          size: photo.fileSize ?? pdf.size,
          mimeType: 'application/pdf',
          lastModified: currentTime(),
        } as DocumentPicker.DocumentPickerAsset,
        'photo',
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not open the photo.');
      setToastOpen(true);
    } finally {
      setBusyLabel(null);
      pickerOpenRef.current = false;
    }
  };

  /** Builds the A4 passport sheet from the cropped photo and shows it. */
  const buildPassport = async (src: { uri: string; name: string }, sizeKey: PassportSizeKey, count: number) => {
    setPassportBusy(true);
    try {
      const info = PASSPORT_SIZES[sizeKey];
      const res = await makePassportSheet(src.uri, info.w, info.h, count, src.name);
      if (!res.success) {
        setErrorMessage(res.error);
        setToastOpen(true);
        return;
      }
      setPassportMax(res.maxCount);
      setPassportCount(res.placed);
      await openAsset(
        {
          uri: res.uri,
          name: res.name,
          size: res.size,
          mimeType: 'application/pdf',
          lastModified: currentTime(),
        } as DocumentPicker.DocumentPickerAsset,
        'passport',
      );
    } finally {
      setPassportBusy(false);
    }
  };

  /** Picks a photo and lets the user crop the face to the passport shape. */
  const handleSelectPassport = async (sizeKey: PassportSizeKey = passportSize) => {
    if (pickerOpenRef.current || isPrinting || !printerReady) return;
    pickerOpenRef.current = true;
    try {
      const info = PASSPORT_SIZES[sizeKey];
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [info.w, info.h],
        quality: 1,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) return;
      const photo = result.assets[0];
      const src = { uri: photo.uri, name: photo.fileName || 'Photo' };
      setPassportSrc(src);
      setPassportSize(sizeKey);
      setBusyLabel('Making passport sheet');
      await buildPassport(src, sizeKey, passportCount);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not open the photo.');
      setToastOpen(true);
    } finally {
      setBusyLabel(null);
      pickerOpenRef.current = false;
    }
  };

  // Shared from WhatsApp, Files, Gmail...: open it. While printing, wait until it ends.
  useEffect(() => {
    if (!sharedUri || isPrinting || !printerReady) return;
    router.setParams({
      sharedUri: undefined,
      sharedName: undefined,
      sharedSize: undefined,
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBusyLabel('Opening your PDF');
    openAsset({
      uri: sharedUri,
      name: sharedName || 'Shared document.pdf',
      size: sharedSize ? Number(sharedSize) : undefined,
      mimeType: 'application/pdf',
      lastModified: currentTime(),
    } as DocumentPicker.DocumentPickerAsset).finally(() => setBusyLabel(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedUri, isPrinting, printerReady]);

  // Coming from Home → "Print Document": open the file picker straight away.
  useEffect(() => {
    if (pick === '1' || pick === 'photo') {
      // Still looking for the printer: wait. Not there: drop it and show how to connect.
      if (printerStatus === 'checking') return;
      router.setParams({ pick: undefined });
      if (!printerReady) return;
      // Only opens the system picker here; state changes happen after it resolves.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (pick === 'photo') handleSelectPhoto();
      else handleSelectPdf();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick, printerStatus]);

  const handleClearDocument = async () => {
    thumbLoadIdRef.current++;
    setPassportSrc(null);
    setSelectedAsset(null);
    setPdfMetadata(null);
    setThumbnails({});
    setSelectedPages([]);
    resetJob();
    await clearPdfThumbnails();
    await cleanupTemporaryRasterFiles().catch(() => false);
  };

  const togglePage = (index: number) => {
    if (isPrinting) return;
    setSelectedPages((prev) => prev.map((v, i) => (i === index ? !v : v)));
    if (printState !== 'idle') resetJob();
  };

  const setAllPages = (value: boolean) => {
    if (isPrinting) return;
    setSelectedPages(new Array(pageCount).fill(value));
    if (printState !== 'idle') resetJob();
  };

  const handlePrint = async () => {
    if (!selectedAsset || isPrinting || selectedIndexes.length === 0 || !printerReady) return;
    // Copies come out as full sets: 1,2,3, 1,2,3 ...
    const sets = Math.max(1, copies);
    const jobs = Array.from({ length: sets }, (_, c) =>
      selectedIndexes.map((pageIndex) => ({ pageIndex, copy: c + 1 })),
    ).flat();
    const total = jobs.length;

    cancelRequestedRef.current = false;
    setPrintState('printing');
    setErrorMessage(null);
    setPrintedCount(0);
    setToastOpen(false);

    let sent = 0;
    let recorded = false;
    try {
      await cleanupTemporaryRasterFiles().catch(() => false);

      setProgress({
        phase: 'connect',
        current: 0,
        total,
        pageNumber: jobs[0].pageIndex + 1,
        copy: 1,
        copies: sets,
      });
      const deviceId = await connectToPrinter();

      for (let i = 0; i < total; i++) {
        if (cancelRequestedRef.current) break;
        const { pageIndex, copy } = jobs[i];
        setProgress({
          phase: 'prepare',
          current: i,
          total,
          pageNumber: pageIndex + 1,
          copy,
          copies: sets,
        });
        const transmission = await printOnePage(
          deviceId,
          selectedAsset.uri,
          pageIndex,
          selectedAsset.name || 'PantumMobile',
          scaleMode,
          quality,
          () =>
            setProgress({
              phase: 'send',
              current: i,
              total,
              pageNumber: pageIndex + 1,
              copy,
              copies: sets,
            }),
        );
        if (transmission.cancelled) break;
        if (!transmission.success) {
          throw new PrintError(`Page ${pageIndex + 1}: ${transmission.error || 'sending to the printer failed.'}`);
        }
        sent++;
        setPrintedCount(sent);
      }

      // Pages that reached the printer count as printed, even if the job stopped early.
      recordPrint(sent, total);
      recorded = true;

      if (sent > 0) {
        // Pages are now printing; wait the estimated time for the last one to come out.
        const duration = FIRST_PAGE_ESTIMATE_MS + NEXT_PAGE_ESTIMATE_MS * (sent - 1);
        setProgress({
          phase: 'paper',
          current: sent - 1,
          total,
          pageNumber: jobs[sent - 1].pageIndex + 1,
          copy: jobs[sent - 1].copy,
          copies: sets,
        });
        const start = currentTime();
        setNow(start);
        setPaperWait({ start, duration });
        await sleep(duration);
      }

      if (sent < total) {
        setPrintState('cancelled');
        setErrorMessage(
          sent === 0
            ? 'Printing was cancelled. Nothing was sent.'
            : `Printing was cancelled after ${sent} of ${total} pages.`,
        );
        setToastOpen(true);
      } else {
        // No "printed" message: the printer cannot tell us when the paper is out.
        setPrintState('done');
      }
    } catch (err) {
      setPrintState('error');
      const msg =
        err instanceof PrintError
          ? err.message
          : `Printing failed: ${err instanceof Error ? err.message : String(err)}`;
      setErrorMessage(sent > 0 ? `${msg}\n${sent} of ${total} pages were sent before the error.` : msg);
      setToastOpen(true);
    } finally {
      if (!recorded) recordPrint(sent, total);
      setPaperWait(null);
      setProgress(null);
    }
  };

  const handleCancelPrint = async () => {
    cancelRequestedRef.current = true;
    try {
      await cancelPrintJob();
    } catch {}
  };

  const progressText = (() => {
    if (!progress) return '';
    const of = progress.total > 1 ? ` (${progress.current + 1} of ${progress.total})` : '';
    const copyNote = progress.copies > 1 ? `, copy ${progress.copy}` : '';
    switch (progress.phase) {
      case 'connect':
        return 'Connecting to printer...';
      case 'prepare':
        return `Preparing page ${progress.pageNumber}${copyNote}${of}...`;
      case 'send':
        return `Sending page ${progress.pageNumber}${copyNote}${of}...`;
      case 'paper':
        return printedCount > 1
          ? 'Your pages are coming out of the printer...'
          : 'Your page is coming out of the printer...';
    }
  })();

  const progressFraction = (() => {
    if (!progress) return 0;
    if (progress.phase === 'paper' && paperWait) {
      return Math.min(1, Math.max(0, (now - paperWait.start) / paperWait.duration));
    }
    const perPage = progress.phase === 'send' ? 0.6 : progress.phase === 'prepare' ? 0.1 : 0;
    return (progress.current + perPage) / Math.max(1, progress.total);
  })();

  const printLabel =
    selectedIndexes.length === 0
      ? 'Select pages to print'
      : selectedIndexes.length === 1
        ? `Print page ${selectedIndexes[0] + 1}`
        : selectedIndexes.length === pageCount
          ? `Print all ${pageCount} pages`
          : `Print ${selectedIndexes.length} pages`;
  const printButtonText = copies > 1 && selectedIndexes.length > 0 ? `${printLabel} × ${copies}` : printLabel;

  const scaleTitle = SCALE_OPTIONS.find((o) => o.key === scaleMode)?.title ?? '';

  return (
    <View style={styles.screen}>
      <BlurTargetView ref={blurTargetRef} style={styles.blurTarget}>
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: tabBarSpace + (pdfMetadata ? DOCK_SPACE : 0) },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <PrinterHero status={printerStatus} onPress={() => router.push('/printer')} />

          {/* No printer yet: show how to connect instead of file choices */}
          {!selectedAsset && !printerReady ? (
            <View style={[styles.card, styles.connectCard]}>
              {printerStatus === 'not-connected' ? (
                <DisconnectedArt />
              ) : (
                <View
                  style={[
                    styles.connectBadge,
                    printerStatus === 'needs-permission' && styles.connectBadgeKey,
                    printerStatus === 'checking' && styles.connectBadgeChecking,
                  ]}
                >
                  {printerStatus === 'checking' ? (
                    <ActivityIndicator size="small" color="#14161C" />
                  ) : (
                    <Ionicons
                      name={printerStatus === 'needs-permission' ? 'key-outline' : 'unlink'}
                      size={26}
                      color={printerStatus === 'needs-permission' ? '#B45309' : '#E53935'}
                    />
                  )}
                </View>
              )}
              <Text style={styles.connectTitle}>
                {printerStatus === 'checking'
                  ? 'Looking for your printer'
                  : printerStatus === 'needs-permission'
                    ? 'Allow access to the printer'
                    : 'Connect your printer first'}
              </Text>
              <Text style={styles.connectDesc}>
                {printerStatus === 'checking'
                  ? 'Just a second…'
                  : printerStatus === 'needs-permission'
                    ? 'The Pantum is plugged in. Allow USB access once and you are ready to print.'
                    : 'Files can be picked once the Pantum is plugged in, so nothing gets stuck halfway.'}
              </Text>

              {printerStatus === 'not-connected' ? (
                <View style={styles.connectSteps}>
                  {[
                    { icon: 'power' as const, text: 'Turn the printer on' },
                    { icon: 'git-branch-outline' as const, text: 'Plug it into this phone with an OTG cable' },
                    { icon: 'checkmark-circle-outline' as const, text: 'Tap OK when Android asks to open Pantum' },
                  ].map((step, i) => (
                    <View key={step.text} style={styles.connectStep}>
                      <View style={styles.connectStepNum}>
                        <Text style={styles.connectStepNumText}>{i + 1}</Text>
                      </View>
                      <Text style={styles.connectStepText}>{step.text}</Text>
                      <Ionicons name={step.icon} size={18} color="#9CA3AF" />
                    </View>
                  ))}
                </View>
              ) : null}

              {printerStatus === 'needs-permission' ? (
                <TouchableOpacity
                  style={[styles.connectButton, isRequestingAccess && styles.connectButtonBusy]}
                  activeOpacity={0.85}
                  onPress={requestPermission}
                  disabled={isRequestingAccess}
                >
                  {isRequestingAccess ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons name="key-outline" size={18} color="#FFFFFF" />
                  )}
                  <Text style={styles.connectButtonText}>Allow access</Text>
                </TouchableOpacity>
              ) : printerStatus === 'not-connected' ? (
                <TouchableOpacity style={styles.connectButton} activeOpacity={0.85} onPress={refreshPrinter}>
                  <Ionicons name="refresh" size={18} color="#FFFFFF" />
                  <Text style={styles.connectButtonText}>Check again</Text>
                </TouchableOpacity>
              ) : null}
              {printerStatus !== 'checking' ? (
                <TouchableOpacity
                  style={styles.connectLink}
                  activeOpacity={0.7}
                  onPress={() => router.push('/printer')}
                >
                  <Text style={styles.connectLinkText}>Printer help</Text>
                  <Ionicons name="chevron-forward" size={14} color="#6B7280" />
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {/* Empty state */}
          {!selectedAsset && printerReady ? (
            <View style={styles.startWrap}>
              <View style={[styles.card, styles.startCard]}>
                <View style={styles.startTag}>
                  <View style={styles.startTagDot} />
                  <Text style={styles.startTagText}>NEW PRINT</Text>
                </View>
                <Text style={styles.startTitle}>What are we printing?</Text>
                <Text style={styles.startDesc}>Pick a file, choose pages and copies, print in one tap.</Text>

                {/* Main choice: PDF */}
                <TouchableOpacity style={styles.pdfHero} activeOpacity={0.88} onPress={handleSelectPdf}>
                  <View style={styles.pdfHeroGlow} />
                  <View style={styles.pdfHeroText}>
                    <Text style={styles.pdfHeroLabel}>PDF DOCUMENT</Text>
                    <Text style={styles.pdfHeroTitle}>Print a PDF</Text>
                    <Text style={styles.pdfHeroDesc}>Bills, forms, notes, tickets</Text>
                    <View style={styles.pdfHeroButton}>
                      <Text style={styles.pdfHeroButtonText}>Choose PDF</Text>
                      <Ionicons name="arrow-forward" size={16} color="#14161C" />
                    </View>
                  </View>
                  <View style={styles.paperStack}>
                    <View style={[styles.paper, styles.paperBack]} />
                    <View style={[styles.paper, styles.paperFront]}>
                      <View style={[styles.paperLine, styles.paperLineShort]} />
                      <View style={styles.paperLine} />
                      <View style={styles.paperLine} />
                      <View style={[styles.paperLine, styles.paperLineMid]} />
                      <View style={styles.pdfTag}>
                        <Text style={styles.pdfTagText}>PDF</Text>
                      </View>
                    </View>
                  </View>
                </TouchableOpacity>
              </View>

              {/* Other kinds of prints */}
              <View style={[styles.card, styles.waysCard]}>
                <Text style={styles.startSection}>MORE WAYS TO PRINT</Text>
                <TouchableOpacity style={styles.wayRow} activeOpacity={0.8} onPress={handleSelectPhoto}>
                  <View style={styles.wayIcon}>
                    <Ionicons name="image-outline" size={20} color="#14161C" />
                  </View>
                  <View style={styles.wayText}>
                    <Text style={styles.wayTitle}>Photo</Text>
                    <Text style={styles.wayDesc}>Any picture from your gallery</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
                </TouchableOpacity>
                <View style={styles.wayDivider} />
                <TouchableOpacity style={styles.wayRow} activeOpacity={0.8} onPress={() => handleSelectPassport()}>
                  <View style={styles.wayIcon}>
                    <Ionicons name="person-outline" size={20} color="#14161C" />
                  </View>
                  <View style={styles.wayText}>
                    <Text style={styles.wayTitle}>Passport photos</Text>
                    <Text style={styles.wayDesc}>A4 sheet with cut lines</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
                </TouchableOpacity>
                <View style={styles.wayDivider} />
                <View style={[styles.wayRow, styles.wayRowOff]}>
                  <View style={styles.wayIcon}>
                    <Ionicons name="scan-outline" size={20} color="#14161C" />
                  </View>
                  <View style={styles.wayText}>
                    <View style={styles.wayTitleRow}>
                      <Text style={styles.wayTitle}>Scan</Text>
                      <SoonBadge />
                    </View>
                    <Text style={styles.wayDesc}>Paper to print with the camera</Text>
                  </View>
                </View>
              </View>
            </View>
          ) : null}

          {selectedAsset ? (
            <>
              {/* Document */}
              <View style={[styles.card, styles.docCard]}>
                <View style={styles.docRow}>
                  <View style={styles.docPreview}>
                    {thumbnails[0] ? (
                      <Image source={{ uri: thumbnails[0] }} style={styles.docPreviewImage} resizeMode="cover" />
                    ) : (
                      <View style={styles.docPreviewLines}>
                        <View style={[styles.paperLine, styles.paperLineShort]} />
                        <View style={styles.paperLine} />
                        <View style={styles.paperLine} />
                        <View style={[styles.paperLine, styles.paperLineMid]} />
                      </View>
                    )}
                    <View style={styles.docPdfTag}>
                      <Text style={styles.pdfTagText}>{docKind === 'pdf' ? 'PDF' : 'PHOTO'}</Text>
                    </View>
                  </View>
                  <View style={styles.docInfoCol}>
                    <Text style={styles.docTitle} numberOfLines={2}>
                      {selectedAsset.name}
                    </Text>
                    <View style={styles.docChips}>
                      <View style={styles.docChip}>
                        <Ionicons name="documents-outline" size={12} color="#4B5563" />
                        <Text style={styles.docChipText}>
                          {isInspecting
                            ? 'Reading…'
                            : pdfMetadata
                              ? `${pageCount} page${pageCount > 1 ? 's' : ''}`
                              : '—'}
                        </Text>
                      </View>
                      <View style={styles.docChip}>
                        <Ionicons name="server-outline" size={12} color="#4B5563" />
                        <Text style={styles.docChipText}>
                          {formatBytes(selectedAsset.size ?? pdfMetadata?.fileSizeBytes)}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
                {!isPrinting ? (
                  <View style={styles.docActionsRow}>
                    <TouchableOpacity
                      style={styles.docAction}
                      activeOpacity={0.8}
                      onPress={
                        docKind === 'passport'
                          ? () => handleSelectPassport()
                          : docKind === 'photo'
                            ? handleSelectPhoto
                            : handleSelectPdf
                      }
                    >
                      <Ionicons name="swap-horizontal" size={16} color="#14161C" />
                      <Text style={styles.docActionText}>{docKind === 'pdf' ? 'Change PDF' : 'Change photo'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.docAction, styles.docActionDanger]}
                      activeOpacity={0.8}
                      onPress={handleClearDocument}
                    >
                      <Ionicons name="trash-outline" size={16} color="#DC2626" />
                      <Text style={[styles.docActionText, styles.docActionDangerText]}>Remove</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>

              {/* Pages */}
              {pdfMetadata ? (
                <>
                  <View style={styles.sectionHeaderRow}>
                    <View style={styles.sectionHeaderText}>
                      <Text style={styles.sectionHeading}>Pages</Text>
                      <Text style={styles.sectionSub} numberOfLines={2}>
                        {selectedIndexes.length === 0
                          ? 'Tap pages to select them'
                          : `${selectedIndexes.length} of ${pageCount} selected${
                              selectedIndexes.length < pageCount ? ` • ${describePages(selectedIndexes)}` : ''
                            }`}
                      </Text>
                    </View>
                    {pageCount > 1 ? (
                      <View style={styles.segment}>
                        <TouchableOpacity
                          style={[styles.segmentItem, selectedIndexes.length === pageCount && styles.segmentItemActive]}
                          onPress={() => setAllPages(true)}
                          disabled={isPrinting}
                        >
                          <Text
                            style={[
                              styles.segmentText,
                              selectedIndexes.length === pageCount && styles.segmentTextActive,
                            ]}
                          >
                            All
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.segmentItem, selectedIndexes.length === 0 && styles.segmentItemActive]}
                          onPress={() => setAllPages(false)}
                          disabled={isPrinting}
                        >
                          <Text style={[styles.segmentText, selectedIndexes.length === 0 && styles.segmentTextActive]}>
                            None
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ) : null}
                  </View>

                  <View style={[styles.typePages, styles.altTileDisabled]}>
                    <Ionicons name="keypad-outline" size={16} color="#6B7280" />
                    <Text style={styles.typePagesText}>Type pages, e.g. 1-5, 8</Text>
                    <SoonBadge />
                  </View>

                  <View style={[styles.grid, pageCount < GRID_COLUMNS && styles.gridCentered]}>
                    {Array.from({ length: pageCount }, (_, i) => {
                      const selected = selectedPages[i];
                      const thumbUri = thumbnails[i];
                      return (
                        <TouchableOpacity
                          key={i}
                          activeOpacity={0.8}
                          onPress={() => togglePage(i)}
                          style={{ width: tileWidth }}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: selected }}
                          accessibilityLabel={`Page ${i + 1}`}
                        >
                          <View
                            style={[
                              styles.pageFrame,
                              { height: tileWidth * 1.414 },
                              selected ? styles.pageFrameSelected : styles.pageFrameUnselected,
                            ]}
                          >
                            {thumbUri ? (
                              <Image
                                source={{ uri: thumbUri }}
                                style={[styles.pageImage, !selected && styles.pageImageDim]}
                                resizeMode="contain"
                              />
                            ) : thumbUri === null ? (
                              <Text style={styles.pagePlaceholder}>Page {i + 1}</Text>
                            ) : (
                              <ActivityIndicator color="#B0B4C0" />
                            )}
                            <View style={[styles.checkBadge, selected ? styles.checkBadgeOn : styles.checkBadgeOff]}>
                              {selected ? <Text style={styles.checkMark}>✓</Text> : null}
                            </View>
                            <View style={[styles.pageNumberTag, selected && styles.pageNumberTagSelected]}>
                              <Text style={[styles.pageNumberText, selected && styles.pageNumberTextSelected]}>
                                {i + 1}
                              </Text>
                            </View>
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  {/* Passport layout */}
                  {docKind === 'passport' && passportSrc ? (
                    <>
                      <View style={styles.sectionHeaderRow}>
                        <View style={styles.sectionHeaderText}>
                          <Text style={styles.sectionHeading}>Passport photos</Text>
                          <Text style={styles.sectionSub}>
                            {passportCount} × {PASSPORT_SIZES[passportSize].label} on one A4
                          </Text>
                        </View>
                      </View>
                      <PassportCard
                        sizeKey={passportSize}
                        onSizeChange={(key) => {
                          setPassportSize(key);
                          buildPassport(passportSrc, key, passportCount);
                        }}
                        count={passportCount}
                        maxCount={passportMax}
                        onCountChange={(n) => {
                          setPassportCount(n);
                          buildPassport(passportSrc, passportSize, n);
                        }}
                        onAdjust={() => handleSelectPassport(passportSize)}
                        busy={passportBusy}
                        disabled={isPrinting}
                      />
                    </>
                  ) : null}

                  {/* Size */}
                  {docKind !== 'passport' ? (
                    <>
                      <View style={styles.sectionHeaderRow}>
                        <View style={styles.sectionHeaderText}>
                          <Text style={styles.sectionHeading}>Size on paper</Text>
                          <Text style={styles.sectionSub}>Paper: A4</Text>
                        </View>
                      </View>
                      <View style={styles.scaleRow}>
                        {SCALE_OPTIONS.map((opt) => {
                          const active = scaleMode === opt.key;
                          return (
                            <TouchableOpacity
                              key={opt.key}
                              style={[styles.scaleOption, active && styles.scaleOptionActive]}
                              activeOpacity={0.8}
                              disabled={isPrinting}
                              onPress={() => setScaleMode(opt.key)}
                              accessibilityRole="radio"
                              accessibilityState={{ checked: active }}
                            >
                              <View style={styles.scaleTop}>
                                {/* Tiny picture of how the page sits on the sheet */}
                                <View style={[styles.sheet, active && styles.sheetActive]}>
                                  <View
                                    style={[
                                      styles.sheetContent,
                                      opt.key === 'fit' ? styles.sheetContentFit : styles.sheetContentActual,
                                      active && styles.sheetContentActive,
                                    ]}
                                  />
                                </View>
                                <View style={[styles.radio, active && styles.radioActive]}>
                                  {active ? <View style={styles.radioDot} /> : null}
                                </View>
                              </View>
                              <Text style={[styles.scaleTitle, active && styles.scaleTitleActive]}>{opt.title}</Text>
                              <Text style={[styles.scaleDesc, active && styles.scaleDescActive]}>{opt.desc}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </>
                  ) : null}

                  {/* Options */}
                  <View style={styles.sectionHeaderRow}>
                    <View style={styles.sectionHeaderText}>
                      <Text style={styles.sectionHeading}>Options</Text>
                    </View>
                  </View>
                  <PrintOptionsCard
                    copies={copies}
                    onCopiesChange={setCopies}
                    quality={quality}
                    onQualityChange={setQuality}
                    disabled={isPrinting}
                  />
                </>
              ) : null}
            </>
          ) : null}
        </ScrollView>

        {/* Bottom bar: progress while printing, otherwise the Print button */}
        {pdfMetadata ? (
          <View style={[styles.footer, { paddingBottom: tabBarSpace }]}>
            <View style={styles.dock}>
              {isPrinting && progress ? (
                <View style={styles.dockProgress}>
                  <View style={styles.progressHeader}>
                    <ActivityIndicator size="small" color="#FFFFFF" />
                    <Text style={styles.progressText} numberOfLines={1}>
                      {progressText}
                    </Text>
                    <Text style={styles.progressPercent}>{Math.round(progressFraction * 100)}%</Text>
                  </View>
                  <View style={styles.progressRow}>
                    <View style={styles.progressTrack}>
                      <View style={[styles.progressFill, { width: `${Math.round(progressFraction * 100)}%` }]} />
                    </View>
                    {progress.phase !== 'paper' ? (
                      <TouchableOpacity style={styles.cancelButton} activeOpacity={0.8} onPress={handleCancelPrint}>
                        <Text style={styles.cancelButtonText}>Cancel</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              ) : (
                <>
                  <View style={styles.dockText}>
                    <Text style={styles.dockTitle} numberOfLines={1}>
                      {!printerReady
                        ? 'Printer not connected'
                        : selectedIndexes.length === 0
                          ? 'No pages selected'
                          : `${selectedIndexes.length} page${selectedIndexes.length > 1 ? 's' : ''}${
                              copies > 1 ? ` × ${copies}` : ''
                            }`}
                    </Text>
                    <Text style={styles.dockSub} numberOfLines={1}>
                      {!printerReady
                        ? 'Plug in the Pantum to print'
                        : selectedIndexes.length === 0
                          ? 'Tap a page to pick it'
                          : `${scaleTitle} • A4`}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={[
                      styles.printButton,
                      (selectedIndexes.length === 0 || !printerReady) && styles.printButtonDisabled,
                    ]}
                    activeOpacity={0.85}
                    onPress={handlePrint}
                    disabled={selectedIndexes.length === 0 || !printerReady}
                    accessibilityLabel={printButtonText}
                  >
                    <AppIcon name="printer" size={18} color="#14161C" />
                    <Text style={styles.printButtonText}>{printState === 'done' ? 'Print again' : 'Print'}</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </View>
        ) : null}
      </BlurTargetView>

      {/* A picked file is being turned into pages: page softly blurred, printer in focus */}
      {busyLabel ? (
        <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(220)} style={styles.busyLayer}>
          <BlurView
            style={styles.busyFill}
            blurTarget={blurTargetRef}
            blurMethod="dimezisBlurViewSdk31Plus"
            intensity={65}
            blurReductionFactor={3}
            tint="systemUltraThinMaterial"
          />
          <PreparingLoader title={busyLabel} hint={BUSY_HINTS[busyLabel] ?? 'Just a moment'} />
        </Animated.View>
      ) : null}

      {/* Problems with the last print, shown on top so nobody has to scroll for them */}
      {toastOpen && !isPrinting && errorMessage ? (
        <ResultToast
          kind={printState === 'cancelled' ? 'warning' : 'error'}
          title={
            printState === 'cancelled'
              ? 'Printing cancelled'
              : printState === 'error'
                ? 'Could not print'
                : 'Could not open PDF'
          }
          message={errorMessage}
          onClose={closeToast}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  connectCard: {
    marginTop: HERO_OVERLAP,
    alignItems: 'center',
    paddingTop: 26,
    paddingBottom: 18,
    paddingHorizontal: 18,
  },
  connectBadge: {
    width: 60,
    height: 60,
    borderRadius: 20,
    backgroundColor: '#FDECEC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectBadgeKey: {
    backgroundColor: '#FEF3C7',
  },
  connectBadgeChecking: {
    backgroundColor: '#F1F2F5',
  },
  connectTitle: {
    marginTop: 14,
    fontSize: 20,
    fontWeight: '800',
    color: '#14161C',
    textAlign: 'center',
    letterSpacing: -0.2,
  },
  connectDesc: {
    marginTop: 6,
    fontSize: 13,
    lineHeight: 19,
    color: '#6B7280',
    textAlign: 'center',
  },
  connectSteps: {
    alignSelf: 'stretch',
    marginTop: 18,
    borderRadius: 16,
    backgroundColor: '#F6F7F9',
    paddingVertical: 4,
    paddingHorizontal: 12,
  },
  connectStep: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  connectStepNum: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#14161C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectStepNumText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  connectStepText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#14161C',
  },
  connectButton: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 18,
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: '#14161C',
  },
  connectButtonBusy: {
    opacity: 0.7,
  },
  connectButtonText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  connectLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginTop: 14,
    paddingVertical: 4,
  },
  connectLinkText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6B7280',
  },
  dock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 68,
    paddingVertical: 10,
    paddingLeft: 18,
    paddingRight: 10,
    borderRadius: 22,
    backgroundColor: '#14161C',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 10,
  },
  dockText: {
    flex: 1,
  },
  dockTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  dockSub: {
    fontSize: 12,
    color: '#A1A7B3',
    marginTop: 2,
  },
  dockProgress: {
    flex: 1,
    paddingRight: 8,
    gap: 10,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  startWrap: {
    marginTop: HERO_OVERLAP,
  },
  startCard: {
    paddingTop: 18,
    paddingBottom: 12,
    paddingHorizontal: 12,
    marginTop: 0,
  },
  waysCard: {
    paddingTop: 16,
    paddingBottom: 6,
    paddingHorizontal: 12,
    marginTop: 12,
  },

  startTag: {
    marginLeft: 4,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#F3F4F6',
  },
  startTagDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#E53935',
  },
  startTagText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#4B5563',
    letterSpacing: 0.8,
  },
  startTitle: {
    marginHorizontal: 4,
    fontSize: 22,
    fontWeight: '800',
    color: '#14161C',
    marginTop: 10,
    letterSpacing: -0.3,
  },
  startDesc: {
    marginHorizontal: 4,
    fontSize: 13,
    color: '#6B7280',
    marginTop: 4,
    lineHeight: 18,
  },
  pdfHero: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
    padding: 18,
    borderRadius: 20,
    backgroundColor: '#14161C',
    overflow: 'hidden',
  },
  pdfHeroGlow: {
    position: 'absolute',
    right: -40,
    top: -50,
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  pdfHeroText: {
    flex: 1,
  },
  pdfHeroLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#9CA3AF',
    letterSpacing: 1,
  },
  pdfHeroTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 6,
    letterSpacing: -0.2,
  },
  pdfHeroDesc: {
    fontSize: 12,
    color: '#A1A7B3',
    marginTop: 3,
  },
  pdfHeroButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    marginTop: 14,
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
  },
  pdfHeroButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#14161C',
  },
  startSection: {
    marginHorizontal: 4,
    marginTop: 0,
    marginBottom: 4,
    fontSize: 11,
    fontWeight: '800',
    color: '#9CA3AF',
    letterSpacing: 1,
  },
  wayRow: {
    paddingHorizontal: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  wayRowOff: {
    opacity: 0.6,
  },
  wayIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: '#F1F2F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wayText: {
    flex: 1,
  },
  wayTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  wayTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#14161C',
  },
  wayDesc: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  wayDivider: {
    height: 1,
    marginLeft: 58,
    backgroundColor: '#EEF0F4',
  },
  blurTarget: {
    flex: 1,
  },
  busyLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 40,
    elevation: 40,
  },
  busyFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  docCard: {
    marginTop: HERO_OVERLAP,
  },
  docRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  docPreview: {
    width: 62,
    height: 80,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E3E5EA',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  docPreviewImage: {
    width: '100%',
    height: '100%',
    borderRadius: 9,
  },
  docPreviewLines: {
    flex: 1,
    paddingHorizontal: 9,
    paddingTop: 12,
    gap: 6,
  },
  docPdfTag: {
    position: 'absolute',
    right: -8,
    bottom: 8,
    backgroundColor: '#E53935',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  docInfoCol: {
    flex: 1,
    marginLeft: 18,
  },
  docTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#14161C',
    lineHeight: 21,
  },
  docChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  docChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#F3F4F6',
  },
  docChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4B5563',
  },
  docActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#F0F1F5',
  },
  docAction: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
  },
  docActionText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#14161C',
  },
  docActionDanger: {
    backgroundColor: '#FEF2F2',
  },
  docActionDangerText: {
    color: '#DC2626',
  },
  paperStack: {
    width: 100,
    height: 112,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: -4,
  },
  paper: {
    position: 'absolute',
    width: 72,
    height: 96,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#E3E5EA',
  },
  paperBack: {
    backgroundColor: '#F3F4F6',
    transform: [{ rotate: '-10deg' }, { translateX: -12 }],
  },
  paperFront: {
    transform: [{ rotate: '6deg' }, { translateX: 8 }],
    paddingHorizontal: 11,
    paddingTop: 14,
    gap: 7,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 3,
  },
  paperLine: {
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E5E7EB',
  },
  paperLineShort: {
    width: '55%',
    backgroundColor: '#C9CCD3',
  },
  paperLineMid: {
    width: '75%',
  },
  pdfTag: {
    position: 'absolute',
    right: -12,
    bottom: 10,
    backgroundColor: '#E53935',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  pdfTagText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  altTileDisabled: {
    opacity: 0.6,
  },
  typePages: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: SCREEN_PADDING,
    marginBottom: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  typePagesText: {
    flex: 1,
    fontSize: 13,
    color: '#9CA3AF',
  },
  screen: {
    flex: 1,
    backgroundColor: '#EEF0F4',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 28,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    marginHorizontal: SCREEN_PADDING,
    marginTop: 16,
    borderWidth: 1,
    borderColor: '#EEF0F4',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 3,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: 24,
    marginHorizontal: SCREEN_PADDING,
    marginBottom: 12,
    gap: 12,
  },
  sectionHeaderText: {
    flex: 1,
  },
  sectionHeading: {
    fontSize: 17,
    fontWeight: '800',
    color: '#14161C',
  },
  sectionSub: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: '#ECEEF2',
    borderRadius: 12,
    padding: 3,
  },
  segmentItem: {
    paddingVertical: 6,
    paddingHorizontal: 16,
    borderRadius: 9,
  },
  segmentItemActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 1,
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6B7280',
  },
  segmentTextActive: {
    color: '#14161C',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: GRID_GAP,
    paddingHorizontal: SCREEN_PADDING,
  },
  gridCentered: {
    justifyContent: 'center',
  },
  pageFrame: {
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  pageFrameSelected: {
    borderWidth: 1.5,
    borderColor: '#8A8F9E',
  },
  pageFrameUnselected: {
    borderWidth: 1,
    borderColor: '#E3E5EA',
  },
  pageImage: {
    width: '100%',
    height: '100%',
  },
  pageImageDim: {
    opacity: 0.35,
  },
  pagePlaceholder: {
    fontSize: 12,
    color: '#8A8F9E',
  },
  checkBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBadgeOn: {
    backgroundColor: '#14161C',
  },
  checkBadgeOff: {
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderWidth: 1.5,
    borderColor: '#B0B4C0',
  },
  checkMark: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '900',
  },
  pageNumberTag: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: 'rgba(243,244,246,0.95)',
    alignItems: 'center',
  },
  pageNumberTagSelected: {
    backgroundColor: '#14161C',
  },
  pageNumberText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#6B7280',
  },
  pageNumberTextSelected: {
    color: '#FFFFFF',
  },
  scaleRow: {
    flexDirection: 'row',
    gap: 12,
    marginHorizontal: SCREEN_PADDING,
  },
  scaleOption: {
    flex: 1,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    backgroundColor: '#FFFFFF',
    padding: 14,
  },
  scaleOptionActive: {
    borderColor: '#14161C',
    backgroundColor: '#14161C',
  },
  scaleTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  sheet: {
    width: 34,
    height: 46,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  sheetActive: {
    borderColor: '#FFFFFF',
  },
  sheetContent: {
    backgroundColor: '#D1D5DB',
    borderRadius: 2,
  },
  sheetContentFit: {
    width: 26,
    height: 36,
  },
  sheetContentActual: {
    width: 40,
    height: 54,
  },
  sheetContentActive: {
    backgroundColor: '#4B5563',
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#B0B4C0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioActive: {
    borderColor: '#FFFFFF',
  },
  radioDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#FFFFFF',
  },
  scaleTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#14161C',
  },
  scaleTitleActive: {
    color: '#FFFFFF',
  },
  scaleDesc: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 3,
    lineHeight: 16,
  },
  scaleDescActive: {
    color: '#B0B4C0',
  },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: SCREEN_PADDING,
  },
  printButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 13,
    paddingHorizontal: 22,
  },
  printButtonDisabled: {
    opacity: 0.35,
  },
  printButtonText: {
    color: '#14161C',
    fontSize: 16,
    fontWeight: '800',
  },
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  progressText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  progressPercent: {
    fontSize: 13,
    fontWeight: '800',
    color: '#A1A7B3',
  },
  progressTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    overflow: 'hidden',
  },
  progressFill: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
  },
  cancelButton: {
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  cancelButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
});
