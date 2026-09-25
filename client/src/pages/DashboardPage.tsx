import type { ReactNode } from 'react';
import { Card, Skeleton } from 'antd';
import { CheckCircleFilled, ClockCircleOutlined, CloseCircleFilled, CloudServerOutlined } from '@ant-design/icons';
import { PageHeader } from '@/components/Common/PageHeader';
import { useServerHealth } from '@/hooks/useServerHealth';
import { useAuthStore } from '@/store/authStore';
import { palette } from '@/theme/themeConfig';

interface StatCardProps {
  label: string;
  icon: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
}

function StatCard({ label, icon, value, hint }: StatCardProps) {
  return (
    <Card>
      <div className="flex items-start justify-between">
        <span style={{ color: palette.textMuted, fontSize: 13, fontWeight: 500 }}>{label}</span>
        <span
          className="flex h-9 w-9 items-center justify-center rounded-lg"
          style={{ background: palette.primarySoft, color: palette.primary }}
        >
          {icon}
        </span>
      </div>
      <div style={{ marginTop: 8, fontSize: 22, fontWeight: 650, color: palette.textStrong }}>{value}</div>
      {hint && <div style={{ marginTop: 4, color: palette.textSubtle, fontSize: 13 }}>{hint}</div>}
    </Card>
  );
}

function formatUptime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function ServerStatusCard() {
  const { data, isPending, isError } = useServerHealth();

  let value: ReactNode;
  if (isPending) value = <Skeleton.Input active size="small" />;
  else if (isError) value = <span style={{ color: palette.danger }}><CloseCircleFilled /> Unreachable</span>;
  else value = <span style={{ color: palette.success }}><CheckCircleFilled /> Online</span>;

  return (
    <StatCard
      label="API server"
      icon={<CloudServerOutlined />}
      value={value}
      hint={data ? `Version ${data.version} · up ${formatUptime(data.uptimeSeconds)}` : undefined}
    />
  );
}

export default function DashboardPage() {
  const user = useAuthStore((state) => state.user);

  return (
    <>
      <PageHeader
        title={`Welcome, ${user?.firstName ?? user?.username ?? ''}`}
        description="Here is what is happening across your automation workspace."
      />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <ServerStatusCard />
        <StatCard label="Running tasks" icon={<ClockCircleOutlined />} value="—" hint="Available after agent setup" />
      </div>
    </>
  );
}
