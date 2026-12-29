import { useEffect, useRef } from 'react';
import { Tag, Typography } from 'antd';
import {
  CLAUSE_DEFINITIONS,
  humanizeIdentifier,
  type ClauseDefinition,
  type CommandDefinition,
  type ParamDefinition,
} from '@botream/shared';
import { commandIcon, commandLabel } from '@/components/Editor/commandVisuals';
import { COMMAND_EXAMPLES } from '@/generated/commandExamples';
import { t } from '@/i18n';
import { commandText } from '@/i18n/commandTexts';
import { palette } from '@/theme/themeConfig';

const MONOSPACE = "'Cascadia Code', Consolas, monospace";

const KIND_TEXT: Record<ParamDefinition['kind'], string> = {
  string: t('text'),
  number: t('number'),
  boolean: 'true / false',
  enum: t('one of'),
  identifier: t('variable name'),
  variable: '$variable$',
  expression: t('condition'),
  value: t('value or $variable$'),
  keys: t('keys'),
};

function ParamRow({ param }: { param: ParamDefinition }) {
  if (param.hidden) return null;
  return (
    <tr>
      <td style={{ verticalAlign: 'top', padding: '3px 12px 3px 0', whiteSpace: 'nowrap' }}>
        <code style={{ fontFamily: MONOSPACE, fontSize: 12.5, color: palette.textStrong }}>
          --{param.name}
        </code>
        {param.required ? (
          <Tag
            color="red"
            style={{ marginInlineStart: 6, marginInlineEnd: 0, fontSize: 11, lineHeight: '16px' }}
          >
            {t('required')}
          </Tag>
        ) : null}
      </td>
      <td
        style={{
          verticalAlign: 'top',
          padding: '3px 12px 3px 0',
          whiteSpace: 'nowrap',
          color: palette.textMuted,
          fontSize: 12.5,
        }}
      >
        {param.kind === 'enum' && param.values ? param.values.join(' | ') : KIND_TEXT[param.kind]}
        {param.default !== undefined && (
          <div style={{ color: palette.textSubtle }}>{t('default {value}', { value: String(param.default) })}</div>
        )}
      </td>
      <td style={{ verticalAlign: 'top', padding: '3px 0', color: palette.text, fontSize: 13 }}>
        {commandText(param.description) ?? ''}
      </td>
    </tr>
  );
}

function ParamTable({ params }: { params: readonly ParamDefinition[] }) {
  const shown = params.filter((param) => !param.hidden);
  if (shown.length === 0)
    return <span style={{ color: palette.textSubtle, fontSize: 13 }}>{t('No parameters')}</span>;
  return (
    <table style={{ borderCollapse: 'collapse', width: '100%' }}>
      <tbody>
        {shown.map((param) => (
          <ParamRow key={param.name} param={param} />
        ))}
      </tbody>
    </table>
  );
}

function ClauseBlock({ clause }: { clause: ClauseDefinition }) {
  return (
    <div className="mt-3">
      <div style={{ fontWeight: 600, color: palette.textStrong }}>
        <code style={{ fontFamily: MONOSPACE }}>{clause.name}</code>{' '}
        <span style={{ color: palette.textMuted, fontWeight: 400 }}>
          {clause.repeatable ? t('(may repeat)') : ''}
        </span>
      </div>
      <ParamTable params={clause.params} />
    </div>
  );
}

