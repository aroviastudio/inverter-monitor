import { Buffer } from 'buffer';
import { Platform } from 'react-native';
import { BleManager, Characteristic, Device, Subscription } from 'react-native-ble-plx';
import { SavedInverter, useInverterStore } from '../../store/useInverterStore';
import {
  ChartGranularity,
  ChartPoint,
  TelemetryData,
  useTelemetryStore,
} from '../../store/useTelemetryStore';
import { appendCRC16, bytesToHex, verifyCRC16 } from './crc16';
import { requestBlePermissions } from './permissions';
import { formatRxBytes } from './WifiProvisionService';

type PollBlock = {
  name: string;
  startAddr: number;
  count: number;
  timeoutMs?: number;
  onResponse?: (frame: Uint8Array) => void;
  onException?: (code: number) => void;
  onTimeout?: () => void;
};

const POLL_BLOCKS: PollBlock[] = [
  { name: 'MPPT_INFO_1', startAddr: 4112, count: 13 },
  { name: 'WORK_MODE', startAddr: 4125, count: 1 },
  { name: 'TOTAL_ENERGY', startAddr: 4129, count: 8 },
  { name: 'CURRENT_POWER', startAddr: 4168, count: 2 },
  { name: 'GRID_POWER', startAddr: 4864, count: 18 },
  { name: 'GRID_VOLTAGE', startAddr: 4890, count: 18 },
  { name: 'NORMAL_TODAY', startAddr: 4918, count: 4 },
  { name: 'BATTERY_INFO', startAddr: 8192, count: 19 },
];

const CHART_BASE_ADDR: Record<ChartGranularity, number> = {
  daily: 49152, // 0xC000: 24 x UINT32 (48 regs) per day offset from today
  monthly: 53248, // 0xD000: 31 x UINT32 (62 regs) per month offset from current month
  annual: 57344, // 0xE000: 12 x UINT32 (24 regs) per year offset from current year
};

const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const WORK_MODE_LABELS: Record<number, string> = {
  0: 'Power On',
  1: 'Standby',
  2: 'Reserved',
  3: 'Grid On',
  4: 'Grid Off',
  5: 'Fault',
};

const STANDARD_GATT_PREFIXES = ['00001800-', '00001801-', '0000180a-', '0000180f-'];
const PREFERRED_SERVICE_HINTS = [
  '0000ff10-',
  '0000ffe0-',
  '0000fff0-',
  '6e400001-',
  '49535343-',
  '0000ae00-',
];

function isStandardService(uuid: string): boolean {
  const lower = uuid.toLowerCase();
  return STANDARD_GATT_PREFIXES.some((p) => lower.startsWith(p));
}

function servicePriority(uuid: string): number {
  const lower = uuid.toLowerCase();
  const idx = PREFERRED_SERVICE_HINTS.findIndex((p) => lower.startsWith(p));
  if (idx !== -1) return idx;
  return isStandardService(lower) ? 100 : 50;
}

function readU16(buf: Uint8Array, offset: number): number | null {
  if (offset + 1 >= buf.length - 2) return null;
  const val = (buf[offset] << 8) | buf[offset + 1];
  return val === 0xffff ? null : val;
}

function readI16(buf: Uint8Array, offset: number): number | null {
  const val = readU16(buf, offset);
  if (val === null) return null;
  return val >= 0x8000 ? val - 0x10000 : val;
}

function readU32(buf: Uint8Array, offset: number): number | null {
  if (offset + 3 >= buf.length - 2) return null;
  const val =
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0;
  return val === 0xffffffff ? null : val;
}

function readI32(buf: Uint8Array, offset: number): number | null {
  const val = readU32(buf, offset);
  if (val === null) return null;
  return val >= 0x80000000 ? val - 0x100000000 : val;
}

function buildReadFrame(slaveAddr: number, startAddr: number, count: number): number[] {
  return [
    slaveAddr & 0xff,
    0x03,
    (startAddr >> 8) & 0xff,
    startAddr & 0xff,
    (count >> 8) & 0xff,
    count & 0xff,
  ];
}

function startOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function parseChartFrame(
  granularity: ChartGranularity,
  frame: Uint8Array,
): ChartPoint[] {
  const DATA = 3;
  const byteCount = frame[2] ?? 0;
  const slotCount = Math.floor(byteCount / 4);
  const points: ChartPoint[] = [];

  for (let i = 0; i < slotCount; i++) {
    const rawU32 = readU32(frame, DATA + i * 4);
    const low16 = rawU32 === null ? 0 : rawU32 & 0xffff;

    if (granularity === 'daily') {
      // Polycab daily chart: raw * 10 = Wh -> / 100 = kWh
      const label = `${String(i).padStart(2, '0')}:00`;
      points.push({ label, valueKwh: Number((low16 / 100).toFixed(2)) });
    } else if (granularity === 'monthly') {
      // Polycab monthly chart: raw value stored in kWh (scaled * 1000 for Wh formatter)
      points.push({ label: String(i + 1), valueKwh: Number(low16.toFixed(2)) });
    } else {
      points.push({
        label: MONTH_LABELS[i] ?? `M${i + 1}`,
        valueKwh: Number(low16.toFixed(2)),
      });
    }
  }

  return points;
}

class BleManagerService {
  private manager: BleManager | null = null;
  private device: Device | null = null;
  private notifySub: Subscription | null = null;
  private disconnectSub: Subscription | null = null;
  private activeInverter: SavedInverter | null = null;
  private writeWithResponse = false;

  private rxBuffer: number[] = [];
  private pendingBlock: PollBlock | null = null;
  private pendingResolve: (() => void) | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingGotResponse = false;
  private oneShotQueue: PollBlock[] = [];
  private pollingActive = false;
  private pollLoopRunning = false;
  private skippedBlocks = new Set<number>();

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private manualDisconnect = false;

  private provisionActive = false;
  private provisionListener: ((ascii: string, hex: string) => void) | null = null;
  private provisionResumeTimer: ReturnType<typeof setTimeout> | null = null;

  private getManager(): BleManager {
    if (!this.manager) {
      this.manager = new BleManager();
    }
    return this.manager;
  }

  async scanNearby(
    onDeviceFound: (device: Device) => void,
    durationMs = 8000,
  ): Promise<void> {
    const allowed = await requestBlePermissions();
    if (!allowed) {
      useTelemetryStore.getState().updateDiagnostics({
        lastError: 'Bluetooth/Location permission denied',
      });
      return;
    }

    const manager = this.getManager();
    const seen = new Set<string>();
    useTelemetryStore.getState().setStatus('scanning');

    try {
      manager.startDeviceScan(null, { allowDuplicates: false }, (error, device) => {
        if (error) {
          useTelemetryStore.getState().updateDiagnostics({ lastError: error.message });
          return;
        }
        if (device && device.id && !seen.has(device.id)) {
          seen.add(device.id);
          onDeviceFound(device);
        }
      });
    } catch (e: any) {
      useTelemetryStore.getState().updateDiagnostics({
        lastError: e?.message ?? 'Scan failed',
      });
    }

    setTimeout(() => {
      try {
        manager.stopDeviceScan();
      } catch {
        // Ignore stop errors
      }
      if (!this.device) {
        useTelemetryStore.getState().setStatus('offline');
      }
    }, durationMs);
  }

