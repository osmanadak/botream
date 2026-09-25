import { isAxiosError } from 'axios';
import { apiErrorSchema, type ApiError } from '@task1/shared';

/** Extracts the server's structured error, if the failure came from the API. */
export function toApiError(error: unknown): ApiError | null {
  if (!isAxiosError(error)) return null;
  const parsed = apiErrorSchema.safeParse(error.response?.data);
  return parsed.success ? parsed.data : null;
}

export function getErrorMessage(error: unknown, fallback = 'Something went wrong'): string {
  const apiError = toApiError(error);
  if (apiError) return apiError.message;
  if (isAxiosError(error) && !error.response) return 'Cannot reach the server';
  return fallback;
}
