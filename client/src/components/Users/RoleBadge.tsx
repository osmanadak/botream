interface RoleStyle {
  color: string;
  background: string;
}

/** The Administrator role keeps its own colour. */
const ADMIN_STYLE: RoleStyle = { color: '#b42318', background: '#fef3f2' };

const NEUTRAL_STYLE: RoleStyle = { color: '#475467', background: '#f2f4f7' };

/** Other roles get one of these, chosen from the name so a role always has the same colour. */
const ROLE_PALETTE: readonly RoleStyle[] = [
  { color: '#42525f', background: '#edf0f3' },
  { color: '#067647', background: '#ecfdf3' },
  { color: '#475467', background: '#f2f4f7' },
  { color: '#175cd3', background: '#eff8ff' },
  { color: '#6941c6', background: '#f4f3ff' },
  { color: '#b54708', background: '#fffaeb' },
  { color: '#0e7090', background: '#ecfdff' },
  { color: '#c11574', background: '#fdf2fa' },
];

/** The colours of a role badge: Admin red, any other role a stable colour derived from its name. */
export function roleStyle(role: string): RoleStyle {
  if (role.toLowerCase() === 'admin') return ADMIN_STYLE;
  let hash = 0;
  for (const char of role.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return ROLE_PALETTE[hash % ROLE_PALETTE.length] ?? NEUTRAL_STYLE;
}

export function RoleBadge({ role }: { role: string }) {
  return (
    <span className="inline-flex items-center rounded-full px-2.5 py-0.5" style={{ ...roleStyle(role), fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap' }}>
      {role}
    </span>
  );
}

/** Several role badges side by side (a user may have more than one role). */
export function RoleBadges({ roles }: { roles: readonly string[] }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {roles.map((role) => (
        <RoleBadge key={role} role={role} />
      ))}
    </span>
  );
}
