import React, { useEffect, useState } from 'react';
import { StatusBar, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { AnalyticsScreen } from './src/features/analytics/AnalyticsScreen';
import { AuthScreen } from './src/features/auth/AuthScreen';
import { DashboardScreen } from './src/features/dashboard/DashboardScreen';
import { WifiProvisionScreen } from './src/features/wifi/WifiProvisionScreen';
import { bleService } from './src/services/ble/BleManagerService';
import {
  fetchLatestFromCloud,
  pushSnapshotToCloud,
} from './src/services/cloud/CloudSyncService';
import { useAuthStore } from './src/store/useAuthStore';
import { useInverterStore } from './src/store/useInverterStore';
import { useTelemetryStore } from './src/store/useTelemetryStore';
import { COLORS } from './src/theme/colors';

type TabKey = 'dashboard' | 'analytics' | 'wifi' | 'account';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'dashboard', label: 'Overview' },
  { key: 'analytics', label: 'History' },
  { key: 'wifi', label: 'Wi-Fi' },
  { key: 'account', label: 'Account' },
];

export default function App() {
  const [tab, setTab] = useState<TabKey>('dashboard');

  useEffect(() => {
    const initial = useInverterStore.getState().getActiveInverter();
    useTelemetryStore.getState().hydrateForInverter(initial?.id ?? null);

    if (initial) {
      void bleService.connect(initial);
    }

    const auth = useAuthStore.getState();
    if (auth.session && auth.preferRemoteView && !initial) {
      void fetchLatestFromCloud();
    }

    const syncInterval = setInterval(() => {
      const authState = useAuthStore.getState();
      const telState = useTelemetryStore.getState();
      const inv = useInverterStore.getState().getActiveInverter();
      if (!authState.session || !authState.autoSync) return;
      if (telState.status !== 'live' || !telState.telemetry.lastUpdated) return;

      const sortedLogs = Object.values(telState.dailyLedger).sort((a, b) =>
        b.date.localeCompare(a.date),
      );
      void pushSnapshotToCloud(
        inv?.id ?? 'default-inverter',
        inv?.name ?? 'My Inverter',
        telState.telemetry,
        sortedLogs,
      );
    }, 60000);

    return () => {
      clearInterval(syncInterval);
      void bleService.disconnect(true);
    };
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" backgroundColor={COLORS.surface} />
      <View style={styles.root}>
        <View style={[styles.screenSlot, tab !== 'dashboard' && styles.hidden]}>
          <ErrorBoundary fallbackTitle="Overview error">
            <DashboardScreen />
          </ErrorBoundary>
        </View>
        <View style={[styles.screenSlot, tab !== 'analytics' && styles.hidden]}>
          <ErrorBoundary fallbackTitle="History error">
            <AnalyticsScreen visible={tab === 'analytics'} />
          </ErrorBoundary>
        </View>
        <View style={[styles.screenSlot, tab !== 'wifi' && styles.hidden]}>
          <ErrorBoundary fallbackTitle="Wi-Fi setup error">
            <WifiProvisionScreen />
          </ErrorBoundary>
        </View>
        <View style={[styles.screenSlot, tab !== 'account' && styles.hidden]}>
          <ErrorBoundary fallbackTitle="Account error">
            <AuthScreen onContinueOffline={() => setTab('dashboard')} />
          </ErrorBoundary>
        </View>

        <SafeAreaView edges={['bottom']} style={styles.tabBarWrap}>
          <View style={styles.tabBar}>
            {TABS.map((item) => {
              const active = tab === item.key;
              return (
                <TouchableOpacity
                  key={item.key}
                  style={[styles.tabBtn, active && styles.tabBtnActive]}
                  onPress={() => setTab(item.key)}>
                  <View
                    style={[
                      styles.tabIndicator,
                      active && styles.tabIndicatorActive,
                    ]}
                  />
                  <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                    {item.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </SafeAreaView>
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bg },
  screenSlot: { flex: 1 },
  hidden: { display: 'none' },
  tabBarWrap: {
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  tabBar: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    paddingTop: 4,
    paddingBottom: 8,
    gap: 6,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 10,
  },
  tabBtnActive: {
    backgroundColor: COLORS.gridSoft,
  },
  tabIndicator: {
    width: 18,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'transparent',
    marginBottom: 4,
  },
  tabIndicatorActive: {
    backgroundColor: COLORS.grid,
  },
  tabLabel: {
    color: COLORS.inkMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  tabLabelActive: {
    color: COLORS.grid,
  },
});
