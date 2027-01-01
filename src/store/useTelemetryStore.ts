import { create } from 'zustand';
import { MMKV } from 'react-native-mmkv';

const storage = new MMKV({ id: 'telemetry-store' });

export type ConnectionStatus = 'offline' | 'scanning' | 'connecting' | 'reconnecting' | 'live';
export type ChartGranularity = 'daily' | 'monthly' | 'annual';
export type DataSourceMode = 'live' | 'cached' | 'remote' | 'empty';

export interface DailyYieldRecord {
  date: string;
  yieldKwh: number;
  peakSolarW: number;
  peakLoadW: number;
  totalYieldKwh: number | null;
  source: 'live' | 'inverter' | 'cloud';
  updatedAt: number;
}

export interface TelemetryData {
  // Grid & Load
  gridVoltage: number | null;
  gridVoltageB: number | null;
  gridVoltageC: number | null;
  gridCurrent: number | null;
  gridCurrentB: number | null;
  gridCurrentC: number | null;
  gridPower: number | null;
  gridFrequency: number | null;
  loadVoltage: number | null;
  loadCurrent: number | null;
  loadPower: number | null;
  loadFrequency: number | null;

  // Solar (PV)
  solarPower: number | null;
  pv1Voltage: number | null;
  pv1Current: number | null;
  pv1Power: number | null;
  pv2Voltage: number | null;
  pv2Current: number | null;
  pv2Power: number | null;
  pv3Voltage: number | null;
  pv3Current: number | null;
  pv3Power: number | null;
  dailyYieldKwh: number | null;
  totalYieldKwh: number | null;

  // Battery & Health
  batteryVoltage: number | null;
  batteryCurrent: number | null;
  batteryPower: number | null;
  batterySoc: number | null;
  batteryTemp: number | null;
  batteryChargeTodayKwh: number | null;
  batteryDischargeTodayKwh: number | null;
  inverterTemp: number | null;
  operatingMode: string;
  lastUpdated: number | null;
}

export interface DiagnosticLog {
  timestamp: number;
  lastTxHex: string;
  lastRxHex: string;
  crcValid: boolean | null;
  lastError: string | null;
}

export interface LiveSample {
  timestamp: number;
  solarPower: number;
  loadPower: number;
}

export interface ChartPoint {
  label: string;
  valueKwh: number;
}

export interface ChartSeriesState {
  key: string;
  points: ChartPoint[];
  loading: boolean;
  error: string | null;
  fetchedAt: number | null;
}

interface PersistedTelemetryBlob {
  telemetry: TelemetryData;
  liveHistory: LiveSample[];
  dailyLedger: Record<string, DailyYieldRecord>;
  chartCache: Record<ChartGranularity, Record<string, ChartSeriesState>>;
  remoteUpdatedAt: number | null;
  dataSource: DataSourceMode;
}

interface TelemetryState {
  status: ConnectionStatus;
  telemetry: TelemetryData;
  diagnostics: DiagnosticLog;
  liveHistory: LiveSample[];
  charts: Record<ChartGranularity, ChartSeriesState>;
  activeInverterKey: string;
  dataSource: DataSourceMode;
  remoteUpdatedAt: number | null;
  dailyLedger: Record<string, DailyYieldRecord>;
  chartCache: Record<ChartGranularity, Record<string, ChartSeriesState>>;

  setStatus: (status: ConnectionStatus) => void;
  updateTelemetry: (partial: Partial<TelemetryData>) => void;
  updateDiagnostics: (partial: Partial<DiagnosticLog>) => void;
  setChartState: (granularity: ChartGranularity, partial: Partial<ChartSeriesState>) => void;
  resetTelemetry: () => void;

  hydrateForInverter: (inverterId: string | null) => void;
  applyRemoteSnapshot: (
    telemetry: TelemetryData,
    recordedAt: number,
    remoteLogs?: DailyYieldRecord[],
  ) => void;
  recordDailyLedgerEntries: (entries: DailyYieldRecord[]) => void;
  getCachedChart: (granularity: ChartGranularity, key: string) => ChartSeriesState | null;
}

