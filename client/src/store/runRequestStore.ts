import { create } from 'zustand';

export interface RunRequest {
  mode: 'run' | 'debug';
  /** Run from here: the main-level command (or step) the run starts at. */
  startAt?: string;
  /** Run to here (debug): the run stops before this command, without a lasting breakpoint. */
  stopAt?: string;
}

interface RunRequestState {
  request: RunRequest | null;
  /** Asks the task editor page to open its Run / Debug dialog (from a block's menu). */
  ask: (request: RunRequest) => void;
  clear: () => void;
}

export const useRunRequestStore = create<RunRequestState>()((set) => ({
  request: null,
  ask: (request) => set({ request }),
  clear: () => set({ request: null }),
}));
