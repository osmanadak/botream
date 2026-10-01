import { Fragment, useMemo, useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { App, Input, Tooltip } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { COMMAND_CATEGORIES, COMMAND_DEFINITIONS, COMMAND_NAMES, type ClauseName, type CommandName } from '@task1/shared';
import { ClauseIconTile, CommandIconTile, commandLabel } from '@/components/Editor/commandVisuals';
import { editorActions } from '@/components/Editor/editorActions';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';

function PaletteItem({ type }: { type: CommandName }) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({
    id: `palette:${type}`,
    data: { source: 'palette', type },
  });
  const definition = COMMAND_DEFINITIONS[type];

  return (
    <Tooltip title={definition.description} placement="right" mouseEnterDelay={0.6}>
      <button
        ref={setNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        onClick={() => editorActions.add(type)}
        className="flex w-full cursor-grab items-center gap-2.5 rounded-lg border-0 px-2 py-1.5 text-left hover:bg-gray-100 active:cursor-grabbing"
        style={{ background: 'transparent', opacity: isDragging ? 0.5 : 1 }}
      >
        <CommandIconTile type={type} size={24} />
        <span style={{ fontSize: 13, color: palette.text, fontWeight: 500 }}>{commandLabel(type)}</span>
      </button>
    </Tooltip>
  );
}

/** Sections shown right after their block in the palette. */
const SECTIONS: Partial<Record<CommandName, readonly ClauseName[]>> = { if: ['elseif', 'else'], try: ['catch', 'finally'] };

const SECTION_HELP: Record<ClauseName, string> = {
  elseif: 'Adds an else if section to the selected If block (or drag it onto one): checked when the conditions above did not match.',
  else: 'Adds an else section to the selected If block (or drag it onto one): runs when no condition matched.',
  catch: 'Adds a catch section to the selected Try block (or drag it onto one): runs when a command in the try section fails.',
  finally: 'Adds a finally section to the selected Try block (or drag it onto one): always runs at the end, error or not.',
};

function SectionItem({ clause }: { clause: ClauseName }) {
  const { message } = App.useApp();
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `palette-clause:${clause}`, data: { source: 'clause', clause } });
  return (
    <Tooltip title={SECTION_HELP[clause]} placement="right" mouseEnterDelay={0.4}>
      <button
        ref={setNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        onClick={() => {
          const problem = editorActions.addClauseNear(useEditorStore.getState().selectedId, clause);
          if (problem) message.info(problem);
        }}
        className="flex w-full cursor-grab items-center gap-2.5 rounded-lg border-0 py-1.5 pr-2 pl-6 text-left hover:bg-gray-100 active:cursor-grabbing"
        style={{ background: 'transparent', opacity: isDragging ? 0.5 : 1 }}
      >
        <ClauseIconTile type={clause} size={20} />
        <span style={{ fontSize: 13, color: palette.text }}>{commandLabel(clause)}</span>
      </button>
    </Tooltip>
  );
}

export function CommandPalette() {
  const [query, setQuery] = useState('');

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return COMMAND_CATEGORIES.map((category) => ({
      category,
      commands: COMMAND_NAMES.filter((name) => {
        const definition = COMMAND_DEFINITIONS[name];
        if (definition.category !== category) return false;
        if (!needle) return true;
        return (
          name.includes(needle) ||
          // "else", "catch"… find their block too.
          (SECTIONS[name] ?? []).some((clause) => clause.includes(needle) || commandLabel(clause).toLowerCase().includes(needle)) ||
          commandLabel(name).toLowerCase().includes(needle) ||
          definition.description.toLowerCase().includes(needle)
        );
      }),
    })).filter((group) => group.commands.length > 0);
  }, [query]);

  return (
    <div className="flex h-full flex-col">
      <div className="px-3 pt-3 pb-2">
        <Input
          allowClear
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
          placeholder="Search commands"
        />
      </div>
      <div className="flex-1 overflow-auto px-2 pb-4">
        {groups.map((group) => (
          <section key={group.category} className="mt-3">
            <div
              className="px-2 pb-1"
              style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', color: palette.textSubtle }}
            >
              {group.category.toUpperCase()}
            </div>
            {group.commands.map((type) => (
              <Fragment key={type}>
                <PaletteItem type={type} />
                {(SECTIONS[type] ?? [])
                  .filter((clause) => !query.trim() || type.includes(query.trim().toLowerCase()) || commandLabel(clause).toLowerCase().includes(query.trim().toLowerCase()))
                  .map((clause) => (
                    <SectionItem key={clause} clause={clause} />
                  ))}
              </Fragment>
            ))}
          </section>
        ))}
        {groups.length === 0 && (
          <div className="px-3 py-8 text-center" style={{ color: palette.textSubtle, fontSize: 13 }}>
            No commands match “{query}”
          </div>
        )}
      </div>
    </div>
  );
}
