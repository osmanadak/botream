import { useEffect, useRef, useState } from 'react';

/**
 * Local editing state for a value that lives as DSL text elsewhere (the command param). Edits
 * update the state and emit the serialized text; the state is rebuilt only when the text changes
 * from outside (undo, code view), so half-finished rows (an empty key, a new empty item) survive.
 */
export function useSyncedValue<T>(
  value: string | undefined,
  parse: (value: string | undefined) => T,
  serialize: (state: T) => string | undefined,
  onChange: (value: string | undefined) => void,
): [T, (next: T) => void] {
  const [state, setState] = useState(() => parse(value));
  const emitted = useRef(value);

  useEffect(() => {
    if (value === emitted.current) return;
    emitted.current = value;
    setState(parse(value));
    // `parse` is a pure function of the text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const update = (next: T) => {
    setState(next);
    const text = serialize(next);
    emitted.current = text;
    onChange(text);
  };
  return [state, update];
}
