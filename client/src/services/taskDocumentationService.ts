import { isAxiosError } from 'axios';
import {
  improveDocumentationResponseSchema,
  taskDocumentationDtoSchema,
  type DocumentationLanguage,
  type DocumentationSource,
  type ImproveDocumentationRequest,
  type ImproveDocumentationResponse,
  type TaskDocumentationDto,
  type UpdateTaskDocumentationRequest,
} from '@task1/shared';
import { httpClient } from './httpClient';

/** A task's documentation: the written parts and the technical summary generated from the task as it is now. */
export const taskDocumentationService = {
  async get(id: number, source: DocumentationSource): Promise<TaskDocumentationDto> {
    const { data } = await httpClient.get<unknown>(`/tasks/${id}/documentation`, { params: { source } });
    return taskDocumentationDtoSchema.parse(data);
  },
  async update(id: number, request: UpdateTaskDocumentationRequest): Promise<TaskDocumentationDto> {
    const { data } = await httpClient.put<unknown>(`/tasks/${id}/documentation`, request);
    return taskDocumentationDtoSchema.parse(data);
  },
  /** No client-side timeout: the server limits the model call and the user can cancel. */
  async improve(id: number, request: ImproveDocumentationRequest, signal?: AbortSignal): Promise<ImproveDocumentationResponse> {
    const { data } = await httpClient.post<unknown>(`/tasks/${id}/documentation/improve`, request, { timeout: 0, signal });
    return improveDocumentationResponseSchema.parse(data);
  },
  /** The PDF report (bytes) and the file name the server gave it. */
  async pdf(id: number, source: DocumentationSource, lang: DocumentationLanguage): Promise<{ blob: Blob; fileName: string }> {
    let response;
    try {
      response = await httpClient.get<Blob>(`/tasks/${id}/documentation.pdf`, { params: { source, lang }, responseType: 'blob', timeout: 2 * 60 * 1000 });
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
    let fileName = plain ?? 'documentation.pdf';
    if (encoded) {
      try {
        fileName = decodeURIComponent(encoded);
      } catch {
        // Keep the plain name.
      }
    }
    return { blob: response.data, fileName };
  },
};

/** Saves a blob through the browser's download. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
