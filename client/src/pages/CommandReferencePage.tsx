import { useMemo, useState } from 'react';
import { Anchor, Card, Empty, Input, Tag, Typography } from 'antd';
import { BookOutlined } from '@ant-design/icons';
import {
  CLAUSE_DEFINITIONS,
  COMMAND_CATEGORIES,
  COMMAND_DEFINITIONS,
  humanizeIdentifier,
  type ClauseDefinition,
  type CommandDefinition,
  type CommandName,
  type ParamDefinition,
} from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { commandIcon, commandLabel } from '@/components/Editor/commandVisuals';
import { palette } from '@/theme/themeConfig';

const MONOSPACE = "'Cascadia Code', Consolas, monospace";

const KIND_TEXT: Record<ParamDefinition['kind'], string> = {
  string: 'text',
  number: 'number',
  boolean: 'true / false',
  enum: 'one of',
  identifier: 'variable name',
  variable: '$variable$',
  expression: 'condition',
  value: 'value or $variable$',
  keys: 'keys',
};

/** Every word of a command's text that a search can hit: name, label, description, actions, params. */
function searchText(definition: CommandDefinition): string {
  const parts: string[] = [definition.name, commandLabel(definition.name), definition.description, definition.category];
  const collect = (params: readonly ParamDefinition[]) => {
    for (const param of params) parts.push(param.name, param.description ?? '', ...(param.values ?? []));
  };
  collect(definition.params);
  for (const [action, variant] of Object.entries(definition.discriminator?.variants ?? {})) {
    parts.push(action, humanizeIdentifier(action), variant.description ?? '');
    collect(variant.params);
  }
  return parts.join(' ').toLowerCase();
}

function ParamRow({ param }: { param: ParamDefinition }) {
  if (param.hidden) return null;
  return (
    <tr>
      <td style={{ verticalAlign: 'top', padding: '3px 12px 3px 0', whiteSpace: 'nowrap' }}>
        <code style={{ fontFamily: MONOSPACE, fontSize: 12.5, color: palette.textStrong }}>--{param.name}</code>
        {param.required ? (
          <Tag color="red" style={{ marginInlineStart: 6, marginInlineEnd: 0, fontSize: 11, lineHeight: '16px' }}>
            required
          </Tag>
        ) : null}
      </td>
      <td style={{ verticalAlign: 'top', padding: '3px 12px 3px 0', whiteSpace: 'nowrap', color: palette.textMuted, fontSize: 12.5 }}>
        {param.kind === 'enum' && param.values ? param.values.join(' | ') : KIND_TEXT[param.kind]}
        {param.default !== undefined && <div style={{ color: palette.textSubtle }}>default {param.default}</div>}
      </td>
      <td style={{ verticalAlign: 'top', padding: '3px 0', color: palette.text, fontSize: 13 }}>{param.description ?? ''}</td>
    </tr>
  );
}

function ParamTable({ params }: { params: readonly ParamDefinition[] }) {
  const shown = params.filter((param) => !param.hidden);
  if (shown.length === 0) return <span style={{ color: palette.textSubtle, fontSize: 13 }}>No parameters</span>;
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
        <code style={{ fontFamily: MONOSPACE }}>{clause.name}</code> <span style={{ color: palette.textMuted, fontWeight: 400 }}>{clause.repeatable ? '(may repeat)' : ''}</span>
      </div>
      <ParamTable params={clause.params} />
    </div>
  );
}

