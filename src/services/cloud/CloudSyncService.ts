import { useAuthStore, AuthSession } from '../../store/useAuthStore';
import {
  DailyYieldRecord,
  TelemetryData,
  useTelemetryStore,
} from '../../store/useTelemetryStore';

function getConfig(): { url: string; key: string } | null {
  const { cloudUrl, cloudAnonKey } = useAuthStore.getState();
  if (!cloudUrl || !cloudAnonKey) return null;
  return { url: cloudUrl.replace(/\/+$/, ''), key: cloudAnonKey };
}

function parseError(json: any, fallback: string): string {
  return (
    json?.error_description ||
    json?.msg ||
    json?.message ||
    json?.error ||
    fallback
  );
}

function toSession(data: any): AuthSession {
  const expiresInSec = Number(data?.expires_in ?? 3600);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + Math.max(60, expiresInSec - 60) * 1000,
    userId: data.user?.id ?? '',
    email: data.user?.email ?? '',
    fullName: data.user?.user_metadata?.full_name,
  };
}

export function isCloudConfigured(): boolean {
  return getConfig() !== null;
}

export async function signUpWithEmail(
  email: string,
  password: string,
  fullName: string,
): Promise<{ ok: boolean; needsEmailConfirm?: boolean; error?: string }> {
  const cfg = getConfig();
  if (!cfg) {
    return { ok: false, error: 'Add your Supabase Project URL and Anon Key in Cloud Settings first.' };
  }
  try {
    const res = await fetch(`${cfg.url}/auth/v1/signup`, {
      method: 'POST',
      headers: {
        apikey: cfg.key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: email.trim(),
        password,
        data: { full_name: fullName.trim() },
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: parseError(data, `Signup failed (HTTP ${res.status})`) };
    }
    if (data?.access_token && data?.user?.id) {
      useAuthStore.getState().setSession(toSession(data));
      return { ok: true, needsEmailConfirm: false };
    }
    return { ok: true, needsEmailConfirm: true };
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'Network error while creating account.' };
  }
}

export async function signInWithEmail(
  email: string,
  password: string,
): Promise<{ ok: boolean; error?: string }> {
  const cfg = getConfig();
  if (!cfg) {
    return { ok: false, error: 'Add your Supabase Project URL and Anon Key in Cloud Settings first.' };
  }
  try {
    const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: cfg.key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: email.trim(),
        password,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data?.access_token) {
      return { ok: false, error: parseError(data, `Login failed (HTTP ${res.status})`) };
    }
    useAuthStore.getState().setSession(toSession(data));
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'Network error while signing in.' };
  }
}

async function ensureFreshToken(): Promise<AuthSession | null> {
  const cfg = getConfig();
  const session = useAuthStore.getState().session;
  if (!cfg || !session) return null;
  if (Date.now() < session.expiresAt) return session;

  try {
    const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: cfg.key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: session.refreshToken }),
    });
    const data = await res.json();
    if (!res.ok || !data?.access_token) {
      useAuthStore.getState().clearSession();
      return null;
    }
    const next = toSession(data);
    useAuthStore.getState().setSession(next);
    return next;
  } catch {
    return session;
  }
}

