import { APP_NAME } from '@task1/shared';

interface BrandMarkProps {
  /** Show the product name next to the mark. */
  withName?: boolean;
  size?: number;
}

/** Product logo: the gear-and-arm mark, optionally with the wordmark (images in /public). */
export function BrandMark({ withName = true, size = 32 }: BrandMarkProps) {
  return (
    <img
      src={withName ? '/logo.png' : '/logo-mark.png'}
      alt={APP_NAME}
      height={size}
      className="block shrink-0"
      style={{ height: size, width: 'auto' }}
      draggable={false}
    />
  );
}
