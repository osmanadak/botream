import type { RoleName } from '@task1/shared';

export const ROLE_STYLES: Record<RoleName, { color: string; background: string }> = {
  Admin: { color: '#b42318', background: '#fef3f2' },
  Developer: { color: '#42525f', background: '#edf0f3' },
  Runner: { color: '#067647', background: '#ecfdf3' },
  User: { color: '#475467', background: '#f2f4f7' },
};

export function RoleBadge({ role }: { role: RoleName }) {
  const style = ROLE_STYLES[role];
  return (
    <span className="inline-flex items-center rounded-full px-2.5 py-0.5" style={{ ...style, fontSize: 12, fontWeight: 500 }}>
      {role}
    </span>
  );
}