  private async resolveGattEndpoints(
    connected: Device,
    inverter: SavedInverter,
  ): Promise<{ resolved: SavedInverter; writeWithResponse: boolean }> {
    const services = await connected.services();
    const serviceChars: { uuid: string; chars: Characteristic[] }[] = [];

    for (const svc of services) {
      const chars = await svc.characteristics();
      serviceChars.push({ uuid: svc.uuid, chars });
    }

    const savedSvc = serviceChars.find(
      (s) => s.uuid.toLowerCase() === inverter.serviceUUID.toLowerCase(),
    );
    if (savedSvc) {
      const w = savedSvc.chars.find(
        (c) =>
          c.uuid.toLowerCase() === inverter.writeCharUUID.toLowerCase() &&
          (c.isWritableWithoutResponse || c.isWritableWithResponse),
      );
      const n = savedSvc.chars.find(
        (c) =>
          c.uuid.toLowerCase() === inverter.notifyCharUUID.toLowerCase() &&
          (c.isNotifiable || c.isIndicatable),
      );
      if (w && n) {
        return {
          resolved: {
            ...inverter,
            serviceUUID: savedSvc.uuid,
            writeCharUUID: w.uuid,
            notifyCharUUID: n.uuid,
          },
          writeWithResponse: !w.isWritableWithoutResponse,
        };
      }
    }

    const candidates = [...serviceChars].sort(
      (a, b) => servicePriority(a.uuid) - servicePriority(b.uuid),
    );

    for (const svc of candidates) {
      if (isStandardService(svc.uuid)) continue;
      const w = svc.chars.find(
        (c) => c.isWritableWithoutResponse || c.isWritableWithResponse,
      );
      const n = svc.chars.find((c) => c.isNotifiable || c.isIndicatable);
      if (w && n) {
        return {
          resolved: {
            ...inverter,
            serviceUUID: svc.uuid,
            writeCharUUID: w.uuid,
            notifyCharUUID: n.uuid,
          },
          writeWithResponse: !w.isWritableWithoutResponse,
        };
      }
    }

    const foundList = serviceChars.map((s) => s.uuid.slice(0, 8)).join(', ') || 'none';
    throw new Error(`No BLE UART service found (services: ${foundList})`);
  }

