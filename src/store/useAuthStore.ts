import { create } from 'zustand';
import { MMKV } from 'react-native-mmkv';
import { DEFAULT_SUPABASE_ANON_KEY, DEFAULT_SUPABASE_URL } from '../config/cloud';

const authStorage = new MMKV({ id: 'auth-store' });
const STORAGE_KEY = 'auth-config-v1';

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userId: string;
  email: string;
  fullName?: string;
}

export type SyncStatus = 'idle' | 'syncing' | 'ok' | 'error';

interface PersistedAuthData {
  cloudUrl: string;
  cloudAnonKey: string;
  session: AuthSession | null;
  autoSync: boolean;
  preferRemoteView: boolean;
  offlineSkipped: boolean;
  lastSyncAt: number | null;
}

interface AuthState extends PersistedAuthData {
  syncStatus: SyncStatus;
  syncError: string | null;
  setCloudConfig: (url: string, anonKey: string) => void;
  setSession: (session: AuthSession | null) => void;
  clearSession: () => void;
  setAutoSync: (enabled: boolean) => void;
  setPreferRemoteView: (enabled: boolean) => void;
  setOfflineSkipped: (skipped: boolean) => void;
  setSyncState: (status: SyncStatus, error?: string | null, syncedAt?: number) => void;
}

function loadAuth(): Partial<PersistedAuthData> {
  try {
    const raw = authStorage.getString(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<PersistedAuthData>;
  } catch {
    return {};
  }
}

function saveAuth(data: PersistedAuthData): void {
  try {
    authStorage.set(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage errors
  }
}

function snapshot(s: AuthState): PersistedAuthData {
  return {
    cloudUrl: s.cloudUrl,
    cloudAnonKey: s.cloudAnonKey,
    session: s.session,
    autoSync: s.autoSync,
    preferRemoteView: s.preferRemoteView,
    offlineSkipped: s.offlineSkipped,
    lastSyncAt: s.lastSyncAt,
  };
}

const initial = loadAuth();

export const useAuthStore = create<AuthState>((set, get) => ({
  cloudUrl: initial.cloudUrl ?? DEFAULT_SUPABASE_URL,
  cloudAnonKey: initial.cloudAnonKey ?? DEFAULT_SUPABASE_ANON_KEY,
  session: initial.session ?? null,
  autoSync: initial.autoSync ?? true,
  preferRemoteView: initial.preferRemoteView ?? false,
  offlineSkipped: initial.offlineSkipped ?? false,
  lastSyncAt: initial.lastSyncAt ?? null,
  syncStatus: 'idle',
  syncError: null,

  setCloudConfig: (url, anonKey) => {
    const cleanUrl = url.trim().replace(/\/+$/, '');
    const cleanKey = anonKey.trim();
    set({ cloudUrl: cleanUrl, cloudAnonKey: cleanKey });
    saveAuth({ ...snapshot(get()), cloudUrl: cleanUrl, cloudAnonKey: cleanKey });
  },

  setSession: (session) => {
    set({ session, syncError: null, offlineSkipped: false });
    saveAuth({ ...snapshot(get()), session, offlineSkipped: false });
  },

  clearSession: () => {
    set({
      session: null,
      preferRemoteView: false,
      syncStatus: 'idle',
      syncError: null,
    });
    saveAuth({ ...snapshot(get()), session: null, preferRemoteView: false });
  },

  setAutoSync: (autoSync) => {
    set({ autoSync });
    saveAuth({ ...snapshot(get()), autoSync });
  },

  setPreferRemoteView: (preferRemoteView) => {
    set({ preferRemoteView });
    saveAuth({ ...snapshot(get()), preferRemoteView });
  },

  setOfflineSkipped: (offlineSkipped) => {
    set({ offlineSkipped });
    saveAuth({ ...snapshot(get()), offlineSkipped });
  },

  setSyncState: (syncStatus, error = null, syncedAt) => {
    const nextLast = syncStatus === 'ok' ? syncedAt ?? Date.now() : get().lastSyncAt;
    set({ syncStatus, syncError: error, lastSyncAt: nextLast });
    if (syncStatus === 'ok') {
      saveAuth({ ...snapshot(get()), lastSyncAt: nextLast });
    }
  },
}));