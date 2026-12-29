import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Alert, Button, Form, Input } from 'antd';
import type { LoginRequest } from '@botream/shared';
import { BrandMark } from '@/components/Common/BrandMark';
import { LanguageSelect } from '@/components/Common/LanguageSelect';
import { t } from '@/i18n';
import { authService } from '@/services/authService';
import { useAuthStore } from '@/store/authStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';

export default function LoginPage() {
  const [form] = Form.useForm<LoginRequest>();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const status = useAuthStore((state) => state.status);
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = (location.state as { from?: string } | null)?.from ?? '/dashboard';

  if (status === 'authenticated') return <Navigate to={redirectTo} replace />;

  const handleSubmit = async (values: LoginRequest) => {
    setSubmitting(true);
    setError(null);
    try {
      await authService.login(values);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(getErrorMessage(err, t('Sign in failed')));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-full flex-col items-center justify-center px-4 py-12" style={{ background: palette.pageBg }}>
      <div className="absolute right-4 top-4">
        <LanguageSelect />
      </div>
      <div className="w-full max-w-[400px]">
        <div className="mb-8 flex justify-center">
          <BrandMark size={40} />
        </div>

        <div
          className="rounded-2xl px-8 py-9"
          style={{ background: palette.surface, border: `1px solid ${palette.border}`, boxShadow: '0 12px 32px rgba(16,24,40,0.06)' }}
        >
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 650, color: palette.textStrong, letterSpacing: '-0.02em' }}>
            {t('Welcome back')}
          </h1>
          <p style={{ margin: '6px 0 28px', color: palette.textMuted }}>{t('Sign in to your automation workspace.')}</p>

          {error && <Alert type="error" message={error} showIcon className="mb-5" />}

          <Form form={form} layout="vertical" onFinish={handleSubmit} requiredMark={false} size="large">
            <Form.Item name="username" label={t('Username')} rules={[{ required: true, message: t('Enter your username') }]}>
              <Input placeholder={t('e.g. admin')} autoComplete="username" autoFocus />
            </Form.Item>
            <Form.Item name="password" label={t('Password')} rules={[{ required: true, message: t('Enter your password') }]}>
              <Input.Password placeholder="••••••••" autoComplete="current-password" />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={submitting} className="mt-2">
              {t('Sign in')}
            </Button>
          </Form>
        </div>

        <p className="mt-6 text-center" style={{ color: palette.textSubtle, fontSize: 13 }}>
          {t('Forgot your password? Ask an administrator to reset it.')}
        </p>
      </div>
    </div>
  );
}
