import { create } from "zustand";

export type ToastKind = "capture" | "error" | "info";

export interface Toast {
  id: string;
  kind: ToastKind;
  title: string;
  detail?: string;
  /** Absolute path of a captured frame, enables "Show in folder". */
  path?: string;
  mode?: "raw" | "subs";
  createdAt: number;
}

interface UiStore {
  toasts: Toast[];
  captureFlash: number;
  pushToast: (toast: Omit<Toast, "id" | "createdAt">) => string;
  dismissToast: (id: string) => void;
  triggerFlash: () => void;
}

let counter = 0;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

export const useUiStore = create<UiStore>((set, get) => ({
  toasts: [],
  captureFlash: 0,

  pushToast: (toast) => {
    const id = `toast-${Date.now()}-${counter++}`;
    const entry: Toast = { ...toast, id, createdAt: Date.now() };
    set((state) => ({ toasts: [...state.toasts.slice(-3), entry] }));

    const ttl = toast.kind === "error" ? 7_000 : 4_500;
    const timer = setTimeout(() => {
      timers.delete(id);
      get().dismissToast(id);
    }, ttl);
    timers.set(id, timer);
    return id;
  },

  dismissToast: (id) => {
    const timer = timers.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.delete(id);
    }
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },

  triggerFlash: () => set((state) => ({ captureFlash: state.captureFlash + 1 })),
}));
