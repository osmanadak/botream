import type { ReactNode } from 'react';
import { palette } from '@/theme/themeConfig';

interface PageHeaderProps {
  title: string;
  description?: string;
  /** Buttons or filters aligned to the right. */
  actions?: ReactNode;
}

/** Consistent title block at the top of every page. */
export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 style={{ margin: 0, fontSize: 24, fontWeight: 650, color: palette.textStrong, letterSpacing: '-0.02em' }}>
          {title}
        </h1>
        {description && <p style={{ margin: '4px 0 0', color: palette.textMuted, fontSize: 14 }}>{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
