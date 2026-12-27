import { Buffer } from 'buffer';
import { BleManager, Characteristic, Device, Subscription } from 'react-native-ble-plx';
import { SavedInverter, useInverterStore } from '../../store/useInverterStore';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import { appendCRC16, bytesToHex, verifyCRC16 } from './crc16';
import { requestBlePermissions } from './permissions';

type QueuedCommand = {
  frame: number[];
  delayMs: number;
};

const STANDARD_GATT_PREFIXES = ['00001800-', '00001801-', '0000180a-', '0000180f-'];
const PREFERRED_SERVICE_HINTS = ['0000ffe0-', '0000fff0-', '6e400001-', '49535343-', '0000ae00-'];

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

class BleManagerService {
  private manager: BleManager | null = null;
  private device: Device | null = null;
  private notifySub: Subscription | null = null;
  private disconnectSub: Subscription | null = null;
  private activeInverter: SavedInverter | null = null;
  private writeWithResponse = false;

  private queue: QueuedCommand[] = [];
  private isProcessing = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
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

    // 1. Check if saved UUIDs exist on this device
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

    // 2. Auto-discover best service with writable + notifiable/indicatable characteristics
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

  enqueueCommand(frame: number[], delayMs = 250): void {
    this.queue.push({ frame, delayMs });
    void this.processQueue();
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;

    while (this.queue.length > 0 && this.device && this.activeInverter) {
      const cmd = this.queue.shift();
      if (!cmd) break;

      const withCrc = appendCRC16(cmd.frame);
      const base64Payload = Buffer.from(withCrc).toString('base64');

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
      }

      await new Promise((resolve) => setTimeout(resolve, cmd.delayMs));
    }

    this.isProcessing = false;
  }

  private handleIncomingBase64(base64: string): void {
    try {
      const raw = new Uint8Array(Buffer.from(base64, 'base64'));
      const valid = verifyCRC16(raw);

      useTelemetryStore.getState().updateDiagnostics({
        lastRxHex: bytesToHex(raw),
        crcValid: valid,
      });

      if (!valid) {
        // Silently drop corrupted frames so UI never receives NaN/RangeError
        return;
      }

      // TODO: Plug in your inverter's exact Modbus register map & scaling factors here.
      // Example safe parser guard for Modbus Read Holding Registers (0x03):
      if (raw.length >= 7 && raw[1] === 0x03) {
        const readU16 = (offset: number) =>
          offset + 1 < raw.length - 2 ? (raw[offset] << 8) | raw[offset + 1] : null;
        const v = readU16(3);
        if (v !== null) {
          useTelemetryStore.getState().updateTelemetry({
            gridVoltage: Number((v / 10).toFixed(1)),
          });
        }
      }
    } catch {
      // Ignore malformed packets
    }
  }

  private startPolling(): void {
    this.stopPolling();
    this.pollTimer = setInterval(() => {
      if (!this.device) return;
      // Default placeholder read frame: slave 1, func 0x03, reg 0x0000, count 10
      // Replace with your inverter's extracted register block.
      this.enqueueCommand([0x01, 0x03, 0x00, 0x00, 0x00, 0x0a], 250);
    }, 2000);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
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
    this.queue = [];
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
