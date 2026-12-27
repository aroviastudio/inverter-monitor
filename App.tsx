import React, { useEffect, useState } from 'react';
import { StatusBar, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { AnalyticsScreen } from './src/features/analytics/AnalyticsScreen';
import { DashboardScreen } from './src/features/dashboard/DashboardScreen';
import { bleService } from './src/services/ble/BleManagerService';
import { useInverterStore } from './src/store/useInverterStore';

type TabKey = 'dashboard' | 'analytics';

export default function App() {
  const [tab, setTab] = useState<TabKey>('dashboard');

  useEffect(() => {
    const initial = useInverterStore.getState().getActiveInverter();
    if (initial) {
      void bleService.connect(initial);
    }
    return () => {
      void bleService.disconnect(true);
    };
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor="#000000" />
      <View style={styles.root}>
        <View style={[styles.screenSlot, tab !== 'dashboard' && styles.hidden]}>
          <ErrorBoundary fallbackTitle="Dashboard error">
            <DashboardScreen />
          </ErrorBoundary>
        </View>
        <View style={[styles.screenSlot, tab !== 'analytics' && styles.hidden]}>
          <ErrorBoundary fallbackTitle="Analytics error">
            <AnalyticsScreen visible={tab === 'analytics'} />
          </ErrorBoundary>
        </View>

        <SafeAreaView edges={['bottom']} style={styles.tabBarWrap}>
          <View style={styles.tabBar}>
            <TouchableOpacity
              style={[styles.tabBtn, tab === 'dashboard' && styles.tabBtnActive]}
              onPress={() => setTab('dashboard')}>
              <Text style={[styles.tabLabel, tab === 'dashboard' && styles.tabLabelActive]}>
                Dashboard
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabBtn, tab === 'analytics' && styles.tabBtnActive]}
              onPress={() => setTab('analytics')}>
              <Text style={[styles.tabLabel, tab === 'analytics' && styles.tabLabelActive]}>
                Analytics
              </Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  screenSlot: { flex: 1 },
  hidden: { display: 'none' },
  tabBarWrap: {
    backgroundColor: '#0A0A0A',
    borderTopWidth: 1,
    borderTopColor: '#1E1E1E',
  },
  tabBar: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 10,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: '#121212',
    borderWidth: 1,
    borderColor: '#1E1E1E',
  },
  tabBtnActive: {
    backgroundColor: '#08262B',
    borderColor: '#00BCD4',
  },
  tabLabel: {
    color: '#888888',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  tabLabelActive: {
    color: '#00BCD4',
  },
});
