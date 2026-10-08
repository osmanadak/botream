import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, Result } from 'antd';
import { t } from '@/i18n';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Short name of the area, shown in the message (e.g. "code editor"). */
  area?: string;
  /** Compact inline message instead of a full-page result. */
  compact?: boolean;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Keeps a crash in one part of the UI from taking down the whole app. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`UI error${this.props.area ? ` in ${this.props.area}` : ''}:`, error, info.componentStack);
  }

  private readonly reset = () => this.setState({ error: null });

  override render() {
    if (!this.state.error) return this.props.children;
    const title = this.props.area ? t('Something went wrong in the {area}', { area: this.props.area }) : t('Something went wrong');
    return (
      <div className="flex h-full items-center justify-center p-6">
        <Result
          status={this.props.compact ? 'warning' : 'error'}
          title={title}
          subTitle={this.state.error.message}
          extra={
            <Button type="primary" onClick={this.reset}>
              {t('Try again')}
            </Button>
          }
        />
      </div>
    );
  }
}
