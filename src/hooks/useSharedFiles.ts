import { useEffect } from 'react';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import {
  addSharedFileListener,
  getInitialSharedFile,
  type SharedFileResult,
} from '../../modules/pantum-usb-host/src';

/** Opens the Print tab with a PDF shared from WhatsApp, Files, Gmail... */
function openShared(file: SharedFileResult) {
  if (!file.success) {
    // The app is still coming to the front after the share; wait a moment so the dialog shows.
    setTimeout(() => Alert.alert('Could not open file', file.error), 600);
    return;
  }
  router.navigate({
    pathname: '/documents',
    params: { sharedUri: file.uri, sharedName: file.name, sharedSize: String(file.size) },
  });
}

export function useSharedFiles() {
  useEffect(() => {
    let alive = true;
    getInitialSharedFile().then((file) => {
      if (alive && file) openShared(file);
    });
    const sub = addSharedFileListener(openShared);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
}
