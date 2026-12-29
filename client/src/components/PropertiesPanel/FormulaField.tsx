import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Tooltip, type InputRef } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import { validateFormula, type DeclaredVariable } from '@botream/shared';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { FormulaBuilderModal } from './FormulaBuilderModal';
import { describeResult, previewFormula } from './formulaPreview';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 13 };

/** The small "fx" mark of fields that hold (or may hold) a formula. */
function FxMark({ active }: { active: boolean }) {
  return (
    <span
      style={{
        fontFamily: "Georgia, 'Times New Roman', serif",
        fontStyle: 'italic',
        fontWeight: 600,
        fontSize: 12,
        color: active ? '#7c3aed' : palette.textSubtle,
      }}
    >
      fx
    </span>
  );
}

interface FormulaButtonProps {
  label: string;
  value: string | undefined;
  variables: readonly DeclaredVariable[];
  onChange: (value: string | undefined) => void;
}

/**
 * The "fx" button next to a field's name: opens the formula builder for that field. Shown only
 * while the field holds no formula; a formula field has its own fx button (never two).
 */
export function FormulaButton({ label, value, variables, onChange }: FormulaButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip title={t('Calculate this value with a formula')}>
        <button
          type="button"
          aria-label={t('Formula builder')}
          className="cursor-pointer rounded border-0 bg-transparent px-1 leading-none hover:bg-gray-100"
          onClick={(event) => {
            // The label is part of the field: do not move the focus into the input.
            event.preventDefault();
            setOpen(true);
          }}
        >
          <FxMark active={value?.startsWith('=') ?? false} />
        </button>
      </Tooltip>
      <FormulaBuilderModal
        open={open}
        label={label}
        value={value}
        variables={variables}
        onApply={(formula) => {
          onChange(formula);
          setOpen(false);
        }}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

interface FormulaFieldProps {
  label: string;
  value: string;
  variables: readonly DeclaredVariable[];
  onChange: (value: string | undefined) => void;
}

/**
 * A field holding a formula (`=…`): edited as code, with the "fx" mark that opens the builder, a
 * hint and the result calculated with the sample values the editor knows.
 */
export function FormulaField({ label, value, variables, onChange }: FormulaFieldProps) {
  const [open, setOpen] = useState(false);
  const input = useRef<InputRef>(null);
  // Typing "=" into an empty field turns it into a formula: keep typing here.
  useEffect(() => {
    if (value === '=') input.current?.focus({ cursor: 'end' });
    // Only when the field appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const hasError = useMemo(() => validateFormula(value).some((problem) => problem.severity === 'error'), [value]);
  const preview = useMemo(() => (hasError ? null : previewFormula(value, variables)), [hasError, value, variables]);
  const result = preview && preview.missing.length === 0 && preview.result.ok ? describeResult(preview.result.value) : null;

  return (
    <div className="flex flex-col gap-1">
      <Input
        ref={input}
        value={value}
        style={{ ...MONOSPACE, color: '#1d4ed8' }}
        onChange={(event) => onChange(event.target.value === '' ? undefined : event.target.value)}
        prefix={
          <Tooltip title={t('Open the formula builder')}>
            <button type="button" aria-label={t('Formula builder')} className="cursor-pointer border-0 bg-transparent p-0" onClick={() => setOpen(true)}>
              <FxMark active />
            </button>
          </Tooltip>
        }
        suffix={
          <Tooltip title={t('Remove the formula')}>
            <Button size="small" type="text" icon={<CloseOutlined />} aria-label={t('Remove the formula')} onClick={() => onChange(undefined)} />
          </Tooltip>
        }
      />
      <div className="flex flex-wrap items-baseline justify-between gap-x-3" style={{ fontSize: 12, color: palette.textSubtle }}>
        <span>{t("Formula: press fx for help. For text that starts with =, type '= instead.")}</span>
        {result && (
          <span style={MONOSPACE} title={t('Result with the variables\' initial values')}>
            = {result.text} <span style={{ fontFamily: 'inherit' }}>({result.kind})</span>
          </span>
        )}
      </div>
      <FormulaBuilderModal
        open={open}
        label={label}
        value={value}
        variables={variables}
        onApply={(formula) => {
          onChange(formula);
          setOpen(false);
        }}
        onClose={() => setOpen(false)}
      />
    </div>
  );
}
