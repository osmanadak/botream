import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Empty, Input, Modal, type InputRef } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import type { DeclaredVariable } from '@task1/shared';
import { palette } from '@/theme/themeConfig';

interface VariablePickerModalProps {
  open: boolean;
  variables: readonly DeclaredVariable[];
  onPick: (variable: DeclaredVariable) => void;
  onClose: () => void;
}

/** Keyboard-friendly variable chooser (opened with F2). ↑/↓ to move, Enter to insert, Esc to close. */
export function VariablePickerModal({ open, variables, onPick, onClose }: VariablePickerModalProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const searchRef = useRef<InputRef>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    // Focus after the modal animation has attached the input.
    const handle = window.setTimeout(() => searchRef.current?.focus(), 50);
    return () => window.clearTimeout(handle);
  }, [open]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase().replace(/^\$/, '');
    return needle ? variables.filter((variable) => variable.name.toLowerCase().includes(needle)) : variables;
  }, [query, variables]);

  const pick = (variable: DeclaredVariable | undefined) => {
    if (!variable) return;
    onPick(variable);
    onClose();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => Math.min(index + 1, filtered.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pick(filtered[active]);
    }
  };

  return (
    <Modal open={open} onCancel={onClose} footer={null} title="Insert variable" width={440} destroyOnHidden>
      <Input
        ref={searchRef}
        value={query}
        prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
        placeholder="Search variables"
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={handleKeyDown}
      />
      <div className="mt-3 max-h-80 overflow-auto" role="listbox">
        {filtered.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No matching variables" />}
        {filtered.map((variable, index) => (
          <button
            key={variable.name}
            type="button"
            role="option"
            aria-selected={index === active}
            onMouseEnter={() => setActive(index)}
            onClick={() => pick(variable)}
            className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border-0 px-3 py-2 text-left"
            style={{ background: index === active ? palette.primarySoft : 'transparent' }}
          >
            <span style={{ fontFamily: "'Cascadia Code', Consolas, monospace", color: '#b45309', fontWeight: 500 }}>
              ${variable.name}
            </span>
            <span style={{ color: palette.textSubtle, fontSize: 12 }}>
              {[variable.type, variable.source].filter(Boolean).join(' · ')}
            </span>
          </button>
        ))}
      </div>
      <div className="mt-3" style={{ color: palette.textSubtle, fontSize: 12 }}>
        ↑ ↓ to navigate · Enter to insert · Esc to close
      </div>
    </Modal>
  );
}
