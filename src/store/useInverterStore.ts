import { create } from 'zustand';
import { MMKV } from 'react-native-mmkv';

const storage = new MMKV({ id: 'inverter-store' });

export interface SavedInverter {
  id: string; // BLE Device ID / MAC address
  name: string;
  serviceUUID: string;
  writeCharUUID: string;
  notifyCharUUID: string;
}

interface InverterState {
  inverters: SavedInverter[];
  lastOpenedInverterId: string | null;
  addInverter: (inv: SavedInverter) => void;
  removeInverter: (id: string) => void;
  setLastOpened: (id: string) => void;
  getActiveInverter: () => SavedInverter | null;
}

function loadJson<T>(key: string, fallback: T): T {
  const raw = storage.getString(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const useInverterStore = create<InverterState>((set, get) => ({
  inverters: loadJson<SavedInverter[]>('inverters', []),
  lastOpenedInverterId: storage.getString('lastOpenedInverterId') ?? null,

  addInverter: (inv) => {
    const next = [...get().inverters.filter((i) => i.id !== inv.id), inv];
    storage.set('inverters', JSON.stringify(next));
    storage.set('lastOpenedInverterId', inv.id);
    set({ inverters: next, lastOpenedInverterId: inv.id });
  },

  removeInverter: (id) => {
    const next = get().inverters.filter((i) => i.id !== id);
    const active =
      get().lastOpenedInverterId === id
        ? next[0]?.id ?? null
        : get().lastOpenedInverterId;
    storage.set('inverters', JSON.stringify(next));
    if (active) storage.set('lastOpenedInverterId', active);
    else storage.delete('lastOpenedInverterId');
    set({ inverters: next, lastOpenedInverterId: active });
  },

  setLastOpened: (id) => {
    storage.set('lastOpenedInverterId', id);
    set({ lastOpenedInverterId: id });
  },

  getActiveInverter: () => {
    const { inverters, lastOpenedInverterId } = get();
    return inverters.find((i) => i.id === lastOpenedInverterId) ?? inverters[0] ?? null;
  },
}));
