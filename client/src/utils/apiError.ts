import { isAxiosError } from 'axios';
import { apiErrorSchema, type ApiError } from '@botream/shared';
import { t } from '@/i18n';

/** Extracts the server's structured error, if the failure came from the API. */
export function toApiError(error: unknown): ApiError | null {
  if (!isAxiosError(error)) return null;
  const parsed = apiErrorSchema.safeParse(error.response?.data);
  return parsed.success ? parsed.data : null;
}

/**
 * What went wrong, in the app's language: the server's message (translated when the dictionary
 * has it; messages with names or numbers in them stay as the server wrote them) or `fallback`.
 */
export function getErrorMessage(error: unknown, fallback = 'Something went wrong'): string {
  const apiError = toApiError(error);
  if (apiError) return t(apiError.message);
  if (isAxiosError(error) && !error.response) return t('Cannot reach the server');
  return t(fallback);
}
