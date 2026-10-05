import { Tag, Tooltip } from 'antd';
import type { SelectorStatus } from '@task1/shared';

const STATUS: Record<SelectorStatus, { color: string; label: string; hint: string }> = {
  Broken: { color: 'red', label: 'Broken', hint: 'The element was not found: the step failed.' },
  Healed: { color: 'orange', label: 'Healed', hint: 'Self-healing used a similar element. Apply the suggestion in the editor.' },
  Fallback: { color: 'gold', label: 'Fallback', hint: 'Found by a fallback locator only. Re-capture the element.' },
  Drifting: { color: 'blue', label: 'Drifting', hint: 'Found, but the element changed since it was captured. Re-capture it before the selector breaks.' },
  Healthy: { color: 'green', label: 'Healthy', hint: 'Found by its own locator, as captured.' },
};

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
