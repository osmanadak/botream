import { Badge, Card, Typography } from 'antd';
import { useServerHealth } from '@/hooks/useServerHealth';
import { useAuthStore } from '@/store/authStore';

function ServerStatus() {
  const { data, isPending, isError } = useServerHealth();

  if (isPending) return <Badge status="processing" text="Checking server..." />;
  if (isError) return <Badge status="error" text="Server unreachable" />;
  return <Badge status="success" text={`Server online (v${data.version})`} />;
}

export default function DashboardPage() {
  const user = useAuthStore((state) => state.user);

  return (
    <div className="flex flex-col gap-4">
      <Typography.Title level={3} className="m-0">
        Welcome, {user?.firstName ?? user?.username}
      </Typography.Title>
      <Card title="Platform status" className="max-w-md">
        <ServerStatus />
      </Card>
    </div>
  );
}
