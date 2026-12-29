import { Link } from 'react-router-dom';
import { Alert } from 'antd';
import type { CommandSelectorHealth } from '@botream/shared';
import { selectorStatusText, similarity } from '@/components/SelectorHealth/selectorStatus';
import { formatRelativeTime } from '@/utils/format';
import { t } from '@/i18n';

/**
 * Selector health of the selected element command: its selector was not found, was healed, was
 * found by a fallback or drifted in recent runs. Shown until a run finds the element by its own
 * locator again (after a re-capture).
 */
export function SelectorHealthAlert({ health }: { health: CommandSelectorHealth }) {
  if (health.status === 'Healthy') return null;
  const { label, hint } = selectorStatusText(health.status);
  return (
    <div className="px-5 pb-3">
      <Alert
        type={health.status === 'Broken' ? 'error' : health.status === 'Drifting' ? 'info' : 'warning'}
        showIcon
        message={t('Selector health: {status}', { status: label })}
        description={
          <div className="flex flex-col gap-1" style={{ fontSize: 12.5 }}>
            <span>{hint}</span>
            <span>
              {health.lastScore === null
                ? t('{runs} runs in the last 7 days.', { runs: health.runs })
                : t('Similarity {last} in the latest run, lowest {lowest}; {runs} runs in the last 7 days.', {
                    last: similarity(health.lastScore),
                    lowest: similarity(health.minScore),
                    runs: health.runs,
                  })}
            </span>
            <span>
              <Link to={`/executions/${health.lastExecutionId}`}>{t('Latest run ({time})', { time: formatRelativeTime(health.lastAt) })}</Link>
              {' · '}
              <Link to="/selector-health">{t('Selector health')}</Link>
            </span>
            <span style={{ opacity: 0.8 }}>{t('The warning goes away after a run that finds the element by its own locator.')}</span>
          </div>
        }
      />
    </div>
  );
}
