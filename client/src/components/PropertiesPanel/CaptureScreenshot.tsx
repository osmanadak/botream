import { useState } from 'react';
import { Modal, Skeleton, Tooltip } from 'antd';
import { ExpandOutlined, PictureOutlined } from '@ant-design/icons';
import type { CaptureImageDto } from '@botream/shared';
import { useCaptureImage } from '@/hooks/useCaptureImage';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

const MARK = '#e5484d';

/** The screenshot with the captured element framed; positions are percentages, so any size works. */
function MarkedImage({ url, info, maxHeight }: { url: string; info: CaptureImageDto; maxHeight: number | string }) {
  const { highlight, width, height } = info;
  const hasMark = highlight.width > 0 && highlight.height > 0;
  return (
    <div className="relative inline-block max-w-full overflow-hidden" style={{ lineHeight: 0 }}>
      <img src={url} alt={t('Screenshot taken when the element was captured')} style={{ maxWidth: '100%', maxHeight, display: 'block' }} />
      {hasMark && (
        <div
          className="pointer-events-none absolute"
          style={{
            left: `${(highlight.x / width) * 100}%`,
            top: `${(highlight.y / height) * 100}%`,
            width: `${(highlight.width / width) * 100}%`,
            height: `${(highlight.height / height) * 100}%`,
            border: `2px solid ${MARK}`,
            borderRadius: 2,
            // Dims everything but the element.
            boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.28)',
          }}
        />
      )}
    </div>
  );
}

/**
 * The part of the screenshot around the element, so it is recognisable in a narrow panel: the
 * element with generous context (at least 3× its size, and at least 40% of the picture's width).
 */
function ZoomedImage({ url, info }: { url: string; info: CaptureImageDto }) {
  const { highlight, width, height } = info;
  const cropWidth = Math.min(width, Math.max(highlight.width * 3, width * 0.4, 1));
  // The panel shows a 16:9-ish window onto the picture.
  const cropHeight = Math.min(height, Math.max(highlight.height * 3, cropWidth * 0.5, 1));
  const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));
  const cropX = clamp(highlight.x + highlight.width / 2 - cropWidth / 2, width - cropWidth);
  const cropY = clamp(highlight.y + highlight.height / 2 - cropHeight / 2, height - cropHeight);
  const percent = (value: number, of: number) => `${(value / of) * 100}%`;
  return (
    <div className="relative w-full overflow-hidden" style={{ aspectRatio: `${cropWidth} / ${cropHeight}`, maxHeight: 220 }}>
      <img
        src={url}
        alt={t('Screenshot taken when the element was captured')}
        className="absolute max-w-none"
        style={{ width: percent(width, cropWidth), left: `-${percent(cropX, cropWidth)}`, top: `-${percent(cropY, cropHeight)}` }}
      />
      {highlight.width > 0 && highlight.height > 0 && (
        <div
          className="pointer-events-none absolute"
          style={{
            left: percent(highlight.x - cropX, cropWidth),
            top: percent(highlight.y - cropY, cropHeight),
            width: percent(highlight.width, cropWidth),
            height: percent(highlight.height, cropHeight),
            border: `2px solid ${MARK}`,
            borderRadius: 2,
            boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.18)',
          }}
        />
      )}
    </div>
  );
}

/**
 * Thumbnail of the capture screenshot (`--image`) with the element marked, as Automation
 * Anywhere shows it next to the object properties; click to enlarge.
 */
export function CaptureScreenshot({ imageId }: { imageId: string | undefined }) {
  const [open, setOpen] = useState(false);
  const { info, url, isLoading, isError } = useCaptureImage(imageId);

  if (!imageId) {
    return (
      <div
        className="flex items-center gap-2 rounded-lg px-3 py-2"
        style={{ border: `1px dashed ${palette.border}`, color: palette.textSubtle, fontSize: 12 }}
      >
        <PictureOutlined /> {t('No screenshot: capture the element to see it here')}
      </div>
    );
  }
  if (isLoading) return <Skeleton.Image active style={{ width: '100%', height: 140 }} />;
  if (isError || !info || !url) {
    return <div style={{ color: palette.textSubtle, fontSize: 12 }}>{t('The screenshot is no longer available.')}</div>;
  }

  return (
    <>
      <Tooltip title={t('Click to enlarge')}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="group relative block w-full cursor-zoom-in overflow-hidden rounded-lg border-0 p-0 text-center"
          style={{ background: '#f2f4f7', outline: `1px solid ${palette.border}` }}
          aria-label={t('Enlarge screenshot')}
        >
          <ZoomedImage url={url} info={info} />
          <ExpandOutlined
            className="absolute top-2 right-2 rounded bg-white p-1 opacity-0 transition-opacity group-hover:opacity-100"
            style={{ color: palette.textMuted }}
          />
        </button>
      </Tooltip>
      <Modal open={open} onCancel={() => setOpen(false)} footer={null} width="min(1400px, 94vw)" title={t('Captured element')} centered>
        <div className="text-center" style={{ background: '#f2f4f7' }}>
          <MarkedImage url={url} info={info} maxHeight="78vh" />
        </div>
      </Modal>
    </>
  );
}
