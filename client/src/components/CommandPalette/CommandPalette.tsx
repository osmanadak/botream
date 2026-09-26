import { useMemo, useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { Input, Tooltip } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { COMMAND_CATEGORIES, COMMAND_DEFINITIONS, COMMAND_NAMES, type CommandName } from '@task1/shared';
import { CommandIconTile, commandLabel } from '@/components/Editor/commandVisuals';
import { editorActions } from '@/components/Editor/editorActions';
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
              <PaletteItem key={type} type={type} />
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
