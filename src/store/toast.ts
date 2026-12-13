/**
 * A short confirmation after saving, with one action ("Petrol saved · Split
 * 50/50 · Change"). It catches a wrong tap while it is still fresh.
 */
import { create } from 'zustand';

export const TOAST_MS = 7000;

type Toast = { key: number; label: string; action?: { label: string; run: () => void } };

type ToastState = {
  current: Toast | null;
  show: (label: string, action?: Toast['action']) => void;
  hide: () => void;
};

let timer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

export const useToast = create<ToastState>((set, get) => ({
  current: null,
  show: (label, action) => {
    if (timer) clearTimeout(timer);
    const key = ++seq;
    set({ current: { key, label, action } });
    timer = setTimeout(() => { if (get().current?.key === key) set({ current: null }); }, TOAST_MS);
  },
  hide: () => {
    if (timer) clearTimeout(timer);
    timer = null;
    set({ current: null });
  },
}));
