import { Form, Select, Tooltip } from 'antd';
import { InfoCircleOutlined } from '@ant-design/icons';
import { ERROR_OPTION_PARAMS, ERROR_TO_PARAM, ON_ERROR_PARAM, type CommandParams, type DeclaredVariable, type DslDiagnostic } from '@botream/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { ParamField } from './ParamField';

interface ErrorOptionFieldsProps {
  params: CommandParams;
  errors: ReadonlyMap<string, { message: string; severity: DslDiagnostic['severity'] }>;
  variables: readonly DeclaredVariable[];
  onPatch: (patch: Record<string, string | undefined>) => void;
}

const ERROR_TO_DEFINITION = ERROR_OPTION_PARAMS.find((param) => param.name === ERROR_TO_PARAM)!;

/**
 * The "On error" option every simple command has (the reserved `--onerror` / `--errorto` params):
 * stop the task (the default) or continue with the next command, keeping the error in a variable.
 */
export function ErrorOptionFields({ params, errors, variables, onPatch }: ErrorOptionFieldsProps) {
  const continues = params[ON_ERROR_PARAM]?.trim().toLowerCase() === 'continue';
  const onErrorProblem = errors.get(ON_ERROR_PARAM);
  const errorToProblem = errors.get(ERROR_TO_PARAM);
  return (
    <>
      <Form.Item
        label={
          <span className="inline-flex items-center gap-1.5">
            {t('On error')}
            <Tooltip title={t('What happens when this command fails, after its retries (--onerror).')}>
              <InfoCircleOutlined style={{ color: palette.textSubtle, fontSize: 12 }} />
            </Tooltip>
          </span>
        }
        validateStatus={onErrorProblem?.severity}
        help={
          onErrorProblem?.message ??
          (continues
            ? t('The failure is written to the log as a warning and the task goes on with the next command.')
            : t('The failure stops the task, unless a catch around the command or the task error handler handles it.'))
        }
        className="mb-4"
      >
        <Select
          value={continues ? 'continue' : 'stop'}
          options={[
            { value: 'stop', label: t('Stop the task') },
            { value: 'continue', label: t('Continue with the next command') },
          ]}
          // Stop is the default: it is not written, and the error variable goes with continue.
          onChange={(value: string) => onPatch(value === 'continue' ? { [ON_ERROR_PARAM]: 'continue' } : { [ON_ERROR_PARAM]: undefined, [ERROR_TO_PARAM]: undefined })}
        />
      </Form.Item>
      {(continues || params[ERROR_TO_PARAM] !== undefined) && (
        <Form.Item
          label={t('Save the error to')}
          validateStatus={errorToProblem?.severity}
          help={errorToProblem?.message ?? t('Optional: a variable that receives the error (Message, Type, CommandLine…), or nothing when the command went through.')}
          className="mb-4"
        >
          <ParamField definition={ERROR_TO_DEFINITION} value={params[ERROR_TO_PARAM]} variables={variables} onChange={(value) => onPatch({ [ERROR_TO_PARAM]: value })} />
        </Form.Item>
      )}
    </>
  );
}
