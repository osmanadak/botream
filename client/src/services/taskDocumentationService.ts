import {
  improveDocumentationResponseSchema,
  taskDocumentationDtoSchema,
  type DocumentationLanguage,
  type DocumentationSource,
  type ImproveDocumentationRequest,
  type ImproveDocumentationResponse,
  type TaskDocumentationDto,
  type UpdateTaskDocumentationRequest,
} from '@botream/shared';
import { getFile } from './download';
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
  pdf(id: number, source: DocumentationSource, lang: DocumentationLanguage): Promise<{ blob: Blob; fileName: string }> {
    return getFile(`/tasks/${id}/documentation.pdf`, 'documentation.pdf', { params: { source, lang }, timeout: 2 * 60 * 1000 });
  },
};
