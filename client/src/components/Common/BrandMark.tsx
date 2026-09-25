import { APP_NAME } from '@task1/shared';
import { palette } from '@/theme/themeConfig';

interface BrandMarkProps {
  /** Show the product name next to the mark. */
  withName?: boolean;
  size?: number;
}

/** Product logo: a rounded accent tile with a play glyph ("run a task"). */
export function BrandMark({ withName = true, size = 32 }: BrandMarkProps) {
  return (
    <div className="flex items-center gap-3">
      <div
        className="flex shrink-0 items-center justify-center"
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.28,
          background: `linear-gradient(135deg, ${palette.primary} 0%, #7c3aed 100%)`,
        }}
      >
        <svg width={size * 0.45} height={size * 0.45} viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M8 5.5v13a1 1 0 0 0 1.52.85l10.4-6.5a1 1 0 0 0 0-1.7L9.52 4.65A1 1 0 0 0 8 5.5Z" fill="#fff" />
        </svg>
      </div>
      {withName && (
        <span style={{ fontSize: 17, fontWeight: 650, color: palette.textStrong, letterSpacing: '-0.01em' }}>
          {APP_NAME}
        </span>
      )}
    </div>
  );
}
