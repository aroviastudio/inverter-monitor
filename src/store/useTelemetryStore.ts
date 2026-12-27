import { create } from 'zustand';

export type ConnectionStatus = 'offline' | 'scanning' | 'connecting' | 'reconnecting' | 'live';

export interface TelemetryData {
  gridVoltage: number | null;
  gridCurrent: number | null;
  gridFrequency: number | null;
  loadPower: number | null;
  pv1Voltage: number | null;
  pv1Current: number | null;
  pv1Power: number | null;
  dailyYieldKwh: number | null;
  batteryVoltage: number | null;
  batteryCurrent: number | null;
  batterySoc: number | null;
  batteryTemp: number | null;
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

interface TelemetryState {
  status: ConnectionStatus;
  telemetry: TelemetryData;
  diagnostics: DiagnosticLog;
  setStatus: (status: ConnectionStatus) => void;
  updateTelemetry: (partial: Partial<TelemetryData>) => void;
  updateDiagnostics: (partial: Partial<DiagnosticLog>) => void;
  resetTelemetry: () => void;
}

const initialTelemetry: TelemetryData = {
  gridVoltage: null,
  gridCurrent: null,
  gridFrequency: null,
  loadPower: null,
  pv1Voltage: null,
  pv1Current: null,
  pv1Power: null,
  dailyYieldKwh: null,
  batteryVoltage: null,
  batteryCurrent: null,
  batterySoc: null,
  batteryTemp: null,
  inverterTemp: null,
  operatingMode: 'Standby',
  lastUpdated: null,
};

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
  setStatus: (status) => set({ status }),
  updateTelemetry: (partial) =>
    set((state) => ({
      telemetry: {
        ...state.telemetry,
        ...partial,
        lastUpdated: Date.now(),
      },
    })),
  updateDiagnostics: (partial) =>
    set((state) => ({
      diagnostics: {
        ...state.diagnostics,
        ...partial,
        timestamp: Date.now(),
      },
    })),
  resetTelemetry: () => set({ telemetry: initialTelemetry }),
}));
