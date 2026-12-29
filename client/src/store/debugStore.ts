import { create } from 'zustand';
import type { DebugState } from '@botream/shared';
import { debugService } from '@/services/debugService';

const STORAGE_KEY = 'botream.breakpoints';
/** The key before the project was renamed: breakpoints set then are still read. */
const OLD_STORAGE_KEY = 'task1.breakpoints';

/** Breakpoints per task id, kept in this browser (they are a personal working aid, not part of the task). */
function loadBreakpoints(): Record<string, string[]> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(OLD_STORAGE_KEY) ?? '{}');
    return typeof stored === 'object' && stored !== null ? (stored as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function saveBreakpoints(breakpoints: Record<string, string[]>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(breakpoints));
  } catch {
    // Private mode or full storage: breakpoints then last for this page only.
  }
}

interface DebugSession {
  executionId: string;
  taskId: number;
}

interface DebugStoreState {
  breakpoints: Record<string, string[]>;
  /** The debug run started from this editor, until it finishes. */
  session: DebugSession | null;
  /** Where the run is stopped; null while it runs. */
  paused: DebugState | null;
  toggleBreakpoint: (taskId: number, commandId: string) => void;
  /** Adds the breakpoint on every id, or removes them all when every id has one. */
  toggleBreakpoints: (taskId: number, commandIds: readonly string[]) => void;
  clearBreakpoints: (taskId: number) => void;
  startSession: (executionId: string, taskId: number) => void;
  setPaused: (state: DebugState | null) => void;
  endSession: () => void;
}

export const useDebugStore = create<DebugStoreState>()((set, get) => {
  /** Stores new breakpoints and hands them to a running debug session of the same task. */
  const update = (taskId: number, ids: string[]) => {
    const breakpoints: Record<string, string[]> = { ...get().breakpoints, [taskId]: ids };
    if (ids.length === 0) delete breakpoints[taskId];
    saveBreakpoints(breakpoints);
    set({ breakpoints });
    const { session } = get();
    if (session?.taskId === taskId) void debugService.send({ executionId: session.executionId, breakpoints: ids });
  };

  return {
    breakpoints: loadBreakpoints(),
    session: null,
    paused: null,
    toggleBreakpoint: (taskId, commandId) => {
      const current = get().breakpoints[taskId] ?? [];
      update(taskId, current.includes(commandId) ? current.filter((id) => id !== commandId) : [...current, commandId]);
    },
    toggleBreakpoints: (taskId, commandIds) => {
      const current = get().breakpoints[taskId] ?? [];
      const allSet = commandIds.every((id) => current.includes(id));
      update(taskId, allSet ? current.filter((id) => !commandIds.includes(id)) : [...new Set([...current, ...commandIds])]);
    },
    clearBreakpoints: (taskId) => update(taskId, []),
    startSession: (executionId, taskId) => set({ session: { executionId, taskId }, paused: null }),
    setPaused: (paused) => set({ paused }),
    endSession: () => set({ session: null, paused: null }),
  };
});

/** Breakpoints of a task (stable empty array when there are none). */
const NONE: readonly string[] = [];
export function selectBreakpoints(taskId: number | null) {
  return (state: DebugStoreState): readonly string[] => (taskId === null ? NONE : (state.breakpoints[taskId] ?? NONE));
}
