import { Badge, Card, Layout, Typography } from 'antd';
import { APP_NAME } from '@task1/shared';
import { useServerHealth } from '@/hooks/useServerHealth';

const { Header, Content } = Layout;

function ServerStatus() {
  const { data, isPending, isError } = useServerHealth();

  if (isPending) return <Badge status="processing" text="Checking server..." />;
  if (isError) return <Badge status="error" text="Server unreachable" />;
  return <Badge status="success" text={`Server online (v${data.version})`} />;
}

export default function App() {
  return (
    <Layout className="h-full">
      <Header className="flex items-center">
        <Typography.Title level={4} className="m-0">
          {APP_NAME} RPA
        </Typography.Title>
      </Header>
      <Content className="flex items-start justify-center p-8">
        <Card title="Platform status" className="w-full max-w-md">
          <ServerStatus />
        </Card>
      </Content>
    </Layout>
  );
}
