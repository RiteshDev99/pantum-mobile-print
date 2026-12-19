/**
 * "Open with Pantum" hands the app a content:// link, which is not a screen.
 * Send it to the Print tab; the file itself is picked up by useSharedFiles.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  if (path.startsWith('content://') || path.startsWith('file://')) return '/documents';
  return path;
}