/** The examples of the documentation; lines of the active action are marked. */
function Examples({
  name,
  activeVariant,
  discriminator,
}: {
  name: string;
  activeVariant?: string;
  discriminator?: string;
}) {
  const examples = COMMAND_EXAMPLES[name] ?? [];
  if (examples.length === 0) return null;
  const marker = activeVariant && discriminator ? `--${discriminator}:${activeVariant}` : null;
  const isActive = (line: string) =>
    marker !== null &&
    new RegExp(`${marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(line);
  return (
    <div className="mt-3">
      <div style={{ fontWeight: 600, color: palette.textStrong, marginBottom: 4 }}>{t('Examples')}</div>
      <div className="flex flex-col gap-2">
        {examples.map((example) => (
          <pre
            key={example}
            className="m-0 overflow-auto rounded-lg px-3 py-2"
            style={{
              background: palette.surface,
              border: `1px solid ${palette.border}`,
              fontFamily: MONOSPACE,
              fontSize: 12.5,
              lineHeight: 1.6,
            }}
          >
            {example.split('\n').map((line, index) => (
              <div
                key={index}
                style={
                  isActive(line)
                    ? { background: palette.primarySoft, marginInline: -12, paddingInline: 12 }
                    : undefined
                }
              >
                {line || ' '}
              </div>
            ))}
          </pre>
        ))}
      </div>
    </div>
  );
}

interface CommandDocProps {
  definition: CommandDefinition;
  /** Search text whose matches are marked. */
  highlight?: string;
  /** The action the command uses now: marked and scrolled into view (the editor's help). */
  activeVariant?: string;
}

/**
 * A command as the documentation's reference describes it: what it does, its actions and
 * parameters (from the same definitions the editor and the validator use) and examples.
 */
export function CommandDoc({ definition, highlight = '', activeVariant }: CommandDocProps) {
  const { discriminator } = definition;
  const variants = Object.entries(discriminator?.variants ?? {});
  const matches = (text: string) => highlight.length > 0 && text.toLowerCase().includes(highlight);
  const active = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest' });
  }, [activeVariant]);

  return (
    <div>
      <div className="flex items-center gap-2">
        <span style={{ color: palette.primary, fontSize: 18 }}>{commandIcon(definition.name)}</span>
        <span style={{ fontSize: 16, fontWeight: 650, color: palette.textStrong }}>
          {commandLabel(definition.name)}
        </span>
        <code style={{ fontFamily: MONOSPACE, color: palette.textMuted }}>{definition.name}</code>
        {definition.kind === 'block' && <Tag>{t('block · {end}', { end: `end${definition.name}` })}</Tag>}
      </div>
      <Typography.Paragraph style={{ margin: '6px 0 10px', color: palette.text }}>
        {commandText(definition.description)}
      </Typography.Paragraph>
      {definition.params.length > 0 && (
        <div className="mb-2">
          {variants.length > 0 && (
            <div style={{ fontWeight: 600, color: palette.textStrong, marginBottom: 4 }}>
              {t('For every {param}', { param: discriminator!.param })}
            </div>
          )}
          <ParamTable params={definition.params} />
        </div>
      )}
      {variants.length > 0 && (
        <div>
          <div style={{ fontWeight: 600, color: palette.textStrong, marginBottom: 4 }}>
            --{discriminator!.param}{' '}
            {discriminator!.required
              ? ''
              : discriminator!.omittedLabel
                ? t('(optional, default: {value})', { value: commandText(discriminator!.omittedLabel) })
                : t('(optional)')}
          </div>
          <div className="flex flex-col gap-2">
            {variants.map(([action, variant]) => {
              const isActive = action === activeVariant;
              return (
                <div
                  key={action}
                  ref={isActive ? active : undefined}
                  className="rounded-lg px-3 py-2"
                  style={{
                    background:
                      isActive || matches(action) || matches(variant.description ?? '')
                        ? palette.primarySoft
                        : palette.surface,
                    border: `1px solid ${isActive ? palette.primary : palette.border}`,
                  }}
                >
                  <div className="flex flex-wrap items-baseline gap-2">
                    <code
                      style={{ fontFamily: MONOSPACE, fontWeight: 600, color: palette.textStrong }}
                    >
                      {action}
                    </code>
                    <span style={{ color: palette.textMuted, fontSize: 12.5 }}>
                      {humanizeIdentifier(action)}
                    </span>
                    {isActive && (
                      <Tag color="processing" style={{ marginInlineEnd: 0 }}>
                        {t('used here')}
                      </Tag>
                    )}
                    {variant.description && (
                      <span style={{ color: palette.text, fontSize: 13 }}>
                        · {commandText(variant.description)}
                      </span>
                    )}
                  </div>
                  {variant.params.length > 0 && (
                    <div className="mt-1">
                      <ParamTable params={variant.params} />
                    </div>
                  )}
                  {variant.excludes && variant.excludes.length > 0 && (
                    <div className="mt-1" style={{ color: palette.textMuted, fontSize: 12.5 }}>
                      {t('Does not use: {params}', { params: variant.excludes.map((name) => `--${name}`).join(', ') })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {definition.allowsExtraParams && (
        <div style={{ color: palette.textMuted, fontSize: 12.5, marginTop: 8 }}>
          {t('Other --name:value parameters are accepted.')}
        </div>
      )}
      {definition.clauses?.map((clause) => (
        <ClauseBlock key={clause} clause={CLAUSE_DEFINITIONS[clause]} />
      ))}
      <Examples
        name={definition.name}
        activeVariant={activeVariant}
        discriminator={discriminator?.param}
      />
    </div>
  );
}