function CommandCard({ definition, highlight }: { definition: CommandDefinition; highlight: string }) {
  const { discriminator } = definition;
  const variants = Object.entries(discriminator?.variants ?? {});
  const matches = (text: string) => highlight.length > 0 && text.toLowerCase().includes(highlight);
  return (
    <Card id={`cmd-${definition.name}`} size="small" className="mb-3" styles={{ body: { padding: '14px 18px' } }}>
      <div className="flex items-center gap-2">
        <span style={{ color: palette.primary, fontSize: 18 }}>{commandIcon(definition.name)}</span>
        <span style={{ fontSize: 16, fontWeight: 650, color: palette.textStrong }}>{commandLabel(definition.name)}</span>
        <code style={{ fontFamily: MONOSPACE, color: palette.textMuted }}>{definition.name}</code>
        {definition.kind === 'block' && <Tag>block · end{definition.name}</Tag>}
      </div>
      <Typography.Paragraph style={{ margin: '6px 0 10px', color: palette.text }}>{definition.description}</Typography.Paragraph>
      {definition.params.length > 0 && (
        <div className="mb-2">
          {variants.length > 0 && <div style={{ fontWeight: 600, color: palette.textStrong, marginBottom: 4 }}>For every {discriminator!.param}</div>}
          <ParamTable params={definition.params} />
        </div>
      )}
      {variants.length > 0 && (
        <div>
          <div style={{ fontWeight: 600, color: palette.textStrong, marginBottom: 4 }}>
            --{discriminator!.param} {discriminator!.required ? '' : `(optional${discriminator!.omittedLabel ? `, default: ${discriminator!.omittedLabel}` : ''})`}
          </div>
          <div className="flex flex-col gap-2">
            {variants.map(([action, variant]) => (
              <div key={action} className="rounded-lg px-3 py-2" style={{ background: matches(action) || matches(variant.description ?? '') ? palette.primarySoft : palette.surface, border: `1px solid ${palette.border}` }}>
                <div className="flex flex-wrap items-baseline gap-2">
                  <code style={{ fontFamily: MONOSPACE, fontWeight: 600, color: palette.textStrong }}>{action}</code>
                  <span style={{ color: palette.textMuted, fontSize: 12.5 }}>{humanizeIdentifier(action)}</span>
                  {variant.description && <span style={{ color: palette.text, fontSize: 13 }}>· {variant.description}</span>}
                </div>
                {variant.params.length > 0 && (
                  <div className="mt-1">
                    <ParamTable params={variant.params} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {definition.allowsExtraParams && <div style={{ color: palette.textMuted, fontSize: 12.5, marginTop: 8 }}>Other --name:value parameters are accepted.</div>}
      {definition.clauses?.map((clause) => <ClauseBlock key={clause} clause={CLAUSE_DEFINITIONS[clause]} />)}
    </Card>
  );
}

/** Every command with its actions and parameters, built from the same definitions the editor and the validator use. */
export default function CommandReferencePage() {
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const definitions = useMemo(() => Object.values(COMMAND_DEFINITIONS) as CommandDefinition[], []);
  const texts = useMemo(() => new Map(definitions.map((definition) => [definition.name, searchText(definition)])), [definitions]);
  const shown = needle ? definitions.filter((definition) => texts.get(definition.name)!.includes(needle)) : definitions;
  const groups = COMMAND_CATEGORIES.map((category) => ({ category, commands: shown.filter((definition) => definition.category === category) })).filter((group) => group.commands.length > 0);

  return (
    <div>
      <PageHeader
        title="Command reference"
        description="Every command of the task language with its actions and parameters, as the editor and the validator know them. Variables are written $name$, record fields $record.Field$."
        actions={<Input.Search allowClear placeholder="Search commands, actions, parameters…" style={{ width: 340 }} onChange={(event) => setSearch(event.target.value)} />}
      />
      {groups.length === 0 ? (
        <Empty image={<BookOutlined style={{ fontSize: 44, color: palette.textSubtle }} />} description={`Nothing matches "${search}"`} />
      ) : (
        <div className="flex gap-6">
          <div className="min-w-0 flex-1">
            {groups.map((group) => (
              <section key={group.category} id={`cat-${group.category.replace(/\W+/g, '-')}`} className="mb-6">
                <h2 style={{ fontSize: 15, fontWeight: 650, color: palette.textStrong, margin: '0 0 10px' }}>{group.category}</h2>
                {group.commands.map((definition) => (
                  <CommandCard key={definition.name} definition={definition} highlight={needle} />
                ))}
              </section>
            ))}
          </div>
          <div className="hidden w-56 shrink-0 xl:block">
            <Anchor
              affix
              offsetTop={16}
              items={groups.map((group) => ({
                key: group.category,
                href: `#cat-${group.category.replace(/\W+/g, '-')}`,
                title: group.category,
                children: group.commands.map((definition) => ({ key: definition.name, href: `#cmd-${definition.name}`, title: commandLabel(definition.name as CommandName) })),
              }))}
            />
          </div>
        </div>
      )}
    </div>
  );
}
