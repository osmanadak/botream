import { Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useRoleNames } from '@/hooks/useUsers';
import { t } from '@/i18n';
import { userService } from '@/services/userService';
import { useAuthStore } from '@/store/authStore';

/** `a, b` ↔ ['a', 'b']: the comma-separated lists of humantask --outcomes and --assignee. */
const split = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
const join = (values: string[]) => (values.length > 0 ? values.map((value) => value.trim()).filter(Boolean).join(', ') : undefined);

interface ListInputProps {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}

/** The buttons under the form; the one pressed is $result.Outcome$. Typical ones are offered, any text works. */
export function OutcomesInput({ value, onChange }: ListInputProps) {
  const suggestions = [t('Approve'), t('Reject'), t('Done'), t('Send back')];
  return (
    <Select
      mode="tags"
      className="w-full"
      value={split(value)}
      tokenSeparators={[',']}
      placeholder={t('Done (one button)')}
      options={suggestions.map((suggestion) => ({ value: suggestion }))}
      onChange={(next: string[]) => onChange(join(next))}
      aria-label={t('Buttons')}
    />
  );
}

/**
 * Who may complete the task: roles, and user names (listed for user managers, who can see the
 * users; others type them). Empty: anyone with the Inbox.
 */
export function AssigneeInput({ value, onChange }: ListInputProps) {
  const canListUsers = useAuthStore((state) => state.can('users.manage'));
  const { data: users } = useQuery({
    queryKey: ['users', 'assignee-options'],
    queryFn: () => userService.list({ page: 1, pageSize: 100 }),
    enabled: canListUsers,
    staleTime: 60_000,
  });
  const roles = useRoleNames().map((role) => ({ value: role, label: t('{role} (role)', { role }) }));
  const userOptions = (users?.items ?? [])
    .filter((user) => user.isActive)
    .map((user) => ({
      value: user.username,
      label: [user.firstName, user.lastName].filter(Boolean).join(' ') ? `${user.username} · ${[user.firstName, user.lastName].filter(Boolean).join(' ')}` : user.username,
    }));
  return (
    <Select
      mode="tags"
      className="w-full"
      value={split(value)}
      tokenSeparators={[',']}
      placeholder={t('Anyone who has the Inbox')}
      options={[
        ...(roles.length > 0 ? [{ label: t('Roles'), options: roles }] : []),
        ...(userOptions.length > 0 ? [{ label: t('Users'), options: userOptions }] : []),
      ]}
      onChange={(next: string[]) => onChange(join(next))}
      aria-label={t('Who can complete it')}
    />
  );
}
