import { Avatar } from 'antd';

const AVATAR_COLORS = ['#4f46e5', '#0891b2', '#059669', '#d97706', '#db2777', '#7c3aed', '#2563eb'];

interface UserAvatarProps {
  username: string;
  firstName?: string | null;
  lastName?: string | null;
  size?: number;
}

function initials({ username, firstName, lastName }: UserAvatarProps): string {
  const fromName = `${firstName?.[0] ?? ''}${lastName?.[0] ?? ''}`;
  return (fromName || username.slice(0, 2)).toUpperCase();
}

/** Initials avatar with a stable color per user. */
export function UserAvatar(props: UserAvatarProps) {
  const hash = [...props.username].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const color = AVATAR_COLORS[hash % AVATAR_COLORS.length];
  return (
    <Avatar size={props.size ?? 32} style={{ backgroundColor: color, fontSize: (props.size ?? 32) * 0.4, fontWeight: 600 }}>
      {initials(props)}
    </Avatar>
  );
}
