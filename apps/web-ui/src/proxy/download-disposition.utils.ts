import {
  DISPOSITION_FILENAME,
  DOWNLOAD_DISPOSITION,
  FALLBACK_DOWNLOAD_NAME,
  SAFE_DOWNLOAD_NAME,
} from './proxy.constants.js';

/**
 * The Content-Disposition of a stored file: always `attachment`, so the browser saves it instead
 * of showing it, with the backend's file name only when it is plain (see `SAFE_DOWNLOAD_NAME`) and
 * a fixed name otherwise. The backend's own disposition (`inline`, a path, a quote, a line break)
 * is read for its name and for nothing else.
 */
export function downloadDisposition(params: { backendValue: string | undefined }): string {
  const match = DISPOSITION_FILENAME.exec(params.backendValue ?? '');
  const name = match?.[1] ?? match?.[2] ?? '';
  const safe = SAFE_DOWNLOAD_NAME.test(name) ? name : FALLBACK_DOWNLOAD_NAME;

  return `${DOWNLOAD_DISPOSITION}; filename="${safe}"`;
}