export async function signOutCloud(): Promise<void> {
  const cfg = getConfig();
  const session = useAuthStore.getState().session;
  if (cfg && session) {
    try {
      await fetch(`${cfg.url}/auth/v1/logout`, {
        method: 'POST',
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${session.accessToken}`,
        },
      });
    } catch {
      // Clear local session regardless
    }
  }
  useAuthStore.getState().clearSession();
}

export async function pushSnapshotToCloud(
  inverterId: string,
  inverterName: string,
  telemetry: TelemetryData,
  dailyLogs: DailyYieldRecord[],
): Promise<{ ok: boolean; error?: string }> {
  const cfg = getConfig();
  if (!cfg) return { ok: false, error: 'Cloud server not configured.' };
  const session = await ensureFreshToken();
  if (!session) return { ok: false, error: 'Sign in to sync data.' };

  const authStore = useAuthStore.getState();
  authStore.setSyncState('syncing', null);

  try {
    const snapRes = await fetch(
      `${cfg.url}/rest/v1/inverter_snapshots?on_conflict=user_id,inverter_id`,
      {
        method: 'POST',
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify({
          user_id: session.userId,
          inverter_id: inverterId,
          inverter_name: inverterName,
          payload: telemetry,
          recorded_at: new Date(telemetry.lastUpdated ?? Date.now()).toISOString(),
          updated_at: new Date().toISOString(),
        }),
      },
    );
    if (!snapRes.ok) {
      const msg = `Snapshot upload failed (HTTP ${snapRes.status})`;
      authStore.setSyncState('error', msg);
      return { ok: false, error: msg };
    }

    const recentLogs = dailyLogs.slice(0, 62);
    if (recentLogs.length > 0) {
      const rows = recentLogs.map((r) => ({
        user_id: session.userId,
        inverter_id: inverterId,
        log_date: r.date,
        yield_kwh: r.yieldKwh,
        peak_solar_w: r.peakSolarW,
        peak_load_w: r.peakLoadW,
        total_yield_kwh: r.totalYieldKwh,
        source: r.source,
        updated_at: new Date(r.updatedAt || Date.now()).toISOString(),
      }));
      await fetch(
        `${cfg.url}/rest/v1/daily_yield_logs?on_conflict=user_id,inverter_id,log_date`,
        {
          method: 'POST',
          headers: {
            apikey: cfg.key,
            Authorization: `Bearer ${session.accessToken}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=minimal',
          },
          body: JSON.stringify(rows),
        },
      );
    }

    authStore.setSyncState('ok', null, Date.now());
    return { ok: true };
  } catch (e: any) {
    const msg = e?.message ?? 'Upload failed.';
    authStore.setSyncState('error', msg);
    return { ok: false, error: msg };
  }
}

export async function fetchLatestFromCloud(
  inverterId?: string,
): Promise<{ ok: boolean; error?: string; inverterName?: string }> {
  const cfg = getConfig();
  if (!cfg) return { ok: false, error: 'Cloud server not configured.' };
  const session = await ensureFreshToken();
  if (!session) return { ok: false, error: 'Sign in first to load remote data.' };

  const authStore = useAuthStore.getState();
  authStore.setSyncState('syncing', null);

  try {
    const filter = inverterId
      ? `&inverter_id=eq.${encodeURIComponent(inverterId)}`
      : '';
    const res = await fetch(
      `${cfg.url}/rest/v1/inverter_snapshots?select=*&user_id=eq.${session.userId}${filter}&order=updated_at.desc&limit=1`,
      {
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${session.accessToken}`,
        },
      },
    );
    if (!res.ok) {
      const msg = `Remote fetch failed (HTTP ${res.status})`;
      authStore.setSyncState('error', msg);
      return { ok: false, error: msg };
    }
    const snaps = await res.json();
    if (!Array.isArray(snaps) || snaps.length === 0) {
      authStore.setSyncState('idle', null);
      return { ok: false, error: 'No cloud readings uploaded yet for this account.' };
    }

    const latest = snaps[0];
    const recordedAt = Date.parse(latest.recorded_at || latest.updated_at) || Date.now();
    const targetInvId = latest.inverter_id;

    let remoteLogs: DailyYieldRecord[] = [];
    const logsRes = await fetch(
      `${cfg.url}/rest/v1/daily_yield_logs?select=*&user_id=eq.${session.userId}&inverter_id=eq.${encodeURIComponent(targetInvId)}&order=log_date.desc&limit=90`,
      {
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${session.accessToken}`,
        },
      },
    );
    if (logsRes.ok) {
      const rawLogs = await logsRes.json();
      if (Array.isArray(rawLogs)) {
        remoteLogs = rawLogs.map((r: any) => ({
          date: String(r.log_date),
          yieldKwh: Number(r.yield_kwh ?? 0),
          peakSolarW: Number(r.peak_solar_w ?? 0),
          peakLoadW: Number(r.peak_load_w ?? 0),
          totalYieldKwh: r.total_yield_kwh === null ? null : Number(r.total_yield_kwh),
          source: 'cloud',
          updatedAt: Date.parse(r.updated_at) || Date.now(),
        }));
      }
    }

    useTelemetryStore
      .getState()
      .applyRemoteSnapshot(latest.payload as TelemetryData, recordedAt, remoteLogs);
    authStore.setSyncState('ok', null, Date.now());
    return { ok: true, inverterName: String(latest.inverter_name ?? targetInvId) };
  } catch (e: any) {
    const msg = e?.message ?? 'Could not reach cloud server.';
    authStore.setSyncState('error', msg);
    return { ok: false, error: msg };
  }
}