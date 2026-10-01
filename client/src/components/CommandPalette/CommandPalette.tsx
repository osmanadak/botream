import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { App, Button, Input, Tooltip } from 'antd';
import { DownOutlined, SearchOutlined } from '@ant-design/icons';
import { create } from 'zustand';
import {
  COMMAND_CATEGORIES,
  COMMAND_DEFINITIONS,
  COMMAND_NAMES,
  type ClauseName,
  type CommandCategory,
  type CommandName,
} from '@task1/shared';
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
        <span style={{ fontSize: 13, color: palette.text, fontWeight: 500 }}>
          {commandLabel(type)}
        </span>
      </button>
    </Tooltip>
  );
}

/** Sections shown right after their block in the palette. */
const SECTIONS: Partial<Record<CommandName, readonly ClauseName[]>> = {
  if: ['elseif', 'else'],
  try: ['catch', 'finally'],
};

const SECTION_HELP: Record<ClauseName, string> = {
  elseif:
    'Adds an else if section to the selected If block (or drag it onto one): checked when the conditions above did not match.',
  else: 'Adds an else section to the selected If block (or drag it onto one): runs when no condition matched.',
  catch:
    'Adds a catch section to the selected Try block (or drag it onto one): runs when a command in the try section fails.',
  finally:
    'Adds a finally section to the selected Try block (or drag it onto one): always runs at the end, error or not.',
};

function SectionItem({ clause }: { clause: ClauseName }) {
  const { message } = App.useApp();
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({
    id: `palette-clause:${clause}`,
    data: { source: 'clause', clause },
  });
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

/**
 * Which groups the user opened. Kept outside the component, so switching to the Variables tab
 * and back does not close them; all groups start closed.
 */
const useOpenGroups = create<{
  open: ReadonlySet<CommandCategory>;
  toggle: (group: CommandCategory) => void;
  setAll: (open: boolean) => void;
}>()((set) => ({
  open: new Set(),
  toggle: (group) =>
    set((state) => {
      const open = new Set(state.open);
      if (open.has(group)) open.delete(group);
      else open.add(group);
      return { open };
    }),
  setAll: (open) => set({ open: new Set(open ? COMMAND_CATEGORIES : []) }),
}));

/**
 * One group of the palette: a bordered card whose header opens and closes it; the commands
 * sit inside the card, so it is clear what belongs together.
 */
function GroupCard({
  category,
  count,
  open,
  onToggle,
  children,
}: {
  category: CommandCategory;
  count: number;
  open: boolean;
  onToggle?: () => void;
  children: ReactNode;
}) {
  return (
    <section
      // shrink-0: in the scrolling column, open cards keep their height instead of squeezing their commands.
      className="shrink-0 overflow-hidden rounded-lg"
      style={{
        border: `1px solid ${open ? '#d0d5dd' : palette.border}`,
        background: palette.surface,
      }}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-2 border-0 px-3 py-2 text-left hover:bg-gray-50"
        style={{
          background: open ? '#f9fafb' : 'transparent',
          borderBottom: open ? `1px solid ${palette.border}` : '1px solid transparent',
        }}
      >
        <span
          className="flex-1"
          style={{ fontSize: 13, fontWeight: 600, color: palette.textStrong }}
        >
          {category}
        </span>
        <span style={{ fontSize: 12, color: palette.textSubtle }}>{count}</span>
        <DownOutlined
          style={{
            fontSize: 10,
            color: palette.textSubtle,
            transform: open ? undefined : 'rotate(-90deg)',
            transition: 'transform 120ms',
          }}
        />
      </button>
      {open && <div className="p-1">{children}</div>}
    </section>
  );
}

export function CommandPalette() {
  const [query, setQuery] = useState('');
  const { open, toggle, setAll } = useOpenGroups();
  const searching = query.trim() !== '';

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
          (SECTIONS[name] ?? []).some(
            (clause) =>
              clause.includes(needle) || commandLabel(clause).toLowerCase().includes(needle),
          ) ||
          commandLabel(name).toLowerCase().includes(needle) ||
          definition.description.toLowerCase().includes(needle)
        );
      }),
    })).filter((group) => group.commands.length > 0);
  }, [query]);

  return (
    <div className="flex h-full flex-col">
      <div className="px-3 pt-3 pb-1">
        <Input
          allowClear
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
          placeholder="Search commands"
        />
      </div>
      {!searching && (
        <div className="flex justify-end gap-1 px-3 pb-1">
          <Button size="small" type="link" className="px-1" onClick={() => setAll(true)}>
            Expand all
          </Button>
          <Button size="small" type="link" className="px-1" onClick={() => setAll(false)}>
            Collapse all
          </Button>
        </div>
      )}
      <div className="flex flex-1 flex-col gap-1.5 overflow-auto px-3 pt-1 pb-4">
        {groups.map((group) => {
          // While searching, every group with a match is open.
          const isOpen = searching || open.has(group.category);
          return (
            <GroupCard
              key={group.category}
              category={group.category}
              // Sections (else if, catch…) are items of the group too.
              count={group.commands.reduce(
                (total, type) => total + 1 + (SECTIONS[type]?.length ?? 0),
                0,
              )}
              open={isOpen}
              onToggle={searching ? undefined : () => toggle(group.category)}
            >
              {group.commands.map((type) => (
                <Fragment key={type}>
                  <PaletteItem type={type} />
                  {(SECTIONS[type] ?? [])
                    .filter(
                      (clause) =>
                        !query.trim() ||
                        type.includes(query.trim().toLowerCase()) ||
                        commandLabel(clause).toLowerCase().includes(query.trim().toLowerCase()),
                    )
                    .map((clause) => (
                      <SectionItem key={clause} clause={clause} />
                    ))}
                </Fragment>
              ))}
            </GroupCard>
          );
        })}
        {groups.length === 0 && (
          <div
            className="px-3 py-8 text-center"
            style={{ color: palette.textSubtle, fontSize: 13 }}
          >
            No commands match “{query}”
          </div>
        )}
      </div>
    </div>
  );
}
