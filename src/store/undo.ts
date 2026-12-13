/**
 * Five seconds to take back a delete. The item disappears at once; the real
 * delete is sent only when the time runs out (or another delete, or leaving
 * the app, closes the window early).
 */
import { AppState } from 'react-native';
import { create } from 'zustand';

export const UNDO_MS = 5000;

type Pending = { key: number; label: string; commit: () => void; restore: () => void };

type UndoState = {
  current: Pending | null;
  push: (label: string, commit: () => void, restore: () => void) => void;
  undo: () => void;
  /** Sends the waiting delete now. */
  flush: () => void;
};

let timer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

export const useUndo = create<UndoState>((set, get) => ({
  current: null,

  push: (label, commit, restore) => {
    get().flush();
    const key = ++seq;
    set({ current: { key, label, commit, restore } });
    timer = setTimeout(() => { if (get().current?.key === key) get().flush(); }, UNDO_MS);
  },

  undo: () => {
    const c = get().current;
    if (!c) return;
    if (timer) clearTimeout(timer);
    timer = null;
    set({ current: null });
    c.restore();
  },

  flush: () => {
    const c = get().current;
    if (!c) return;
    if (timer) clearTimeout(timer);
    timer = null;
    set({ current: null });
    c.commit();
  },
}));

AppState.addEventListener('change', (s) => { if (s === 'background') useUndo.getState().flush(); });
