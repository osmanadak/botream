import { isAxiosError, type AxiosRequestConfig } from 'axios';
import { httpClient } from './httpClient';

/** A file from the API (bytes) and the name the server gave it (Content-Disposition), else `fallbackName`. */
export async function getFile(url: string, fallbackName: string, config: AxiosRequestConfig = {}): Promise<{ blob: Blob; fileName: string }> {
  let response;
  try {
    response = await httpClient.get<Blob>(url, { ...config, responseType: 'blob' });
  } catch (error) {
    // An error answer arrives as a blob too: read its JSON so the message can be shown.
    if (isAxiosError(error) && error.response?.data instanceof Blob) {
      try {
        error.response.data = JSON.parse(await error.response.data.text()) as unknown;
      } catch {
        // Not JSON: the generic message is shown.
      }
    }
    throw error;
  }
  const disposition = String(response.headers['content-disposition'] ?? '');
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename="([^"]+)"/i.exec(disposition)?.[1];
  let fileName = plain ?? fallbackName;
  if (encoded) {
    try {
      fileName = decodeURIComponent(encoded);
    } catch {
      // Keep the plain name.
    }
  }
  return { blob: response.data, fileName };
}

/** Saves a blob through the browser's download. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
