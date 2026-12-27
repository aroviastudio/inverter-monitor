import { Buffer } from 'buffer';
import { Platform } from 'react-native';
import { BleManager, Characteristic, Device, Subscription } from 'react-native-ble-plx';
import { SavedInverter, useInverterStore } from '../../store/useInverterStore';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import { appendCRC16, bytesToHex, verifyCRC16 } from './crc16';
import { requestBlePermissions } from './permissions';

type PollBlock = {
  name: string;
  startAddr: number;
  count: number;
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
  private pollingActive = false;
  private pollLoopRunning = false;
  private skippedBlocks = new Set<number>();

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private manualDisconnect = false;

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

    this.activeInverter = inverter;
    this.skippedBlocks.clear();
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

  private async sendBlockAndWait(block: PollBlock): Promise<void> {
    if (!this.device || !this.activeInverter) return;

    this.rxBuffer = [];
    this.pendingBlock = block;

    const withCrc = appendCRC16(buildReadFrame(0x01, block.startAddr, block.count));
    const base64Payload = Buffer.from(withCrc).toString('base64');

    const waitPromise = new Promise<void>((resolve) => {
      this.pendingResolve = resolve;
      this.pendingTimer = setTimeout(() => {
        this.resolvePending();
      }, 1500);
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
        if (isException) {
          // Unsupported register block on this inverter model (e.g. battery on on-grid)
          this.skippedBlocks.add(block.startAddr);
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
        // MPPT_INFO_1 (count 13): PV1 Voltage (0.1V) at +0, BasicTemperature at +24
        const pvV = readU16(raw, DATA + 0);
        const temp = readI16(raw, DATA + 24);
        const patch: Record<string, number> = {};
        if (pvV !== null) patch.pv1Voltage = Number((pvV / 10).toFixed(1));
        if (temp !== null) patch.inverterTemp = temp;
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
        // TOTAL_ENERGY (count 8): BasicE_Total (+0), BasicE_Today (+12, /1000 kWh)
        const eToday = readU32(raw, DATA + 12);
        if (eToday !== null) {
          store.updateTelemetry({
            dailyYieldKwh: Number((eToday / 1000).toFixed(2)),
          });
        }
        break;
      }
      case 4168: {
        // CURRENT_POWER (count 2): BasicCurrentPower (INT32/UINT32, 0.1W)
        const pvW = readI32(raw, DATA + 0);
        if (pvW !== null) {
          store.updateTelemetry({
            pv1Power: Math.round(pvW / 10),
          });
        }
        break;
      }
      case 4864: {
        // GRID_POWER (count 18): 9 x INT32; NormalLoad phases at indices 5,6,7 (bytes +20, +24, +28)
        const pA = readI32(raw, DATA + 20) ?? 0;
        const pB = readI32(raw, DATA + 24) ?? 0;
        const pC = readI32(raw, DATA + 28) ?? 0;
        store.updateTelemetry({
          loadPower: Math.round((pA + pB + pC) / 10),
        });
        break;
      }
      case 4890: {
        // GRID_VOLTAGE (count 18): Phase A Voltage (+0, 0.1V), Phase A Current (+6, 0.01A)
        const vA = readU16(raw, DATA + 0);
        const iA = readI16(raw, DATA + 6);
        const patch: Record<string, number> = {};
        if (vA !== null) patch.gridVoltage = Number((vA / 10).toFixed(1));
        if (iA !== null) patch.gridCurrent = Number((iA / 100).toFixed(2));
        if (Object.keys(patch).length > 0) store.updateTelemetry(patch);
        break;
      }
      case 4918: {
        // NORMAL_TODAY (count 4): Grid Frequency at +4 (0.01 Hz)
        const freq = readU16(raw, DATA + 4);
        if (freq !== null) {
          store.updateTelemetry({
            gridFrequency: Number((freq / 100).toFixed(2)),
          });
        }
        break;
      }
      case 8192: {
        // BATTERY_INFO (count 19): SOC at +0 (%), Battery Voltage at +6 (0.1V)
        const soc = readU16(raw, DATA + 0);
        const batV = readU16(raw, DATA + 6);
        const patch: Record<string, number> = {};
        if (soc !== null && soc <= 100) patch.batterySoc = soc;
        if (batV !== null) patch.batteryVoltage = Number((batV / 10).toFixed(1));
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
      for (const block of POLL_BLOCKS) {
        if (!this.pollingActive || !this.device) break;
        if (this.skippedBlocks.has(block.startAddr)) continue;
        await this.sendBlockAndWait(block);
        await new Promise((r) => setTimeout(r, 120));
      }
      await new Promise((r) => setTimeout(r, 1500));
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

  private cleanupSubscriptions(): void {
    this.stopPolling();
    this.rxBuffer = [];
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
