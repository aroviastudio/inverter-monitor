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
import { BrandMark } from '../../components/BrandMark';
import { EnergyFlowDiagram } from '../../components/EnergyFlowDiagram';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { bleService } from '../../services/ble/BleManagerService';
import { fetchLatestFromCloud } from '../../services/cloud/CloudSyncService';
import { useAuthStore } from '../../store/useAuthStore';
import { SavedInverter, useInverterStore } from '../../store/useInverterStore';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import { cardShadow, COLORS } from '../../theme/colors';

function formatVal(val: number | null, unit: string): string {
  return val === null ? '--' : `${val} ${unit}`;
}

const DEFAULT_SERVICE_UUID = '0000ff10-0000-1000-8000-00805f9b34fb';
const DEFAULT_WRITE_CHAR_UUID = '0000ff11-0000-1000-8000-00805f9b34fb';
const DEFAULT_NOTIFY_CHAR_UUID = '0000ff12-0000-1000-8000-00805f9b34fb';

export function DashboardScreen() {
  const {
    inverters,
    lastOpenedInverterId,
    setLastOpened,
    addInverter,
    removeInverter,
    getActiveInverter,
  } = useInverterStore();

  const { status, telemetry, diagnostics, dataSource, remoteUpdatedAt, hydrateForInverter } =
    useTelemetryStore();
  const session = useAuthStore((s) => s.session);
  const syncStatus = useAuthStore((s) => s.syncStatus);

  const [switcherVisible, setSwitcherVisible] = useState(false);
  const [scanned, setScanned] = useState<Device[]>([]);
  const [diagOpen, setDiagOpen] = useState(false);
  const [refreshingCloud, setRefreshingCloud] = useState(false);
  const active = getActiveInverter();

  const handleSelectInverter = (inv: SavedInverter) => {
    setLastOpened(inv.id);
    hydrateForInverter(inv.id);
    setSwitcherVisible(false);
    void bleService.connect(inv);
  };

  const handleRemoveInverter = (inv: SavedInverter) => {
    if (inv.id === active?.id) {
      void bleService.disconnect(true);
    }
    removeInverter(inv.id);
    const next = useInverterStore.getState().getActiveInverter();
    hydrateForInverter(next?.id ?? null);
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
    hydrateForInverter(inv.id);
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

  const handleRefreshCloud = async () => {
    setRefreshingCloud(true);
    await fetchLatestFromCloud();
    setRefreshingCloud(false);
  };

  const statusColor =
    status === 'live'
      ? COLORS.green
      : status === 'reconnecting' || status === 'connecting' || status === 'scanning'
        ? COLORS.solar
        : COLORS.inkMuted;

  const isThreePhase =
    (telemetry.gridVoltageB !== null && telemetry.gridVoltageB > 0) ||
    (telemetry.gridVoltageC !== null && telemetry.gridVoltageC > 0);

  const hasPv2 =
    (telemetry.pv2Voltage !== null && telemetry.pv2Voltage > 0) ||
    (telemetry.pv2Power !== null && telemetry.pv2Power > 0);

  const hasPv3 =
    (telemetry.pv3Voltage !== null && telemetry.pv3Voltage > 0) ||
    (telemetry.pv3Power !== null && telemetry.pv3Power > 0);

  const hasBattery =
    telemetry.batterySoc !== null ||
    telemetry.batteryVoltage !== null ||
    telemetry.batteryPower !== null;

  const combinedSolarPower =
    telemetry.solarPower ??
    (telemetry.pv1Power !== null
      ? (telemetry.pv1Power ?? 0) +
        (telemetry.pv2Power ?? 0) +
        (telemetry.pv3Power ?? 0)
      : null);

  const savedAtLabel = telemetry.lastUpdated
    ? new Date(telemetry.lastUpdated).toLocaleString()
    : null;

  const remoteAtLabel = remoteUpdatedAt
    ? new Date(remoteUpdatedAt).toLocaleString()
    : null;

  return (
    <SafeAreaView style={styles.root}>
      {/* Clean Daylight Header */}
      <View style={styles.header}>
        <BrandMark size={38} />

        <TouchableOpacity style={styles.selector} onPress={() => setSwitcherVisible(true)}>
          <View style={styles.selectorMeta}>
            <View style={styles.nameRow}>
              <View style={[styles.dot, { backgroundColor: statusColor }]} />
              <Text style={styles.inverterName} numberOfLines={1}>
                {active ? active.name : 'Select Inverter'}
              </Text>
              <Text style={styles.chevron}>▾</Text>
            </View>
            <Text style={styles.statusText}>
              {status === 'live'
                ? 'Bluetooth Live'
                : status === 'offline'
                  ? 'Offline · Tap to pair'
                  : status.charAt(0).toUpperCase() + status.slice(1)}
            </Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.connBtn,
            status === 'live' && styles.connBtnLive,
          ]}
          onPress={handleConnectionToggle}>
          <Text
            style={[
              styles.connBtnText,
              status === 'live' && { color: COLORS.inkSecondary },
            ]}>
            {!active
              ? 'Pair'
              : status === 'live' || status === 'connecting' || status === 'reconnecting'
                ? 'Disconnect'
                : 'Connect'}
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <ErrorBoundary fallbackTitle="Overview panel error">
          {/* Offline / Cached / Remote Banner */}
          {status !== 'live' && (dataSource === 'cached' || dataSource === 'remote') ? (
            <View
              style={[
                styles.banner,
                dataSource === 'remote' ? styles.bannerRemote : styles.bannerCached,
              ]}>
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.bannerTitle,
                    { color: dataSource === 'remote' ? COLORS.grid : COLORS.solar },
                  ]}>
                  {dataSource === 'remote'
                    ? 'Viewing Remote Cloud Snapshot'
                    : 'Showing Last Saved Offline Data'}
                </Text>
                <Text style={styles.bannerSub}>
                  {dataSource === 'remote'
                    ? `Recorded ${remoteAtLabel ?? savedAtLabel ?? 'recently'}`
                    : `Saved ${savedAtLabel ?? 'locally'} · Connect Bluetooth for live updates`}
                </Text>
              </View>
              {session ? (
                <TouchableOpacity
                  style={styles.bannerBtn}
                  disabled={refreshingCloud}
                  onPress={() => void handleRefreshCloud()}>
                  <Text style={styles.bannerBtnText}>
                    {refreshingCloud ? '...' : 'Refresh'}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {status === 'live' && session && syncStatus === 'ok' ? (
            <View style={styles.syncChip}>
              <View style={[styles.dot, { backgroundColor: COLORS.green }]} />
              <Text style={styles.syncChipText}>Cloud synced</Text>
            </View>
          ) : null}

          {/* Animated Live Energy Flow Hero Card */}
          <EnergyFlowDiagram
            telemetry={telemetry}
            status={status}
            dataSource={dataSource}
          />

          {/* Top KPI Strip */}
          <View style={styles.kpiRow}>
            <KpiCard
              label="Today's Yield"
              value={telemetry.dailyYieldKwh !== null ? `${telemetry.dailyYieldKwh}` : '--'}
              unit="kWh"
              accent={COLORS.green}
              bg={COLORS.greenSoft}
            />
            <KpiCard
              label="Lifetime Yield"
              value={telemetry.totalYieldKwh !== null ? `${telemetry.totalYieldKwh}` : '--'}
              unit="kWh"
              accent={COLORS.grid}
              bg={COLORS.gridSoft}
            />
          </View>

          <View style={styles.kpiRow}>
            <KpiCard
              label="Solar Output"
              value={combinedSolarPower !== null ? `${combinedSolarPower}` : '--'}
              unit="W"
              accent={COLORS.solar}
              bg={COLORS.solarSoft}
            />
            <KpiCard
              label="Inverter Temp"
              value={telemetry.inverterTemp !== null ? `${telemetry.inverterTemp}` : '--'}
              unit="°C"
              accent={COLORS.load}
              bg={COLORS.loadSoft}
            />
          </View>

          {/* Grid & Load */}
          <Text style={styles.sectionTitle}>GRID & LOAD</Text>
          <View style={styles.grid}>
            <MetricCard
              label="Grid Voltage"
              value={formatVal(telemetry.gridVoltage, 'V')}
              accent={COLORS.grid}
            />
            <MetricCard
              label="Grid Current"
              value={formatVal(telemetry.gridCurrent, 'A')}
              accent={COLORS.grid}
            />
            <MetricCard
              label="Grid Power"
              value={formatVal(telemetry.gridPower, 'W')}
              accent={COLORS.grid}
            />
            <MetricCard
              label="Frequency"
              value={formatVal(telemetry.gridFrequency, 'Hz')}
              accent={COLORS.grid}
            />
            <MetricCard
              label="Load Power"
              value={formatVal(telemetry.loadPower, 'W')}
              accent={COLORS.load}
            />
            <MetricCard
              label="Load Voltage"
              value={formatVal(telemetry.loadVoltage, 'V')}
              accent={COLORS.load}
            />
          </View>

          {isThreePhase ? (
            <>
              <Text style={styles.sectionTitle}>PHASES B & C</Text>
              <View style={styles.grid}>
                <MetricCard
                  label="Phase B Voltage"
                  value={formatVal(telemetry.gridVoltageB, 'V')}
                  accent={COLORS.grid}
                />
                <MetricCard
                  label="Phase B Current"
                  value={formatVal(telemetry.gridCurrentB, 'A')}
                  accent={COLORS.grid}
                />
                <MetricCard
                  label="Phase C Voltage"
                  value={formatVal(telemetry.gridVoltageC, 'V')}
                  accent={COLORS.grid}
                />
                <MetricCard
                  label="Phase C Current"
                  value={formatVal(telemetry.gridCurrentC, 'A')}
                  accent={COLORS.grid}
                />
              </View>
            </>
          ) : null}

          {/* Solar Strings */}
          <Text style={styles.sectionTitle}>SOLAR STRINGS (PV)</Text>
          <View style={styles.grid}>
            <MetricCard
              label="PV1 Power"
              value={formatVal(telemetry.pv1Power, 'W')}
              accent={COLORS.solar}
            />
            <MetricCard
              label="PV1 Voltage"
              value={formatVal(telemetry.pv1Voltage, 'V')}
              accent={COLORS.solar}
            />
            <MetricCard
              label="PV1 Current"
              value={formatVal(telemetry.pv1Current, 'A')}
              accent={COLORS.solar}
            />
            {hasPv2 ? (
              <>
                <MetricCard
                  label="PV2 Power"
                  value={formatVal(telemetry.pv2Power, 'W')}
                  accent={COLORS.solar}
                />
                <MetricCard
                  label="PV2 Voltage"
                  value={formatVal(telemetry.pv2Voltage, 'V')}
                  accent={COLORS.solar}
                />
                <MetricCard
                  label="PV2 Current"
                  value={formatVal(telemetry.pv2Current, 'A')}
                  accent={COLORS.solar}
                />
              </>
            ) : null}
            {hasPv3 ? (
              <>
                <MetricCard
                  label="PV3 Power"
                  value={formatVal(telemetry.pv3Power, 'W')}
                  accent={COLORS.solar}
                />
                <MetricCard
                  label="PV3 Voltage"
                  value={formatVal(telemetry.pv3Voltage, 'V')}
                  accent={COLORS.solar}
                />
                <MetricCard
                  label="PV3 Current"
                  value={formatVal(telemetry.pv3Current, 'A')}
                  accent={COLORS.solar}
                />
              </>
            ) : null}
          </View>

          {/* Battery (when present) */}
          {hasBattery ? (
            <>
              <Text style={styles.sectionTitle}>BATTERY STORAGE</Text>
              <View style={styles.grid}>
                <MetricCard
                  label="State of Charge"
                  value={formatVal(telemetry.batterySoc, '%')}
                  accent={COLORS.green}
                />
                <MetricCard
                  label="Battery Power"
                  value={formatVal(telemetry.batteryPower, 'W')}
                  accent={COLORS.green}
                />
                <MetricCard
                  label="Battery Voltage"
                  value={formatVal(telemetry.batteryVoltage, 'V')}
                  accent={COLORS.green}
                />
                <MetricCard
                  label="Battery Current"
                  value={formatVal(telemetry.batteryCurrent, 'A')}
                  accent={COLORS.green}
                />
                {telemetry.batteryTemp !== null ? (
                  <MetricCard
                    label="Battery Temp"
                    value={formatVal(telemetry.batteryTemp, '°C')}
                    accent={COLORS.load}
                  />
                ) : null}
                {telemetry.batteryChargeTodayKwh !== null ? (
                  <MetricCard
                    label="Charge Today"
                    value={formatVal(telemetry.batteryChargeTodayKwh, 'kWh')}
                    accent={COLORS.green}
                  />
                ) : null}
                {telemetry.batteryDischargeTodayKwh !== null ? (
                  <MetricCard
                    label="Discharge Today"
                    value={formatVal(telemetry.batteryDischargeTodayKwh, 'kWh')}
                    accent={COLORS.load}
                  />
                ) : null}
              </View>
            </>
          ) : null}

          {/* Collapsible Diagnostics */}
          <TouchableOpacity
            style={[styles.diagToggle, cardShadow]}
            onPress={() => setDiagOpen((v) => !v)}>
            <Text style={styles.diagToggleTitle}>BLE / Modbus Diagnostics</Text>
            <View style={styles.diagToggleRight}>
              <Text
                style={[
                  styles.crcBadge,
                  diagnostics.crcValid === true
                    ? { color: COLORS.green }
                    : diagnostics.crcValid === false
                      ? { color: COLORS.danger }
                      : { color: COLORS.inkMuted },
                ]}>
                {diagnostics.crcValid === null
                  ? 'CRC --'
                  : diagnostics.crcValid
                    ? 'CRC OK'
                    : 'CRC FAIL'}
              </Text>
              <Text style={styles.chevron}>{diagOpen ? '▴' : '▾'}</Text>
            </View>
          </TouchableOpacity>

          {diagOpen ? (
            <View style={styles.diagCard}>
              <Text style={styles.diagText}>TX: {diagnostics.lastTxHex || '--'}</Text>
              <Text style={styles.diagText}>RX: {diagnostics.lastRxHex || '--'}</Text>
              <Text style={styles.diagText}>
                Updated: {savedAtLabel ?? '--'}
              </Text>
              {diagnostics.lastError ? (
                <Text style={[styles.diagText, { color: COLORS.danger }]}>
                  ERR: {diagnostics.lastError}
                </Text>
              ) : null}
            </View>
          ) : null}
        </ErrorBoundary>
      </ScrollView>

      {/* Zero-Auth Inverter Switcher Modal */}
      <Modal visible={switcherVisible} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Saved Inverters</Text>
              <TouchableOpacity onPress={() => setSwitcherVisible(false)}>
                <Text style={styles.modalClose}>Done</Text>
              </TouchableOpacity>
            </View>

            {inverters.length === 0 ? (
              <Text style={styles.emptyText}>
                No saved inverters yet. Scan nearby Bluetooth devices below.
              </Text>
            ) : (
              inverters.map((inv) => (
                <View
                  key={inv.id}
                  style={[
                    styles.invRow,
                    inv.id === lastOpenedInverterId && styles.invRowActive,
                  ]}>
                  <TouchableOpacity
                    style={{ flex: 1 }}
                    onPress={() => handleSelectInverter(inv)}>
                    <Text style={styles.invRowName}>{inv.name}</Text>
                    <Text style={styles.invRowId}>{inv.id}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.removeBtn}
                    onPress={() => handleRemoveInverter(inv)}>
                    <Text style={styles.removeBtnText}>Remove</Text>
                  </TouchableOpacity>
                </View>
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
                    {d.id} · RSSI {d.rssi ?? '--'} dBm
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function KpiCard({
  label,
  value,
  unit,
  accent,
  bg,
}: {
  label: string;
  value: string;
  unit: string;
  accent: string;
  bg: string;
}) {
  return (
    <View style={[styles.kpiCard, cardShadow]}>
      <View style={[styles.kpiAccentBar, { backgroundColor: bg }]}>
        <Text style={[styles.kpiLabel, { color: accent }]}>{label}</Text>
      </View>
      <View style={styles.kpiValueRow}>
        <Text style={styles.kpiValue}>{value}</Text>
        <Text style={styles.kpiUnit}>{unit}</Text>
      </View>
    </View>
  );
}

function MetricCard({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <View style={[styles.card, cardShadow]}>
      <View style={styles.metricTop}>
        <View style={[styles.metricDot, { backgroundColor: accent }]} />
        <Text style={styles.cardLabel}>{label}</Text>
      </View>
      <Text style={styles.cardValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: 10,
  },
  selector: { flex: 1 },
  selectorMeta: { flex: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  inverterName: { color: COLORS.ink, fontSize: 15.5, fontWeight: '800', flexShrink: 1 },
  statusText: { color: COLORS.inkMuted, fontSize: 11.5, marginTop: 1 },
  chevron: { color: COLORS.grid, fontSize: 14, fontWeight: '700' },
  connBtn: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: COLORS.grid,
  },
  connBtnLive: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  connBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '700' },
  scroll: { padding: 14, paddingBottom: 28, gap: 12 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  bannerCached: {
    backgroundColor: COLORS.solarSoft,
    borderColor: COLORS.solarBorder,
  },
  bannerRemote: {
    backgroundColor: COLORS.gridSoft,
    borderColor: COLORS.gridBorder,
  },
  bannerTitle: { fontSize: 12.5, fontWeight: '800' },
  bannerSub: { color: COLORS.inkSecondary, fontSize: 11.5, marginTop: 2 },
  bannerBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  bannerBtnText: { color: COLORS.grid, fontSize: 11.5, fontWeight: '700' },
  syncChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.greenSoft,
    borderColor: COLORS.greenBorder,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  syncChipText: { color: COLORS.green, fontSize: 11, fontWeight: '700' },
  kpiRow: { flexDirection: 'row', gap: 10 },
  kpiCard: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  kpiAccentBar: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginBottom: 8,
  },
  kpiLabel: { fontSize: 11, fontWeight: '700' },
  kpiValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  kpiValue: { color: COLORS.ink, fontSize: 22, fontWeight: '800' },
  kpiUnit: { color: COLORS.inkMuted, fontSize: 12, fontWeight: '600' },
  sectionTitle: {
    color: COLORS.inkMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.1,
    marginTop: 6,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  card: {
    width: '48.3%',
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 13,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  metricTop: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  metricDot: { width: 7, height: 7, borderRadius: 3.5 },
  cardLabel: { color: COLORS.inkMuted, fontSize: 11.5, fontWeight: '600' },
  cardValue: { color: COLORS.ink, fontSize: 18, fontWeight: '800' },
  diagToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginTop: 6,
  },
  diagToggleTitle: { color: COLORS.inkSecondary, fontSize: 13, fontWeight: '700' },
  diagToggleRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  crcBadge: { fontSize: 11, fontWeight: '800' },
  diagCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  diagText: { color: COLORS.inkSecondary, fontSize: 11.5, fontFamily: 'monospace', marginBottom: 4 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.45)',
    justifyContent: 'flex-end',
  },
  modalBox: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    maxHeight: '82%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  modalTitle: { color: COLORS.ink, fontSize: 18, fontWeight: '800' },
  modalClose: { color: COLORS.grid, fontSize: 15, fontWeight: '700' },
  emptyText: { color: COLORS.inkMuted, fontSize: 13, marginBottom: 12 },
  invRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    backgroundColor: COLORS.bg,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 10,
  },
  invRowActive: {
    borderColor: COLORS.grid,
    backgroundColor: COLORS.gridSoft,
  },
  invRowName: { color: COLORS.ink, fontSize: 14.5, fontWeight: '700' },
  invRowId: { color: COLORS.inkMuted, fontSize: 11.5, marginTop: 2 },
  removeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: COLORS.dangerSoft,
  },
  removeBtnText: { color: COLORS.danger, fontSize: 11.5, fontWeight: '700' },
  scanBtn: {
    backgroundColor: COLORS.grid,
    padding: 13,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  scanBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  scanList: { maxHeight: 200, marginTop: 10 },
  scanRow: {
    paddingVertical: 11,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
});
