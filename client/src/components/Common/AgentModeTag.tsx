import { Tag, Tooltip } from 'antd';
import type { AgentMode } from '@task1/shared';
import { t } from '@/i18n';

/** Why each mode matters: only robots take a Runner license seat and run schedules and triggers. */
export function agentModeInfo(mode: AgentMode): { label: string; color: string | undefined; help: string } {
  switch (mode) {
    case 'robot':
      return { label: t('Robot'), color: 'blue', help: t('Unattended robot: takes a Runner license seat and runs schedules, triggers and anyone’s runs') };
    case 'workstation':
      return { label: t('Workstation'), color: undefined, help: t('Workstation: takes no license seat; only users who edit tasks run tasks on it by hand') };
    default:
      return { label: t('Unknown'), color: 'gold', help: t('An older agent that does not report how it was installed: counted as a robot until it is updated') };
  }
}

/** The agent's mode as a tag with an explanation. */
export function AgentModeTag({ mode }: { mode: AgentMode }) {
  const info = agentModeInfo(mode);
  return (
    <Tooltip title={info.help}>
      <Tag color={info.color} style={{ marginInlineEnd: 0 }}>
        {info.label}
      </Tag>
    </Tooltip>
  );
}
