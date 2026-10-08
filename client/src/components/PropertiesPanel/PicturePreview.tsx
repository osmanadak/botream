import { Spin } from 'antd';
import { useCaptureImage } from '@/hooks/useCaptureImage';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

const CAPTURE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The picture an `image` command looks for: the one marked in the editor (a file path shows nothing). */
export function PicturePreview({ value }: { value: string | undefined }) {
  const imageId = value && CAPTURE_ID.test(value.trim()) ? value.trim() : undefined;
  const { url, info, isLoading, isError } = useCaptureImage(imageId);
  if (!imageId) return null;
  if (isLoading) return <Spin size="small" />;
  if (isError || !url) return <span style={{ color: palette.danger, fontSize: 12 }}>{t('The marked picture is no longer stored: capture it again.')}</span>;
  return (
    <div className="flex items-center gap-2">
      <div
        className="inline-flex items-center justify-center rounded-md p-1"
        style={{ border: `1px solid ${palette.border}`, background: 'repeating-conic-gradient(#f2f4f7 0% 25%, #fff 0% 50%) 50% / 12px 12px', maxWidth: '100%' }}
      >
        <img src={url} alt={t('The picture to find')} style={{ maxWidth: 240, maxHeight: 90, imageRendering: 'pixelated' }} />
      </div>
      {info && (
        <span style={{ color: palette.textMuted, fontSize: 12 }}>
          {info.width} × {info.height} px
        </span>
      )}
    </div>
  );
}
