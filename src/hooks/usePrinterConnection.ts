import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import {
  getConnectedUsbDevices,
  hasUsbPermission,
  requestUsbPermission,
  type UsbDeviceInfo,
} from '../../modules/pantum-usb-host/src';

export const PANTUM_VID = 0x232b;
export const PANTUM_P2500_PID = 0xa43a;

export type PrinterConnectionStatus = 'checking' | 'not-connected' | 'needs-permission' | 'ready';

const POLL_INTERVAL_MS = 3000;

/**
 * Live USB connection status of the Pantum printer.
 * Polls while the screen using it is focused, so plugging the cable in or out shows up within a few seconds.
 */
export function usePrinterConnection() {
  const [status, setStatus] = useState<PrinterConnectionStatus>('checking');
  const [device, setDevice] = useState<UsbDeviceInfo | null>(null);
  const [isRequesting, setIsRequesting] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const devices = await getConnectedUsbDevices();
      const printer = devices.find((d) => d.vendorId === PANTUM_VID && d.productId === PANTUM_P2500_PID);
      if (!printer) {
        setDevice(null);
        setPermissionError(null);
        setStatus('not-connected');
        return;
      }
      setDevice(printer);
      setStatus((await hasUsbPermission(printer.deviceId)) ? 'ready' : 'needs-permission');
    } catch {
      setDevice(null);
      setStatus('not-connected');
    }
  }, []);

  const requestPermission = useCallback(async () => {
    if (!device || isRequesting) return;
    setIsRequesting(true);
    setPermissionError(null);
    try {
      const result = await requestUsbPermission(device.deviceId);
      if (!result.granted) {
        setPermissionError(
          result.status === 'disconnected'
            ? 'The printer was disconnected. Check the cable and try again.'
            : 'Permission was not given. Tap "Allow access" and choose OK.'
        );
      }
    } finally {
      setIsRequesting(false);
      await refresh();
    }
  }, [device, isRequesting, refresh]);

  useFocusEffect(
    useCallback(() => {
      refresh();
      const id = setInterval(refresh, POLL_INTERVAL_MS);
      return () => clearInterval(id);
    }, [refresh])
  );

  return { status, device, isRequesting, permissionError, requestPermission, refresh };
}