const initialTelemetry: TelemetryData = {
  gridVoltage: null,
  gridVoltageB: null,
  gridVoltageC: null,
  gridCurrent: null,
  gridCurrentB: null,
  gridCurrentC: null,
  gridPower: null,
  gridFrequency: null,
  loadVoltage: null,
  loadCurrent: null,
  loadPower: null,
  loadFrequency: null,
  solarPower: null,
  pv1Voltage: null,
  pv1Current: null,
  pv1Power: null,
  pv2Voltage: null,
  pv2Current: null,
  pv2Power: null,
  pv3Voltage: null,
  pv3Current: null,
  pv3Power: null,
  dailyYieldKwh: null,
  totalYieldKwh: null,
  batteryVoltage: null,
  batteryCurrent: null,
  batteryPower: null,
  batterySoc: null,
  batteryTemp: null,
  batteryChargeTodayKwh: null,
  batteryDischargeTodayKwh: null,
  inverterTemp: null,
  operatingMode: 'Standby',
  lastUpdated: null,
};

const emptyChart = (): ChartSeriesState => ({
  key: '',
  points: [],
  loading: false,
  error: null,
  fetchedAt: null,
});

const MAX_LIVE_SAMPLES = 60;
const MIN_SAMPLE_INTERVAL_MS = 2000;
const MAX_CACHE_KEYS_PER_GRANULARITY = 24;
const PERSIST_THROTTLE_MS = 1500;
let lastPersistTime = 0;

function storageKeyFor(inverterKey: string): string {
  return `inv-cache-v1:${inverterKey || 'default'}`;
}

