import React, { useState } from 'react';
import {
  Modal,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Device } from 'react-native-ble-plx';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { bleService } from '../../services/ble/BleManagerService';
import { SavedInverter, useInverterStore } from '../../store/useInverterStore';
import { useTelemetryStore } from '../../store/useTelemetryStore';

function formatVal(val: number | null, unit: string): string {
  return val === null ? '--' : `${val} ${unit}`;
}

const DEFAULT_SERVICE_UUID = '0000ff10-0000-1000-8000-00805f9b34fb';
const DEFAULT_WRITE_CHAR_UUID = '0000ff11-0000-1000-8000-00805f9b34fb';
const DEFAULT_NOTIFY_CHAR_UUID = '0000ff12-0000-1000-8000-00805f9b34fb';

export function DashboardScreen() {
  const { inverters, lastOpenedInverterId, setLastOpened, addInverter, getActiveInverter } =
    useInverterStore();
  const { status, telemetry, diagnostics } = useTelemetryStore();

  const [switcherVisible, setSwitcherVisible] = useState(false);
  const [scanned, setScanned] = useState<Device[]>([]);
  const active = getActiveInverter();

  const handleSelectInverter = (inv: SavedInverter) => {
    setLastOpened(inv.id);
    setSwitcherVisible(false);
    void bleService.connect(inv);
  };

  const handleScan = () => {
    setScanned([]);
    void bleService.scanNearby((device) => {
      setScanned((prev) => (prev.some((d) => d.id === device.id) ? prev : [...prev, device]));
    });
  };

  const handleAddDevice = (device: Device) => {
    const inv: SavedInverter = {
      id: device.id,
      name: device.name || device.localName || `Inverter ${device.id.slice(-4)}`,
      serviceUUID: DEFAULT_SERVICE_UUID,
      writeCharUUID: DEFAULT_WRITE_CHAR_UUID,
      notifyCharUUID: DEFAULT_NOTIFY_CHAR_UUID,
    };
    addInverter(inv);
    setSwitcherVisible(false);
    void bleService.connect(inv);
  };

  const handleConnectionToggle = () => {
    if (!active) {
      setSwitcherVisible(true);
      return;
    }
    if (status === 'live' || status === 'connecting' || status === 'reconnecting') {
      void bleService.disconnect(true);
    } else {
      void bleService.connect(active);
    }
  };

  const statusColor =
    status === 'live'
      ? '#00E676'
      : status === 'reconnecting' || status === 'connecting' || status === 'scanning'
        ? '#FFC107'
        : '#FF5252';

  const isThreePhase =
    (telemetry.gridVoltageB !== null && telemetry.gridVoltageB > 0) ||
    (telemetry.gridVoltageC !== null && telemetry.gridVoltageC > 0);

  const hasPv2 =
    (telemetry.pv2Voltage !== null && telemetry.pv2Voltage > 0) ||
    (telemetry.pv2Power !== null && telemetry.pv2Power > 0);

  const hasPv3 =
    (telemetry.pv3Voltage !== null && telemetry.pv3Voltage > 0) ||
    (telemetry.pv3Power !== null && telemetry.pv3Power > 0);

  const combinedSolarPower =
    telemetry.solarPower ??
    (telemetry.pv1Power !== null
      ? (telemetry.pv1Power ?? 0) +
        (telemetry.pv2Power ?? 0) +
        (telemetry.pv3Power ?? 0)
      : null);

  return (
    <SafeAreaView style={styles.root}>
      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.selector} onPress={() => setSwitcherVisible(true)}>
          <View style={[styles.dot, { backgroundColor: statusColor }]} />
          <View style={styles.selectorMeta}>
            <Text style={styles.inverterName} numberOfLines={1}>
              {active ? active.name : 'Select Inverter'}
            </Text>
            <Text style={styles.statusText}>{status.toUpperCase()}</Text>
          </View>
          <Text style={styles.chevron}>▾</Text>
        </TouchableOpacity>

        {active ? (
          <TouchableOpacity style={styles.connBtn} onPress={handleConnectionToggle}>
            <Text style={styles.connBtnText}>
              {status === 'live' || status === 'connecting' || status === 'reconnecting'
                ? 'Disconnect'
                : 'Connect'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <ErrorBoundary fallbackTitle="Telemetry panel crashed">
          <Text style={styles.sectionTitle}>GRID & LOAD</Text>
          <View style={styles.grid}>
            <MetricCard
              label="Grid Voltage"
              value={formatVal(telemetry.gridVoltage, 'V')}
              accent="#00BCD4"
            />
            <MetricCard
              label="Grid Current"
              value={formatVal(telemetry.gridCurrent, 'A')}
              accent="#00BCD4"
            />
            <MetricCard
              label="Grid Power"
              value={formatVal(telemetry.gridPower, 'W')}
              accent="#00BCD4"
            />
            <MetricCard
              label="Frequency"
              value={formatVal(telemetry.gridFrequency, 'Hz')}
              accent="#00BCD4"
            />
            <MetricCard
              label="Load Power"
              value={formatVal(telemetry.loadPower, 'W')}
              accent="#FF9800"
            />
            <MetricCard
              label="Load Voltage"
              value={formatVal(telemetry.loadVoltage, 'V')}
              accent="#FF9800"
            />
          </View>

          {isThreePhase ? (
            <>
              <Text style={styles.sectionTitle}>PHASES B & C</Text>
              <View style={styles.grid}>
                <MetricCard
                  label="Phase B Voltage"
                  value={formatVal(telemetry.gridVoltageB, 'V')}
                  accent="#00BCD4"
                />
                <MetricCard
                  label="Phase B Current"
                  value={formatVal(telemetry.gridCurrentB, 'A')}
                  accent="#00BCD4"
                />
                <MetricCard
                  label="Phase C Voltage"
                  value={formatVal(telemetry.gridVoltageC, 'V')}
                  accent="#00BCD4"
                />
                <MetricCard
                  label="Phase C Current"
                  value={formatVal(telemetry.gridCurrentC, 'A')}
                  accent="#00BCD4"
                />
              </View>
            </>
          ) : null}

          <Text style={styles.sectionTitle}>SOLAR (PV)</Text>
          <View style={styles.grid}>
            <MetricCard
              label="Total PV Power"
              value={formatVal(combinedSolarPower, 'W')}
              accent="#FFC107"
            />
            <MetricCard
              label="Daily Yield"
              value={formatVal(telemetry.dailyYieldKwh, 'kWh')}
              accent="#00E676"
            />
            <MetricCard
              label="Total Yield"
              value={formatVal(telemetry.totalYieldKwh, 'kWh')}
              accent="#00E676"
            />
            <MetricCard
              label="PV1 Power"
              value={formatVal(telemetry.pv1Power, 'W')}
              accent="#FFC107"
            />
            <MetricCard
              label="PV1 Voltage"
              value={formatVal(telemetry.pv1Voltage, 'V')}
              accent="#FFC107"
            />
            <MetricCard
              label="PV1 Current"
              value={formatVal(telemetry.pv1Current, 'A')}
              accent="#FFC107"
            />
            {hasPv2 ? (
              <>
                <MetricCard
                  label="PV2 Voltage"
                  value={formatVal(telemetry.pv2Voltage, 'V')}
                  accent="#FFC107"
                />
                <MetricCard
                  label="PV2 Current"
                  value={formatVal(telemetry.pv2Current, 'A')}
                  accent="#FFC107"
                />
                <MetricCard
                  label="PV2 Power"
                  value={formatVal(telemetry.pv2Power, 'W')}
                  accent="#FFC107"
                />
              </>
            ) : null}
            {hasPv3 ? (
              <>
                <MetricCard
                  label="PV3 Voltage"
                  value={formatVal(telemetry.pv3Voltage, 'V')}
                  accent="#FFC107"
                />
                <MetricCard
                  label="PV3 Current"
                  value={formatVal(telemetry.pv3Current, 'A')}
                  accent="#FFC107"
                />
                <MetricCard
                  label="PV3 Power"
                  value={formatVal(telemetry.pv3Power, 'W')}
                  accent="#FFC107"
                />
              </>
            ) : null}
          </View>

          <Text style={styles.sectionTitle}>BATTERY & HEALTH</Text>
          <View style={styles.grid}>
            <MetricCard
              label="Battery Voltage"
              value={formatVal(telemetry.batteryVoltage, 'V')}
              accent="#00E676"
            />
            <MetricCard
              label="Battery Current"
              value={formatVal(telemetry.batteryCurrent, 'A')}
              accent="#00E676"
            />
            <MetricCard
              label="Battery Power"
              value={formatVal(telemetry.batteryPower, 'W')}
              accent="#00E676"
            />
            <MetricCard
              label="State of Charge"
              value={formatVal(telemetry.batterySoc, '%')}
              accent="#00E676"
            />
            <MetricCard
              label="Battery Temp"
              value={formatVal(telemetry.batteryTemp, '°C')}
              accent="#FF9800"
            />
            <MetricCard
              label="Inverter Temp"
              value={formatVal(telemetry.inverterTemp, '°C')}
              accent="#FF9800"
            />
            {telemetry.batteryChargeTodayKwh !== null ? (
              <MetricCard
                label="Charge Today"
                value={formatVal(telemetry.batteryChargeTodayKwh, 'kWh')}
                accent="#00E676"
              />
            ) : null}
            {telemetry.batteryDischargeTodayKwh !== null ? (
              <MetricCard
                label="Discharge Today"
                value={formatVal(telemetry.batteryDischargeTodayKwh, 'kWh')}
                accent="#FF9800"
              />
            ) : null}
            <MetricCard label="Mode" value={telemetry.operatingMode} accent="#FFFFFF" />
          </View>

          <Text style={styles.sectionTitle}>DIAGNOSTICS</Text>
          <View style={styles.diagCard}>
            <Text style={styles.diagText}>TX: {diagnostics.lastTxHex || '--'}</Text>
            <Text style={styles.diagText}>RX: {diagnostics.lastRxHex || '--'}</Text>
            <Text style={styles.diagText}>
              CRC: {diagnostics.crcValid === null ? '--' : diagnostics.crcValid ? 'PASS' : 'FAIL'}
            </Text>
            <Text style={styles.diagText}>
              Updated:{' '}
              {telemetry.lastUpdated
                ? new Date(telemetry.lastUpdated).toLocaleTimeString()
                : '--'}
            </Text>
            {diagnostics.lastError ? (
              <Text style={[styles.diagText, { color: '#FF5252' }]}>
                ERR: {diagnostics.lastError}
              </Text>
            ) : null}
          </View>
        </ErrorBoundary>
      </ScrollView>

      {/* Zero-Auth Inverter Switcher Modal */}
      <Modal visible={switcherVisible} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitle}>Switch Inverter (No Auth)</Text>

            {inverters.length === 0 ? (
              <Text style={styles.emptyText}>
                No saved inverters yet. Scan nearby BLE devices below.
              </Text>
            ) : (
              inverters.map((inv) => (
                <TouchableOpacity
                  key={inv.id}
                  style={[
                    styles.invRow,
                    inv.id === lastOpenedInverterId && styles.invRowActive,
                  ]}
                  onPress={() => handleSelectInverter(inv)}>
                  <Text style={styles.invRowName}>{inv.name}</Text>
                  <Text style={styles.invRowId}>{inv.id}</Text>
                </TouchableOpacity>
              ))
            )}

            <TouchableOpacity style={styles.scanBtn} onPress={handleScan}>
              <Text style={styles.scanBtnText}>Scan Nearby BLE Devices</Text>
            </TouchableOpacity>

            <ScrollView style={styles.scanList}>
              {scanned.map((d) => (
                <TouchableOpacity
                  key={d.id}
                  style={styles.scanRow}
                  onPress={() => handleAddDevice(d)}>
                  <Text style={styles.invRowName}>
                    {d.name || d.localName || 'Unnamed Device'}
                  </Text>
                  <Text style={styles.invRowId}>
                    {d.id} · RSSI {d.rssi ?? '--'}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <TouchableOpacity style={styles.closeBtn} onPress={() => setSwitcherVisible(false)}>
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function MetricCard({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardLabel}>{label}</Text>
      <Text style={[styles.cardValue, { color: accent }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#1E1E1E',
    gap: 10,
  },
  selector: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  selectorMeta: { flex: 1 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  inverterName: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  statusText: { color: '#888888', fontSize: 11, fontWeight: '600', letterSpacing: 1 },
  chevron: { color: '#00BCD4', fontSize: 16 },
  connBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#181818',
    borderWidth: 1,
    borderColor: '#2E2E2E',
  },
  connBtnText: { color: '#00BCD4', fontSize: 12, fontWeight: '700' },
  scroll: { padding: 16, paddingBottom: 28 },
  sectionTitle: {
    color: '#666666',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginTop: 16,
    marginBottom: 8,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  card: {
    width: '48%',
    backgroundColor: '#111111',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#222222',
  },
  cardLabel: { color: '#999999', fontSize: 12, marginBottom: 6 },
  cardValue: { fontSize: 21, fontWeight: '700' },
  diagCard: {
    backgroundColor: '#0D0D0D',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#222222',
  },
  diagText: { color: '#BBBBBB', fontSize: 12, fontFamily: 'monospace', marginBottom: 4 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'flex-end',
  },
  modalBox: {
    backgroundColor: '#121212',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '80%',
  },
  modalTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginBottom: 14 },
  emptyText: { color: '#888888', fontSize: 13, marginBottom: 12 },
  invRow: {
    padding: 12,
    borderRadius: 10,
    backgroundColor: '#1C1C1C',
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#2C2C2C',
  },
  invRowActive: { borderColor: '#00BCD4' },
  invRowName: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  invRowId: { color: '#888888', fontSize: 12, marginTop: 2 },
  scanBtn: {
    backgroundColor: '#00BCD4',
    padding: 12,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 8,
  },
  scanBtnText: { color: '#000000', fontWeight: '700', fontSize: 14 },
  scanList: { maxHeight: 180, marginTop: 10 },
  scanRow: {
    padding: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#262626',
  },
  closeBtn: { marginTop: 14, alignItems: 'center', padding: 10 },
  closeBtnText: { color: '#FF9800', fontWeight: '700', fontSize: 15 },
});
