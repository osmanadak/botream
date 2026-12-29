import { APP_NAME } from '@botream/shared';

interface BrandMarkProps {
  /** Show the product name next to the mark. */
  withName?: boolean;
  size?: number;
  /** On a dark background (the sidebar): the gray logo is shown white. */
  onDark?: boolean;
}

/** Product logo: the gear-and-arm mark, optionally with the wordmark (images in /public). */
export function BrandMark({ withName = true, size = 32, onDark = false }: BrandMarkProps) {
  return (
    <img
      src={withName ? '/logo.png' : '/logo-mark.png'}
      alt={APP_NAME}
      height={size}
      className="block shrink-0"
      style={{ height: size, width: 'auto', ...(onDark ? { filter: 'brightness(0) invert(1)', opacity: 0.92 } : {}) }}
      draggable={false}
    />
  );
}