function formatLocalDateKey(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function pruneChartMap(
  map: Record<string, ChartSeriesState>,
): Record<string, ChartSeriesState> {
  const entries = Object.entries(map);
  if (entries.length <= MAX_CACHE_KEYS_PER_GRANULARITY) return map;
  entries.sort((a, b) => (b[1].fetchedAt ?? 0) - (a[1].fetchedAt ?? 0));
  return Object.fromEntries(entries.slice(0, MAX_CACHE_KEYS_PER_GRANULARITY));
}

function persistState(
  inverterKey: string,
  blob: PersistedTelemetryBlob,
  force = false,
): void {
  const now = Date.now();
  if (!force && now - lastPersistTime < PERSIST_THROTTLE_MS) {
    return;
  }
  try {
    storage.set(storageKeyFor(inverterKey), JSON.stringify(blob));
    lastPersistTime = now;
  } catch {
    // Ignore storage quota/serialization errors safely
  }
}

export const useTelemetryStore = create<TelemetryState>((set, get) => ({
  status: 'offline',
  telemetry: initialTelemetry,
  diagnostics: {
    timestamp: 0,
    lastTxHex: '',
    lastRxHex: '',
    crcValid: null,
    lastError: null,
  },
  liveHistory: [],
  charts: {
    daily: emptyChart(),
    monthly: emptyChart(),
    annual: emptyChart(),
  },
  activeInverterKey: 'default',
  dataSource: 'empty',
  remoteUpdatedAt: null,
  dailyLedger: {},
  chartCache: {
    daily: {},
    monthly: {},
    annual: {},
  },

  setStatus: (status) => set({ status }),

  updateTelemetry: (partial) =>
    set((state) => {
      const now = Date.now();
      const nextTelemetry: TelemetryData = {
        ...state.telemetry,
        ...partial,
        lastUpdated: now,
      };

      const shouldAppendSample =
        (partial.solarPower !== undefined ||
          partial.pv1Power !== undefined ||
          partial.loadPower !== undefined) &&
        (state.liveHistory.length === 0 ||
          now - state.liveHistory[state.liveHistory.length - 1].timestamp >=
            MIN_SAMPLE_INTERVAL_MS);

      const solarW =
        nextTelemetry.solarPower ??
        (nextTelemetry.pv1Power !== null
          ? (nextTelemetry.pv1Power ?? 0) +
            (nextTelemetry.pv2Power ?? 0) +
            (nextTelemetry.pv3Power ?? 0)
          : null);

      const liveHistory =
        shouldAppendSample && (solarW !== null || nextTelemetry.loadPower !== null)
          ? [
              ...state.liveHistory.slice(-(MAX_LIVE_SAMPLES - 1)),
              {
                timestamp: now,
                solarPower: Math.max(0, solarW ?? 0),
                loadPower: Math.max(0, nextTelemetry.loadPower ?? 0),
              },
            ]
          : state.liveHistory;

      const todayKey = formatLocalDateKey(new Date(now));
      const dailyLedger = { ...state.dailyLedger };
      if (
        partial.dailyYieldKwh !== undefined ||
        partial.totalYieldKwh !== undefined ||
        partial.solarPower !== undefined ||
        partial.loadPower !== undefined
      ) {
        const existing = dailyLedger[todayKey];
        const incomingYield =
          typeof partial.dailyYieldKwh === 'number' ? partial.dailyYieldKwh : null;
        const incomingSolar =
          typeof solarW === 'number' && solarW > 0 ? Math.round(solarW) : 0;
        const incomingLoad =
          typeof nextTelemetry.loadPower === 'number' && nextTelemetry.loadPower > 0
            ? Math.round(nextTelemetry.loadPower)
            : 0;
        const nextTotal =
          typeof partial.totalYieldKwh === 'number'
            ? partial.totalYieldKwh
            : existing?.totalYieldKwh ?? nextTelemetry.totalYieldKwh ?? null;

        dailyLedger[todayKey] = {
          date: todayKey,
          yieldKwh:
            incomingYield !== null
              ? Math.max(existing?.yieldKwh ?? 0, incomingYield)
              : existing?.yieldKwh ?? 0,
          peakSolarW: Math.max(existing?.peakSolarW ?? 0, incomingSolar),
          peakLoadW: Math.max(existing?.peakLoadW ?? 0, incomingLoad),
          totalYieldKwh: nextTotal,
          source: existing?.source === 'inverter' ? 'inverter' : 'live',
          updatedAt: now,
        };
      }

      persistState(state.activeInverterKey, {
        telemetry: nextTelemetry,
        liveHistory,
        dailyLedger,
        chartCache: state.chartCache,
        remoteUpdatedAt: state.remoteUpdatedAt,
        dataSource: 'live',
      });

      return {
        telemetry: nextTelemetry,
        liveHistory,
        dailyLedger,
        dataSource: 'live',
      };
    }),

  updateDiagnostics: (partial) =>
    set((state) => ({
      diagnostics: {
        ...state.diagnostics,
        ...partial,
        timestamp: Date.now(),
      },
    })),

  setChartState: (granularity, partial) =>
    set((state) => {
      const prev = state.charts[granularity];
      const key = partial.key ?? prev.key;
      const merged: ChartSeriesState = {
        ...prev,
        ...partial,
        key,
      };
      const nextCharts = {
        ...state.charts,
        [granularity]: merged,
      };

      let nextChartCache = state.chartCache;
      let dailyLedger = state.dailyLedger;
      let shouldPersist = false;

      if (key && !merged.loading && !merged.error && merged.points.length > 0) {
        nextChartCache = {
          ...state.chartCache,
          [granularity]: pruneChartMap({
            ...state.chartCache[granularity],
            [key]: { ...merged, loading: false, error: null },
          }),
        };
        shouldPersist = true;

        if (granularity === 'monthly' && /^\d{4}-\d{2}$/.test(key)) {
          const [yStr, mStr] = key.split('-');
          const year = parseInt(yStr, 10);
          const month = parseInt(mStr, 10);
          const updatedLedger = { ...state.dailyLedger };
          const now = Date.now();
          let touched = false;

          for (const pt of merged.points) {
            const day = parseInt(pt.label, 10);
            if (!Number.isFinite(day) || day < 1 || day > 31) continue;
            const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const existing = updatedLedger[dateKey];
            if (pt.valueKwh <= 0 && !existing) continue;

            updatedLedger[dateKey] = {
              date: dateKey,
              yieldKwh: existing
                ? Math.max(existing.yieldKwh, pt.valueKwh)
                : pt.valueKwh,
              peakSolarW: existing?.peakSolarW ?? 0,
              peakLoadW: existing?.peakLoadW ?? 0,
              totalYieldKwh: existing?.totalYieldKwh ?? null,
              source: 'inverter',
              updatedAt: now,
            };
            touched = true;
          }

          if (touched) {
            dailyLedger = updatedLedger;
          }
        }
      }

      if (shouldPersist) {
        persistState(
          state.activeInverterKey,
          {
            telemetry: state.telemetry,
            liveHistory: state.liveHistory,
            dailyLedger,
            chartCache: nextChartCache,
            remoteUpdatedAt: state.remoteUpdatedAt,
            dataSource: state.dataSource,
          },
          true,
        );
      }

      return {
        charts: nextCharts,
        chartCache: nextChartCache,
        dailyLedger,
      };
    }),

  resetTelemetry: () =>
    set({
      telemetry: initialTelemetry,
      liveHistory: [],
      charts: {
        daily: emptyChart(),
        monthly: emptyChart(),
        annual: emptyChart(),
      },
      dataSource: 'empty',
      remoteUpdatedAt: null,
      dailyLedger: {},
      chartCache: {
        daily: {},
        monthly: {},
        annual: {},
      },
    }),

  hydrateForInverter: (inverterId) => {
    const key = inverterId ?? 'default';
    try {
      const raw = storage.getString(storageKeyFor(key));
      if (raw) {
        const data = JSON.parse(raw) as Partial<PersistedTelemetryBlob>;
        const hydratedTelemetry = { ...initialTelemetry, ...(data.telemetry ?? {}) };
        const hasReading = hydratedTelemetry.lastUpdated !== null;
        const nextSource: DataSourceMode =
          data.dataSource === 'remote'
            ? 'remote'
            : hasReading
              ? 'cached'
              : 'empty';

        set({
          activeInverterKey: key,
          telemetry: hydratedTelemetry,
          liveHistory: Array.isArray(data.liveHistory) ? data.liveHistory : [],
          dailyLedger: data.dailyLedger ?? {},
          chartCache: {
            daily: data.chartCache?.daily ?? {},
            monthly: data.chartCache?.monthly ?? {},
            annual: data.chartCache?.annual ?? {},
          },
          charts: {
            daily: emptyChart(),
            monthly: emptyChart(),
            annual: emptyChart(),
          },
          dataSource: nextSource,
          remoteUpdatedAt: data.remoteUpdatedAt ?? null,
        });
        return;
      }
    } catch {
      // Fall back to clean slate if corrupted
    }

    set({
      activeInverterKey: key,
      telemetry: initialTelemetry,
      liveHistory: [],
      dailyLedger: {},
      chartCache: {
        daily: {},
        monthly: {},
        annual: {},
      },
      charts: {
        daily: emptyChart(),
        monthly: emptyChart(),
        annual: emptyChart(),
      },
      dataSource: 'empty',
      remoteUpdatedAt: null,
    });
  },

  applyRemoteSnapshot: (telemetry, recordedAt, remoteLogs) => {
    set((state) => {
      const now = Date.now();
      const dailyLedger = { ...state.dailyLedger };

      if (remoteLogs && remoteLogs.length > 0) {
        for (const log of remoteLogs) {
          const existing = dailyLedger[log.date];
          if (!existing || existing.source === 'cloud' || log.yieldKwh > existing.yieldKwh) {
            dailyLedger[log.date] = {
              date: log.date,
              yieldKwh: existing ? Math.max(existing.yieldKwh, log.yieldKwh) : log.yieldKwh,
              peakSolarW: Math.max(existing?.peakSolarW ?? 0, log.peakSolarW),
              peakLoadW: Math.max(existing?.peakLoadW ?? 0, log.peakLoadW),
              totalYieldKwh: log.totalYieldKwh ?? existing?.totalYieldKwh ?? null,
              source: existing?.source === 'inverter' ? 'inverter' : 'cloud',
              updatedAt: log.updatedAt || now,
            };
          }
        }
      }

      const nextTelemetry: TelemetryData = {
        ...initialTelemetry,
        ...telemetry,
        lastUpdated: recordedAt || now,
      };

      persistState(
        state.activeInverterKey,
        {
          telemetry: nextTelemetry,
          liveHistory: state.liveHistory,
          dailyLedger,
          chartCache: state.chartCache,
          remoteUpdatedAt: recordedAt || now,
          dataSource: 'remote',
        },
        true,
      );

      return {
        telemetry: nextTelemetry,
        dailyLedger,
        dataSource: 'remote',
        remoteUpdatedAt: recordedAt || now,
      };
    });
  },

  recordDailyLedgerEntries: (entries) => {
    set((state) => {
      const dailyLedger = { ...state.dailyLedger };
      const now = Date.now();

      for (const entry of entries) {
        const existing = dailyLedger[entry.date];
        if (!existing || entry.source === 'inverter' || entry.yieldKwh >= existing.yieldKwh) {
          dailyLedger[entry.date] = {
            ...entry,
            peakSolarW: Math.max(existing?.peakSolarW ?? 0, entry.peakSolarW),
            peakLoadW: Math.max(existing?.peakLoadW ?? 0, entry.peakLoadW),
            totalYieldKwh: entry.totalYieldKwh ?? existing?.totalYieldKwh ?? null,
            updatedAt: now,
          };
        }
      }

      persistState(
        state.activeInverterKey,
        {
          telemetry: state.telemetry,
          liveHistory: state.liveHistory,
          dailyLedger,
          chartCache: state.chartCache,
          remoteUpdatedAt: state.remoteUpdatedAt,
          dataSource: state.dataSource,
        },
        true,
      );

      return { dailyLedger };
    });
  },

  getCachedChart: (granularity, key) => {
    const cached = get().chartCache[granularity]?.[key];
    if (cached && cached.points.length > 0) {
      return cached;
    }
    return null;
  },
}));
