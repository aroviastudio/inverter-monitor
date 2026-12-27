import { create } from 'zustand';

export type ConnectionStatus = 'offline' | 'scanning' | 'connecting' | 'reconnecting' | 'live';
export type ChartGranularity = 'daily' | 'monthly' | 'annual';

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

interface TelemetryState {
  status: ConnectionStatus;
  telemetry: TelemetryData;
  diagnostics: DiagnosticLog;
  liveHistory: LiveSample[];
  charts: Record<ChartGranularity, ChartSeriesState>;
  setStatus: (status: ConnectionStatus) => void;
  updateTelemetry: (partial: Partial<TelemetryData>) => void;
  updateDiagnostics: (partial: Partial<DiagnosticLog>) => void;
  setChartState: (granularity: ChartGranularity, partial: Partial<ChartSeriesState>) => void;
  resetTelemetry: () => void;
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

export const useTelemetryStore = create<TelemetryState>((set) => ({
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
                solarPower: solarW ?? 0,
                loadPower: nextTelemetry.loadPower ?? 0,
              },
            ]
          : state.liveHistory;

      return {
        telemetry: nextTelemetry,
        liveHistory,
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
    set((state) => ({
      charts: {
        ...state.charts,
        [granularity]: {
          ...state.charts[granularity],
          ...partial,
        },
      },
    })),
  resetTelemetry: () =>
    set({
      telemetry: initialTelemetry,
      liveHistory: [],
      charts: {
        daily: emptyChart(),
        monthly: emptyChart(),
        annual: emptyChart(),
      },
    }),
}));