  async connect(inverter: SavedInverter): Promise<void> {
    this.manualDisconnect = false;
    this.clearReconnectTimer();

    if (this.activeInverter?.id && this.activeInverter.id !== inverter.id) {
      await this.disconnect(false);
    }

    const allowed = await requestBlePermissions();
    if (!allowed) {
      useTelemetryStore.getState().setStatus('offline');
      return;
    }

    if (useTelemetryStore.getState().activeInverterKey !== inverter.id) {
      useTelemetryStore.getState().hydrateForInverter(inverter.id);
    }

    this.activeInverter = inverter;
    this.skippedBlocks.clear();
    this.oneShotQueue = [];
    const store = useTelemetryStore.getState();
    store.setStatus(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

    let connected: Device | null = null;
    try {
      const manager = this.getManager();
      try {
        manager.stopDeviceScan();
      } catch {
        // Ignore if not scanning
      }

      connected = await manager.connectToDevice(inverter.id, {
        timeout: 12000,
      });

      if (Platform.OS === 'android') {
        try {
          await connected.requestMTU(256);
        } catch {
          // Some Android 7-9 devices ignore/reject MTU negotiation; rxBuffer handles fragmentation
        }
      }

      await connected.discoverAllServicesAndCharacteristics();

      const { resolved, writeWithResponse } = await this.resolveGattEndpoints(
        connected,
        inverter,
      );
      this.activeInverter = resolved;
      this.writeWithResponse = writeWithResponse;
      if (
        resolved.serviceUUID !== inverter.serviceUUID ||
        resolved.writeCharUUID !== inverter.writeCharUUID ||
        resolved.notifyCharUUID !== inverter.notifyCharUUID
      ) {
        useInverterStore.getState().addInverter(resolved);
      }

      this.device = connected;
      this.reconnectAttempt = 0;
      this.rxBuffer = [];
      store.updateDiagnostics({ lastError: null });

      this.disconnectSub?.remove();
      this.disconnectSub = connected.onDisconnected(() => {
        this.cleanupSubscriptions();
        this.device = null;
        if (!this.manualDisconnect && this.activeInverter) {
          this.scheduleReconnect();
        } else {
          useTelemetryStore.getState().setStatus('offline');
        }
      });

      this.notifySub?.remove();
      this.notifySub = connected.monitorCharacteristicForService(
        resolved.serviceUUID,
        resolved.notifyCharUUID,
        (error, characteristic) => {
          if (error) {
            if (!this.manualDisconnect) {
              useTelemetryStore.getState().updateDiagnostics({
                lastError: error.message,
              });
            }
            return;
          }
          if (!characteristic?.value) return;
          this.handleIncomingBase64(characteristic.value);
        },
      );

      store.setStatus('live');
      this.startPolling();
    } catch (e: any) {
      const msg = e?.message ?? 'Connection failed';
      store.updateDiagnostics({ lastError: msg });

      if (msg.startsWith('No BLE UART service found')) {
        this.manualDisconnect = true;
        if (connected) {
          try {
            await connected.cancelConnection();
          } catch {
            // ignore
          }
        }
        this.device = null;
        store.setStatus('offline');
        return;
      }

      this.scheduleReconnect();
    }
  }

  requestDailyChart(date: Date): void {
    const today = startOfLocalDay(new Date());
    const target = startOfLocalDay(date);
    const dayDiff = Math.max(0, Math.round((today.getTime() - target.getTime()) / 86400000));
    const key = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(
      2,
      '0',
    )}-${String(target.getDate()).padStart(2, '0')}`;
    const startAddr = CHART_BASE_ADDR.daily + dayDiff * 48;
    this.enqueueChartRead('daily', key, startAddr, 48);
  }

  requestMonthlyChart(year: number, month1To12: number): void {
    const now = new Date();
    const monthDiff = Math.max(
      0,
      (now.getFullYear() - year) * 12 + (now.getMonth() + 1 - month1To12),
    );
    const key = `${year}-${String(month1To12).padStart(2, '0')}`;
    const startAddr = CHART_BASE_ADDR.monthly + monthDiff * 62;
    this.enqueueChartRead('monthly', key, startAddr, 62);
  }

  requestAnnualChart(year: number): void {
    const now = new Date();
    const yearDiff = Math.max(0, now.getFullYear() - year);
    const key = String(year);
    const startAddr = CHART_BASE_ADDR.annual + yearDiff * 24;
    this.enqueueChartRead('annual', key, startAddr, 24);
  }

  private enqueueChartRead(
    granularity: ChartGranularity,
    key: string,
    startAddr: number,
    count: number,
  ): void {
    const store = useTelemetryStore.getState();
    if (!this.device || store.status !== 'live') {
      store.setChartState(granularity, {
        key,
        loading: false,
        error: 'Connect to an inverter to fetch energy history.',
      });
      return;
    }

    store.setChartState(granularity, {
      key,
      loading: true,
      error: null,
    });

    // Replace any stale queued request for the same granularity
    const tag = `CHART_${granularity.toUpperCase()}`;
    this.oneShotQueue = this.oneShotQueue.filter((b) => b.name !== tag);
    this.oneShotQueue.push({
      name: tag,
      startAddr,
      count,
      timeoutMs: 3200,
      onResponse: (frame) => {
        const points = parseChartFrame(granularity, frame);
        useTelemetryStore.getState().setChartState(granularity, {
          key,
          points,
          loading: false,
          error: null,
          fetchedAt: Date.now(),
        });
      },
      onException: (code) => {
        useTelemetryStore.getState().setChartState(granularity, {
          key,
          points: [],
          loading: false,
          error: `Register ${startAddr} not supported by this inverter (Modbus exception 0x${code
            .toString(16)
            .toUpperCase()}).`,
        });
      },
      onTimeout: () => {
        useTelemetryStore.getState().setChartState(granularity, {
          key,
          loading: false,
          error: `Timed out waiting for ${granularity} energy data (${startAddr}).`,
        });
      },
    });
  }

  private async sendBlockAndWait(block: PollBlock): Promise<void> {
    if (!this.device || !this.activeInverter) {
      block.onTimeout?.();
      return;
    }

    this.rxBuffer = [];
    this.pendingBlock = block;
    this.pendingGotResponse = false;

    const withCrc = appendCRC16(buildReadFrame(0x01, block.startAddr, block.count));
    const base64Payload = Buffer.from(withCrc).toString('base64');
    const timeoutMs = block.timeoutMs ?? 1500;

    const waitPromise = new Promise<void>((resolve) => {
      this.pendingResolve = resolve;
      this.pendingTimer = setTimeout(() => {
        if (!this.pendingGotResponse) {
          block.onTimeout?.();
        }
        this.resolvePending();
      }, timeoutMs);
    });

    try {
      useTelemetryStore.getState().updateDiagnostics({
        lastTxHex: bytesToHex(withCrc),
      });

      if (this.writeWithResponse) {
        await this.device.writeCharacteristicWithResponseForService(
          this.activeInverter.serviceUUID,
          this.activeInverter.writeCharUUID,
          base64Payload,
        );
      } else {
        await this.device.writeCharacteristicWithoutResponseForService(
          this.activeInverter.serviceUUID,
          this.activeInverter.writeCharUUID,
          base64Payload,
        );
      }
    } catch (e: any) {
      useTelemetryStore.getState().updateDiagnostics({
        lastError: e?.message ?? 'Write failed',
      });
      if (!this.pendingGotResponse) {
        block.onTimeout?.();
      }
      this.resolvePending();
      return;
    }

    await waitPromise;
  }

  private resolvePending(): void {
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.pendingBlock = null;
    const res = this.pendingResolve;
    this.pendingResolve = null;
    res?.();
  }

  private handleIncomingBase64(base64: string): void {
    try {
      const chunk = Buffer.from(base64, 'base64');

      if (this.provisionActive && this.provisionListener) {
        const { ascii, hex } = formatRxBytes(new Uint8Array(chunk));
        this.provisionListener(ascii, hex);
        return;
      }

      for (let i = 0; i < chunk.length; i++) {
        this.rxBuffer.push(chunk[i]);
      }
      if (this.rxBuffer.length > 512) {
        this.rxBuffer = this.rxBuffer.slice(-512);
      }

      // Align to Modbus slave 0x01 + function 0x03 or 0x83
      while (this.rxBuffer.length >= 2) {
        if (
          this.rxBuffer[0] === 0x01 &&
          (this.rxBuffer[1] === 0x03 || this.rxBuffer[1] === 0x83)
        ) {
          break;
        }
        this.rxBuffer.shift();
      }

      if (this.rxBuffer.length < 5) return;

      const isException = this.rxBuffer[1] === 0x83;
      const expectedLen = isException ? 5 : 5 + this.rxBuffer[2];
      if (expectedLen < 5 || expectedLen > 300) {
        this.rxBuffer.shift();
        return;
      }
      if (this.rxBuffer.length < expectedLen) return;

      const frame = new Uint8Array(this.rxBuffer.slice(0, expectedLen));
      const valid = verifyCRC16(frame);

      useTelemetryStore.getState().updateDiagnostics({
        lastRxHex: bytesToHex(frame),
        crcValid: valid,
      });

      if (!valid) {
        this.rxBuffer.shift();
        return;
      }

      this.rxBuffer = this.rxBuffer.slice(expectedLen);
      const block = this.pendingBlock;
      if (block) {
        this.pendingGotResponse = true;
        if (isException) {
          const exCode = frame[2] ?? 0;
          if (block.onException) {
            block.onException(exCode);
          } else {
            // Unsupported register block on this inverter model (e.g. battery on on-grid)
            this.skippedBlocks.add(block.startAddr);
          }
        } else if (block.onResponse) {
          block.onResponse(frame);
        } else {
          this.parsePolycabFrame(block.startAddr, frame);
        }
        this.resolvePending();
      }
    } catch {
      // Ignore malformed packets
    }
  }

  private parsePolycabFrame(startAddr: number, raw: Uint8Array): void {
    const store = useTelemetryStore.getState();
    const DATA = 3; // Modbus RTU 0x03 response payload starts at byte 3

    switch (startAddr) {
      case 4112: {
        // MPPT_INFO_1 (count 13 = 26B):
        // +0:U16 PV1 V/10, +2:I16 PV1 I/100, +4:U32 PV1 P/10
        // +8:U16 PV2 V/10, +10:I16 PV2 I/100, +12:U32 PV2 P/10
        // +16:U16 PV3 V/10, +18:I16 PV3 I/100, +20:U32 PV3 P/10
        // +24:I16 BasicTemperature (C; -30 means invalid/N/A)
        const pv1V = readU16(raw, DATA + 0);
        const pv1I = readI16(raw, DATA + 2);
        const pv1P = readU32(raw, DATA + 4);
        const pv2V = readU16(raw, DATA + 8);
        const pv2I = readI16(raw, DATA + 10);
        const pv2P = readU32(raw, DATA + 12);
        const pv3V = readU16(raw, DATA + 16);
        const pv3I = readI16(raw, DATA + 18);
        const pv3P = readU32(raw, DATA + 20);
        const temp = readI16(raw, DATA + 24);

        const patch: Partial<TelemetryData> = {};
        if (pv1V !== null) patch.pv1Voltage = Number((pv1V / 10).toFixed(1));
        if (pv1I !== null) patch.pv1Current = Number((pv1I / 100).toFixed(2));
        if (pv1P !== null) patch.pv1Power = Math.round(pv1P / 10);
        if (pv2V !== null) patch.pv2Voltage = Number((pv2V / 10).toFixed(1));
        if (pv2I !== null) patch.pv2Current = Number((pv2I / 100).toFixed(2));
        if (pv2P !== null) patch.pv2Power = Math.round(pv2P / 10);
        if (pv3V !== null) patch.pv3Voltage = Number((pv3V / 10).toFixed(1));
        if (pv3I !== null) patch.pv3Current = Number((pv3I / 100).toFixed(2));
        if (pv3P !== null) patch.pv3Power = Math.round(pv3P / 10);
        if (temp !== null && temp !== -30) patch.inverterTemp = temp;
        if (Object.keys(patch).length > 0) store.updateTelemetry(patch);
        break;
      }
      case 4125: {
        // WORK_MODE_FOR_INVERTER (count 1)
        const mode = readU16(raw, DATA + 0);
        if (mode !== null) {
          store.updateTelemetry({
            operatingMode: WORK_MODE_LABELS[mode] ?? `Mode ${mode}`,
          });
        }
        break;
      }
      case 4129: {
        // TOTAL_ENERGY (count 8 = 16B): 4 x UINT32
        // +0: BasicE_Total (kWh, unscaled in Polycab MAINTAIN parser)
        // +12: BasicE_Today (/1000 kWh)
        const eTotal = readU32(raw, DATA + 0);
        const eToday = readU32(raw, DATA + 12);
        const patch: Partial<TelemetryData> = {};
        if (eTotal !== null) patch.totalYieldKwh = Number(eTotal.toFixed(1));
        if (eToday !== null) patch.dailyYieldKwh = Number((eToday / 1000).toFixed(2));
        if (Object.keys(patch).length > 0) store.updateTelemetry(patch);
        break;
      }
      case 4168: {
        // CURRENT_POWER (count 2 = 4B): BasicCurrentPower (INT32, 0.1W)
        const solarW = readI32(raw, DATA + 0);
        if (solarW !== null) {
          store.updateTelemetry({
            solarPower: Math.round(solarW / 10),
          });
        }
        break;
      }
      case 4864: {
        // GRID_POWER (count 18 = 36B):
        // +0,+4,+8: INT32 Grid phases A,B,C power (0.1W)
        // +20,+24,+28: INT32 NormalLoad phases A,B,C power (0.1W)
        const gA = readI32(raw, DATA + 0) ?? 0;
        const gB = readI32(raw, DATA + 4) ?? 0;
        const gC = readI32(raw, DATA + 8) ?? 0;
        const pA = readI32(raw, DATA + 20) ?? 0;
        const pB = readI32(raw, DATA + 24) ?? 0;
        const pC = readI32(raw, DATA + 28) ?? 0;
        store.updateTelemetry({
          gridPower: Math.round((gA + gB + gC) / 10),
          loadPower: Math.round((pA + pB + pC) / 10),
        });
        break;
      }
      case 4890: {
        // GRID_VOLTAGE (count 18 = 36B):
        // +0:U16 Grid V_A/10, +2:U16 V_B/10, +4:U16 V_C/10
        // +6:I32 Grid I_A/100, +10:I32 I_B/100, +14:I32 I_C/100
        // +18:U16 Load V_A/10, +24:I32 Load I_A/100
        const vA = readU16(raw, DATA + 0);
        const vB = readU16(raw, DATA + 2);
        const vC = readU16(raw, DATA + 4);
        const iA = readI32(raw, DATA + 6);
        const iB = readI32(raw, DATA + 10);
        const iC = readI32(raw, DATA + 14);
        const lVA = readU16(raw, DATA + 18);
        const lIA = readI32(raw, DATA + 24);
        const patch: Partial<TelemetryData> = {};
        if (vA !== null) patch.gridVoltage = Number((vA / 10).toFixed(1));
        if (vB !== null) patch.gridVoltageB = Number((vB / 10).toFixed(1));
        if (vC !== null) patch.gridVoltageC = Number((vC / 10).toFixed(1));
        if (iA !== null) patch.gridCurrent = Number((iA / 100).toFixed(2));
        if (iB !== null) patch.gridCurrentB = Number((iB / 100).toFixed(2));
        if (iC !== null) patch.gridCurrentC = Number((iC / 100).toFixed(2));
        if (lVA !== null) patch.loadVoltage = Number((lVA / 10).toFixed(1));
        if (lIA !== null) patch.loadCurrent = Number((lIA / 100).toFixed(2));
        if (Object.keys(patch).length > 0) store.updateTelemetry(patch);
        break;
      }
      case 4918: {
        // NORMAL_TODAY (count 4 = 8B):
        // +0:U32 NormalLoadToday, +4:U16 GridFrequency (/100 Hz), +6:U16 LoadFrequency (/100 Hz)
        const gridFreq = readU16(raw, DATA + 4);
        const loadFreq = readU16(raw, DATA + 6);
        const patch: Partial<TelemetryData> = {};
        if (gridFreq !== null) patch.gridFrequency = Number((gridFreq / 100).toFixed(2));
        if (loadFreq !== null) patch.loadFrequency = Number((loadFreq / 100).toFixed(2));
        if (Object.keys(patch).length > 0) store.updateTelemetry(patch);
        break;
      }
      case 8192: {
        // BATTERY_INFO (count 19; first 32B mapped):
        // +0:U16 SOC (%), +2:I16 Temp (C), +6:U16 Voltage (/10 V),
        // +8:I32 Current (/100 A), +12:I32 Power (/10 W),
        // +16:U32 ChargeToday (/100 kWh), +24:U32 DischargeToday (/100 kWh)
        const soc = readU16(raw, DATA + 0);
        const batTemp = readI16(raw, DATA + 2);
        const batV = readU16(raw, DATA + 6);
        const batI = readI32(raw, DATA + 8);
        const batP = readI32(raw, DATA + 12);
        const chargeToday = readU32(raw, DATA + 16);
        const dischargeToday = readU32(raw, DATA + 24);
        const patch: Partial<TelemetryData> = {};
        if (soc !== null && soc <= 100) patch.batterySoc = soc;
        if (batTemp !== null && batTemp !== -30) patch.batteryTemp = batTemp;
        if (batV !== null) patch.batteryVoltage = Number((batV / 10).toFixed(1));
        if (batI !== null) patch.batteryCurrent = Number((batI / 100).toFixed(2));
        if (batP !== null) patch.batteryPower = Math.round(batP / 10);
        if (chargeToday !== null) {
          patch.batteryChargeTodayKwh = Number((chargeToday / 100).toFixed(2));
        }
        if (dischargeToday !== null) {
          patch.batteryDischargeTodayKwh = Number((dischargeToday / 100).toFixed(2));
        }
        if (Object.keys(patch).length > 0) store.updateTelemetry(patch);
        break;
      }
    }
  }

  private startPolling(): void {
    this.stopPolling();
    this.pollingActive = true;
    if (!this.pollLoopRunning) {
      void this.runPollLoop();
    }
  }

  private async runPollLoop(): Promise<void> {
    this.pollLoopRunning = true;
    while (this.pollingActive && this.device) {
      // Drain any queued on-demand chart reads cleanly between poll cycles
      while (this.pollingActive && this.device && this.oneShotQueue.length > 0) {
        const req = this.oneShotQueue.shift();
        if (req) {
          await this.sendBlockAndWait(req);
          await new Promise((r) => setTimeout(r, 150));
        }
      }

      for (const block of POLL_BLOCKS) {
        if (!this.pollingActive || !this.device) break;
        if (this.oneShotQueue.length > 0) break; // Serve user-requested chart read promptly
        if (this.skippedBlocks.has(block.startAddr)) continue;
        await this.sendBlockAndWait(block);
        await new Promise((r) => setTimeout(r, 120));
      }

      if (this.oneShotQueue.length === 0) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    this.pollLoopRunning = false;
  }

  private stopPolling(): void {
    this.pollingActive = false;
    this.resolvePending();
  }

  private scheduleReconnect(): void {
    if (!this.activeInverter || this.manualDisconnect) return;
    this.clearReconnectTimer();
    const delay = Math.min(8000, 1000 * Math.pow(2, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    useTelemetryStore.getState().setStatus('reconnecting');

    this.reconnectTimer = setTimeout(() => {
      if (this.activeInverter && !this.manualDisconnect) {
        void this.connect(this.activeInverter);
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  isConnected(): boolean {
    return this.device !== null && this.activeInverter !== null;
  }

  async sendProvisionCommand(
    bytes: Uint8Array,
    onRx: (ascii: string, hex: string) => void,
    holdMs = 9000,
  ): Promise<{ ok: boolean; error?: string }> {
    if (!this.device || !this.activeInverter) {
      return { ok: false, error: 'Not connected to an inverter over Bluetooth.' };
    }

    this.stopPolling();
    this.rxBuffer = [];
    this.provisionActive = true;
    this.provisionListener = onRx;
    if (this.provisionResumeTimer) {
      clearTimeout(this.provisionResumeTimer);
      this.provisionResumeTimer = null;
    }

    try {
      const base64Payload = Buffer.from(bytes).toString('base64');
      if (this.writeWithResponse) {
        await this.device.writeCharacteristicWithResponseForService(
          this.activeInverter.serviceUUID,
          this.activeInverter.writeCharUUID,
          base64Payload,
        );
      } else {
        await this.device.writeCharacteristicWithoutResponseForService(
          this.activeInverter.serviceUUID,
          this.activeInverter.writeCharUUID,
          base64Payload,
        );
      }

      this.provisionResumeTimer = setTimeout(() => {
        this.resumePollingFromProvisioning();
      }, holdMs);

      return { ok: true };
    } catch (e: any) {
      this.resumePollingFromProvisioning();
      return { ok: false, error: e?.message ?? 'BLE write failed.' };
    }
  }

  resumePollingFromProvisioning(): void {
    if (this.provisionResumeTimer) {
      clearTimeout(this.provisionResumeTimer);
      this.provisionResumeTimer = null;
    }
    this.provisionActive = false;
    this.provisionListener = null;
    this.rxBuffer = [];
    if (this.device && !this.manualDisconnect) {
      this.startPolling();
    }
  }

  private cleanupSubscriptions(): void {
    if (this.provisionResumeTimer) {
      clearTimeout(this.provisionResumeTimer);
      this.provisionResumeTimer = null;
    }
    this.provisionActive = false;
    this.provisionListener = null;
    this.stopPolling();
    this.rxBuffer = [];
    this.oneShotQueue = [];
    const store = useTelemetryStore.getState();
    (['daily', 'monthly', 'annual'] as ChartGranularity[]).forEach((g) => {
      if (store.charts[g].loading) {
        store.setChartState(g, {
          loading: false,
          error: 'Disconnected before chart read completed.',
        });
      }
    });
    try {
      this.notifySub?.remove();
    } catch {
      // ignore
    }
    this.notifySub = null;
    try {
      this.disconnectSub?.remove();
    } catch {
      // ignore
    }
    this.disconnectSub = null;
  }

  async disconnect(isManual = true): Promise<void> {
    this.manualDisconnect = isManual;
    this.clearReconnectTimer();
    this.cleanupSubscriptions();

    if (this.device) {
      try {
        await this.device.cancelConnection();
      } catch {
        // Ignore already-disconnected errors on Android
      }
      this.device = null;
    }

    useTelemetryStore.getState().setStatus('offline');
  }
}

export const bleService = new BleManagerService();
