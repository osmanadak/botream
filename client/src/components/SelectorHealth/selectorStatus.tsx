import { Tag, Tooltip } from 'antd';
import type { SelectorStatus } from '@botream/shared';
import { t } from '@/i18n';

const STATUS: Record<SelectorStatus, { color: string; label: string; hint: string }> = {
  Broken: { color: 'red', label: t('Broken'), hint: t('The element was not found: the step failed.') },
  Healed: { color: 'orange', label: t('Healed'), hint: t('Self-healing used a similar element. Apply the suggestion in the editor.') },
  Fallback: { color: 'gold', label: t('Fallback'), hint: t('Found by a fallback locator only. Re-capture the element.') },
  Drifting: { color: 'blue', label: t('Drifting'), hint: t('Found, but the element changed since it was captured. Re-capture it before the selector breaks.') },
  Healthy: { color: 'green', label: t('Healthy'), hint: t('Found by its own locator, as captured.') },
};

/** The label and explanation of a status (the editor's block badge and warning use them too). */
export const selectorStatusText = (status: SelectorStatus) => STATUS[status];

export function SelectorStatusTag({ status }: { status: SelectorStatus }) {
  const { color, label, hint } = STATUS[status];
  return (
    <Tooltip title={hint}>
      <Tag color={color} style={{ marginInlineEnd: 0 }}>
        {label}
      </Tag>
    </Tooltip>
  );
}

/** Similarity as a rounded-down percentage ("–" when it could not be measured). */
export const similarity = (score: number | null) => (score === null ? '–' : `${Math.floor(score * 100)} %`);
