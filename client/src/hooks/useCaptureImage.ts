import { useQuery } from '@tanstack/react-query';
import { captureService } from '@/services/captureService';

/**
 * A capture screenshot and where the element is in it. Screenshots never change (a new capture
 * gets a new id), so they are fetched once per session.
 */
export function useCaptureImage(imageId: string | undefined) {
  const info = useQuery({
    queryKey: ['capture-image', imageId, 'info'],
    queryFn: () => captureService.imageInfo(imageId!),
    enabled: Boolean(imageId),
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  });
  const url = useQuery({
    queryKey: ['capture-image', imageId, 'url'],
    queryFn: () => captureService.imageUrl(imageId!),
    enabled: Boolean(imageId),
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  });
  return {
    info: info.data,
    url: url.data,
    isLoading: info.isLoading || url.isLoading,
    isError: info.isError || url.isError,
  };
}
