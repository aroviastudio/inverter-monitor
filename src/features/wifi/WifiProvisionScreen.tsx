import React, { useMemo, useState } from 'react';
import {
  Alert,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { bleService } from '../../services/ble/BleManagerService';
import {
  buildWifiCommand,
  DEFAULT_CUSTOM_TEMPLATE,
  WifiProtocolMode,
} from '../../services/ble/WifiProvisionService';
import { useInverterStore } from '../../store/useInverterStore';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import { cardShadow, COLORS } from '../../theme/colors';

interface ConsoleEntry {
  id: string;
  dir: 'TX' | 'RX' | 'SYS';
  text: string;
  hex?: string;
  time: string;
}

export function WifiProvisionScreen() {
  const status = useTelemetryStore((s) => s.status);
  const activeInverter = useInverterStore((s) => s.getActiveInverter());

  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [mode, setMode] = useState<WifiProtocolMode>('at');
  const [customTemplate, setCustomTemplate] = useState(DEFAULT_CUSTOM_TEMPLATE);
  const [sending, setSending] = useState(false);
  const [logs, setLogs] = useState<ConsoleEntry[]>([]);

  const isLive = status === 'live';

  const preview = useMemo(
    () => buildWifiCommand(mode, ssid || 'MyHome24G', password ? '••••••' : 'password', customTemplate),
    [mode, ssid, password, customTemplate],
  );

  const appendLog = (entry: Omit<ConsoleEntry, 'id' | 'time'>) => {
    const time = new Date().toLocaleTimeString();
    setLogs((prev) => [
      { ...entry, id: `${Date.now()}-${Math.random()}`, time },
      ...prev.slice(0, 29),
    ]);
  };

  const executeSend = async () => {
    const payload = buildWifiCommand(mode, ssid, password, customTemplate);
    setSending(true);
    appendLog({
      dir: 'TX',
      text: payload.previewText.replace(password ? password : '\u0000', password ? '••••••' : ''),
      hex: payload.txHex,
    });

    const result = await bleService.sendProvisionCommand(payload.bytes, (ascii, hex) => {
      appendLog({ dir: 'RX', text: ascii, hex });
    });

    setSending(false);
    if (!result.ok) {
      appendLog({ dir: 'SYS', text: result.error ?? 'Failed to send Wi-Fi command.' });
    } else {
      appendLog({
        dir: 'SYS',
        text: 'Command written over BLE. Listening for logger response (live polling auto-resumes in 9s).',
      });
    }
  };

  const handleSend = () => {
    if (!isLive) {
      Alert.alert(
        'Bluetooth Not Connected',
        'Connect to your inverter on the Overview tab first before sending Wi-Fi credentials.',
      );
      return;
    }
    if (!ssid.trim()) {
      Alert.alert('Missing Network Name', 'Enter your 2.4 GHz Wi-Fi network name (SSID).');
      return;
    }

    Alert.alert(
      'Send Wi-Fi Credentials?',
      `This will send credentials for "${ssid.trim()}" over Bluetooth using the ${mode.toUpperCase()} frame format and briefly pause live telemetry polling.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Send via BLE', onPress: () => void executeSend() },
      ],
    );
  };

  const handleResumePolling = () => {
    bleService.resumePollingFromProvisioning();
    appendLog({ dir: 'SYS', text: 'Live Modbus telemetry polling resumed.' });
  };

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Wi-Fi Setup</Text>
          <Text style={styles.subtitle}>Provision inverter logger over Bluetooth</Text>
        </View>
        <View
          style={[
            styles.statusPill,
            isLive
              ? { backgroundColor: COLORS.greenSoft, borderColor: COLORS.greenBorder }
              : { backgroundColor: COLORS.surfaceMuted, borderColor: COLORS.border },
          ]}>
          <View
            style={[
              styles.statusDot,
              { backgroundColor: isLive ? COLORS.green : COLORS.inkMuted },
            ]}
          />
          <Text
            style={[
              styles.statusLabel,
              { color: isLive ? COLORS.green : COLORS.inkMuted },
            ]}>
            {isLive ? 'BLE READY' : 'OFFLINE'}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <ErrorBoundary fallbackTitle="Wi-Fi setup panel error">
          {/* 2.4 GHz Notice */}
          <View style={[styles.noticeCard, cardShadow]}>
            <Text style={styles.noticeTitle}>2.4 GHz Wi-Fi Required</Text>
            <Text style={styles.noticeText}>
              Most solar inverter Wi-Fi loggers only support 2.4 GHz networks (not 5 GHz). Keep
              your phone next to the inverter while provisioning
              {activeInverter ? ` ${activeInverter.name}` : ''}.
            </Text>
          </View>

          {/* Network Credentials Form */}
          <View style={[styles.card, cardShadow]}>
            <Text style={styles.cardHeading}>ROUTER CREDENTIALS</Text>

            <Text style={styles.label}>Wi-Fi Network Name (SSID)</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. HomeSolar_2.4G"
              placeholderTextColor={COLORS.inkMuted}
              autoCapitalize="none"
              autoCorrect={false}
              value={ssid}
              onChangeText={setSsid}
            />

            <Text style={[styles.label, { marginTop: 12 }]}>Wi-Fi Password</Text>
            <View style={styles.passwordWrap}>
              <TextInput
                style={[styles.input, styles.passwordInput]}
                placeholder="Enter Wi-Fi password"
                placeholderTextColor={COLORS.inkMuted}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                value={password}
                onChangeText={setPassword}
              />
              <TouchableOpacity
                style={styles.showBtn}
                onPress={() => setShowPassword((v) => !v)}>
                <Text style={styles.showBtnText}>{showPassword ? 'Hide' : 'Show'}</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Protocol Selector */}
          <View style={[styles.card, cardShadow]}>
            <Text style={styles.cardHeading}>LOGGER COMMAND FORMAT</Text>
            <Text style={styles.helperText}>
              Different BLE Wi-Fi dongles expect different command frames. Choose AT, JSON, or
              define a custom template using {'{SSID}'} and {'{PASS}'}.
            </Text>

            <View style={styles.segment}>
              {(
                [
                  { key: 'at', label: 'AT Cmd' },
                  { key: 'json', label: 'JSON' },
                  { key: 'custom', label: 'Custom' },
                ] as { key: WifiProtocolMode; label: string }[]
              ).map((item) => {
                const active = mode === item.key;
                return (
                  <TouchableOpacity
                    key={item.key}
                    style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                    onPress={() => setMode(item.key)}>
                    <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                      {item.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {mode === 'custom' ? (
              <View style={{ marginTop: 12 }}>
                <Text style={styles.label}>Custom Template</Text>
                <TextInput
                  style={[styles.input, styles.monoInput]}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={customTemplate}
                  onChangeText={setCustomTemplate}
                  placeholder="AT+WSMAC={SSID},{PASS}\r\n"
                  placeholderTextColor={COLORS.inkMuted}
                />
              </View>
            ) : null}

            <View style={styles.previewBox}>
              <Text style={styles.previewLabel}>PREVIEW FRAME</Text>
              <Text style={styles.previewCode}>{preview.previewText}</Text>
            </View>

            <TouchableOpacity
              style={[styles.primaryBtn, (!isLive || sending) && styles.btnDisabled]}
              disabled={sending}
              onPress={handleSend}>
              <Text style={styles.primaryBtnText}>
                {sending
                  ? 'Sending over BLE...'
                  : isLive
                    ? 'Send Wi-Fi Config via Bluetooth'
                    : 'Connect Bluetooth on Overview First'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.secondaryBtn} onPress={handleResumePolling}>
              <Text style={styles.secondaryBtnText}>Resume Live Telemetry Polling</Text>
            </TouchableOpacity>
          </View>

          {/* TX / RX Console */}
          <View style={[styles.card, cardShadow]}>
            <View style={styles.consoleHeader}>
              <Text style={styles.cardHeading}>PROVISIONING CONSOLE</Text>
              {logs.length > 0 ? (
                <TouchableOpacity onPress={() => setLogs([])}>
                  <Text style={styles.clearText}>Clear</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {logs.length === 0 ? (
              <Text style={styles.emptyConsole}>
                Responses from your inverter BLE module will appear here in ASCII and hex.
              </Text>
            ) : (
              logs.map((entry) => (
                <View key={entry.id} style={styles.logRow}>
                  <View style={styles.logTop}>
                    <Text
                      style={[
                        styles.logDir,
                        entry.dir === 'TX'
                          ? { color: COLORS.grid }
                          : entry.dir === 'RX'
                            ? { color: COLORS.green }
                            : { color: COLORS.solar },
                      ]}>
                      {entry.dir}
                    </Text>
                    <Text style={styles.logTime}>{entry.time}</Text>
                  </View>
                  <Text style={styles.logText}>{entry.text}</Text>
                  {entry.hex ? <Text style={styles.logHex}>HEX: {entry.hex}</Text> : null}
                </View>
              ))
            )}
          </View>
        </ErrorBoundary>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  title: { color: COLORS.ink, fontSize: 19, fontWeight: '800' },
  subtitle: { color: COLORS.inkMuted, fontSize: 12, marginTop: 1 },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusDot: { width: 7, height: 7, borderRadius: 3.5 },
  statusLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 0.6 },
  scroll: { padding: 16, paddingBottom: 32, gap: 14 },
  noticeCard: {
    backgroundColor: COLORS.solarSoft,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.solarBorder,
  },
  noticeTitle: { color: COLORS.solar, fontSize: 13, fontWeight: '800', marginBottom: 4 },
  noticeText: { color: COLORS.inkSecondary, fontSize: 12.5, lineHeight: 18 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  cardHeading: {
    color: COLORS.inkMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 10,
  },
  helperText: {
    color: COLORS.inkSecondary,
    fontSize: 12.5,
    lineHeight: 18,
    marginBottom: 12,
  },
  label: {
    color: COLORS.inkSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  input: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: COLORS.ink,
    fontSize: 14,
  },
  monoInput: { fontFamily: 'monospace', fontSize: 12.5 },
  passwordWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  passwordInput: { flex: 1 },
  showBtn: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  showBtnText: { color: COLORS.grid, fontSize: 12, fontWeight: '700' },
  segment: {
    flexDirection: 'row',
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: 10,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  segmentBtnActive: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  segmentText: { color: COLORS.inkMuted, fontSize: 12.5, fontWeight: '700' },
  segmentTextActive: { color: COLORS.grid },
  previewBox: {
    marginTop: 12,
    backgroundColor: COLORS.bg,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  previewLabel: {
    color: COLORS.inkMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  previewCode: { color: COLORS.ink, fontSize: 12, fontFamily: 'monospace' },
  primaryBtn: {
    backgroundColor: COLORS.grid,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 14,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  secondaryBtn: {
    marginTop: 10,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  secondaryBtnText: { color: COLORS.inkSecondary, fontSize: 12.5, fontWeight: '700' },
  btnDisabled: { opacity: 0.55 },
  consoleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  clearText: { color: COLORS.grid, fontSize: 12, fontWeight: '700', marginBottom: 10 },
  emptyConsole: { color: COLORS.inkMuted, fontSize: 12.5, fontStyle: 'italic' },
  logRow: {
    backgroundColor: COLORS.bg,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 8,
  },
  logTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 3,
  },
  logDir: { fontSize: 11, fontWeight: '800' },
  logTime: { color: COLORS.inkMuted, fontSize: 10.5 },
  logText: { color: COLORS.ink, fontSize: 12, fontFamily: 'monospace' },
  logHex: { color: COLORS.inkMuted, fontSize: 10.5, fontFamily: 'monospace', marginTop: 3 },
});
