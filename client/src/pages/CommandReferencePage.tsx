import { useMemo, useState } from 'react';
import { Anchor, Card, Empty, Input } from 'antd';
import { BookOutlined } from '@ant-design/icons';
import { COMMAND_CATEGORIES, COMMAND_DEFINITIONS, humanizeIdentifier, type CommandDefinition, type CommandName, type ParamDefinition } from '@task1/shared';
import { CommandDoc } from '@/components/CommandDocs/CommandDoc';
import { PageHeader } from '@/components/Common/PageHeader';
import { commandLabel } from '@/components/Editor/commandVisuals';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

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
        title={t('Command reference')}
        description={t('Every command of the task language with its actions and parameters, as the editor and the validator know them. Variables are written $name$, record fields $record.Field$.')}
        actions={<Input.Search allowClear placeholder={t('Search commands, actions, parameters…')} style={{ width: 340 }} onChange={(event) => setSearch(event.target.value)} />}
      />
      {groups.length === 0 ? (
        <Empty image={<BookOutlined style={{ fontSize: 44, color: palette.textSubtle }} />} description={t('Nothing matches "{search}"', { search })} />
      ) : (
        <div className="flex gap-6">
          <div className="min-w-0 flex-1">
            {groups.map((group) => (
              <section key={group.category} id={`cat-${group.category.replace(/\W+/g, '-')}`} className="mb-6">
                <h2 style={{ fontSize: 15, fontWeight: 650, color: palette.textStrong, margin: '0 0 10px' }}>{group.category}</h2>
                {group.commands.map((definition) => (
                  <Card key={definition.name} id={`cmd-${definition.name}`} size="small" className="mb-3" styles={{ body: { padding: '14px 18px' } }}>
                    <CommandDoc definition={definition} highlight={needle} />
                  </Card>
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
