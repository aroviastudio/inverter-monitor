import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { bleService } from '../../services/ble/BleManagerService';
import { ChartGranularity, useTelemetryStore } from '../../store/useTelemetryStore';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function formatDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

function formatMonthKey(year: number, month1To12: number): string {
  return `${year}-${String(month1To12).padStart(2, '0')}`;
}

export function AnalyticsScreen({ visible }: { visible: boolean }) {
  const { status, charts, liveHistory } = useTelemetryStore();

  const [granularity, setGranularity] = useState<ChartGranularity>('daily');
  const [selectedDate, setSelectedDate] = useState<Date>(() => startOfDay(new Date()));
  const [selectedYear, setSelectedYear] = useState<number>(() => new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(() => new Date().getMonth() + 1);
  const [selectedBarIndex, setSelectedBarIndex] = useState<number | null>(null);

  const now = new Date();
  const today = startOfDay(now);

  const targetKey = useMemo(() => {
    if (granularity === 'daily') return formatDateKey(selectedDate);
    if (granularity === 'monthly') return formatMonthKey(selectedYear, selectedMonth);
    return String(selectedYear);
  }, [granularity, selectedDate, selectedYear, selectedMonth]);

  const activeSeries = charts[granularity];
  const keyMatches = activeSeries.key === targetKey;

  const canStepForward = useMemo(() => {
    if (granularity === 'daily') {
      return selectedDate.getTime() < today.getTime();
    }
    if (granularity === 'monthly') {
      return (
        selectedYear < now.getFullYear() ||
        (selectedYear === now.getFullYear() && selectedMonth < now.getMonth() + 1)
      );
    }
    return selectedYear < now.getFullYear();
  }, [granularity, selectedDate, selectedYear, selectedMonth, today.getTime(), now.getFullYear(), now.getMonth()]);

  const triggerFetch = () => {
    if (granularity === 'daily') {
      bleService.requestDailyChart(selectedDate);
    } else if (granularity === 'monthly') {
      bleService.requestMonthlyChart(selectedYear, selectedMonth);
    } else {
      bleService.requestAnnualChart(selectedYear);
    }
  };

  useEffect(() => {
    setSelectedBarIndex(null);
  }, [granularity, targetKey]);

  useEffect(() => {
    if (!visible || status !== 'live') return;
    if (activeSeries.key !== targetKey && !activeSeries.loading) {
      triggerFetch();
    }
  }, [visible, status, granularity, targetKey]);

  const handleStepPeriod = (delta: -1 | 1) => {
    if (delta === 1 && !canStepForward) return;

    if (granularity === 'daily') {
      const next = new Date(selectedDate);
      next.setDate(next.getDate() + delta);
      if (next.getTime() <= today.getTime()) {
        setSelectedDate(next);
      }
      return;
    }

    if (granularity === 'monthly') {
      let y = selectedYear;
      let m = selectedMonth + delta;
      if (m < 1) {
        m = 12;
        y -= 1;
      } else if (m > 12) {
        m = 1;
        y += 1;
      }
      setSelectedYear(y);
      setSelectedMonth(m);
      return;
    }

    setSelectedYear((y) => y + delta);
  };

  const displayPoints = keyMatches ? activeSeries.points : [];

  const stats = useMemo(() => {
    if (displayPoints.length === 0) {
      return { total: 0, peak: 0, avg: 0, nonZero: 0 };
    }
    let total = 0;
    let peak = 0;
    let nonZero = 0;
    for (const p of displayPoints) {
      total += p.valueKwh;
      if (p.valueKwh > peak) peak = p.valueKwh;
      if (p.valueKwh > 0) nonZero += 1;
    }
    return {
      total: Number(total.toFixed(2)),
      peak: Number(peak.toFixed(2)),
      avg: nonZero > 0 ? Number((total / nonZero).toFixed(2)) : 0,
      nonZero,
    };
  }, [displayPoints]);

  const maxBarValue = Math.max(stats.peak, 0.1);
  const selectedPoint =
    selectedBarIndex !== null ? displayPoints[selectedBarIndex] ?? null : null;

  const periodLabel = useMemo(() => {
    if (granularity === 'daily') {
      return selectedDate.toLocaleDateString(undefined, {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    }
    if (granularity === 'monthly') {
      return `${MONTH_NAMES[selectedMonth - 1]} ${selectedYear}`;
    }
    return `Year ${selectedYear}`;
  }, [granularity, selectedDate, selectedMonth, selectedYear]);

  const livePeakW = useMemo(() => {
    let m = 100;
    for (const s of liveHistory) {
      if (s.solarPower > m) m = s.solarPower;
      if (s.loadPower > m) m = s.loadPower;
    }
    return m;
  }, [liveHistory]);

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.title}>Energy Analytics</Text>
        <TouchableOpacity
          style={[styles.refreshBtn, activeSeries.loading && styles.btnDisabled]}
          disabled={activeSeries.loading}
          onPress={triggerFetch}>
          <Text style={styles.refreshBtnText}>
            {activeSeries.loading ? 'Reading...' : 'Refresh'}
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <ErrorBoundary fallbackTitle="Analytics panel crashed">
          {/* Granularity Selector */}
          <View style={styles.segmented}>
            {(['daily', 'monthly', 'annual'] as ChartGranularity[]).map((g) => {
              const active = granularity === g;
              return (
                <TouchableOpacity
                  key={g}
                  style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                  onPress={() => setGranularity(g)}>
                  <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                    {g.toUpperCase()}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Period Stepper */}
          <View style={styles.stepper}>
            <TouchableOpacity style={styles.stepBtn} onPress={() => handleStepPeriod(-1)}>
              <Text style={styles.stepArrow}>‹</Text>
            </TouchableOpacity>
            <Text style={styles.periodText}>{periodLabel}</Text>
            <TouchableOpacity
              style={[styles.stepBtn, !canStepForward && styles.btnDisabled]}
              disabled={!canStepForward}
              onPress={() => handleStepPeriod(1)}>
              <Text style={styles.stepArrow}>›</Text>
            </TouchableOpacity>
          </View>

          {/* Summary KPI Row */}
          <View style={styles.kpiRow}>
            <KpiCard label="Total Yield" value={`${stats.total} kWh`} accent="#00E676" />
            <KpiCard label="Peak Bucket" value={`${stats.peak} kWh`} accent="#FFC107" />
            <KpiCard label="Active Avg" value={`${stats.avg} kWh`} accent="#00BCD4" />
          </View>

          {/* Historical Bar Chart Card */}
          <View style={styles.chartCard}>
            <View style={styles.chartHeader}>
              <Text style={styles.chartTitle}>
                {granularity === 'daily'
                  ? 'Hourly Solar Yield (kWh)'
                  : granularity === 'monthly'
                    ? 'Daily Solar Yield (kWh)'
                    : 'Monthly Solar Yield (kWh)'}
              </Text>
              {selectedPoint ? (
                <Text style={styles.tooltipText}>
                  {selectedPoint.label}: {selectedPoint.valueKwh} kWh
                </Text>
              ) : null}
            </View>

            {activeSeries.loading ? (
              <View style={styles.stateBox}>
                <ActivityIndicator color="#00BCD4" />
                <Text style={styles.stateText}>Reading registers from inverter...</Text>
              </View>
            ) : activeSeries.error && keyMatches ? (
              <View style={styles.stateBox}>
                <Text style={styles.errText}>{activeSeries.error}</Text>
              </View>
            ) : displayPoints.length === 0 ? (
              <View style={styles.stateBox}>
                <Text style={styles.stateText}>
                  {status === 'live'
                    ? 'No data fetched yet. Tap Refresh to read from the inverter.'
                    : 'Connect to your inverter on the Dashboard tab to fetch stored yield history.'}
                </Text>
              </View>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.barsWrap}>
                  {displayPoints.map((pt, idx) => {
                    const heightPct = Math.max(
                      pt.valueKwh > 0 ? 4 : 1,
                      Math.round((pt.valueKwh / maxBarValue) * 100),
                    );
                    const isSelected = selectedBarIndex === idx;
                    return (
                      <TouchableOpacity
                        key={`${pt.label}-${idx}`}
                        style={styles.barCol}
                        onPress={() => setSelectedBarIndex(idx)}>
                        <View style={styles.barTrack}>
                          <View
                            style={[
                              styles.barFill,
                              {
                                height: `${heightPct}%`,
                                backgroundColor: isSelected
                                  ? '#FFC107'
                                  : pt.valueKwh > 0
                                    ? '#00BCD4'
                                    : '#262626',
                              },
                            ]}
                          />
                        </View>
                        <Text
                          style={[
                            styles.barLabel,
                            isSelected && { color: '#FFC107', fontWeight: '700' },
                          ]}>
                          {granularity === 'daily' ? pt.label.slice(0, 2) : pt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>
            )}

            {keyMatches && activeSeries.fetchedAt ? (
              <Text style={styles.footerNote}>
                Fetched {new Date(activeSeries.fetchedAt).toLocaleTimeString()} · Tap any bar for
                exact value
              </Text>
            ) : null}
          </View>

          {/* Session Live Trend */}
          <Text style={styles.sectionTitle}>LIVE SESSION TREND</Text>
          <View style={styles.chartCard}>
            <View style={styles.legendRow}>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: '#FFC107' }]} />
                <Text style={styles.legendText}>Solar W</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: '#FF9800' }]} />
                <Text style={styles.legendText}>Load W</Text>
              </View>
              <Text style={styles.legendMeta}>
                {liveHistory.length} samples · Peak {Math.round(livePeakW)} W
              </Text>
            </View>

            {liveHistory.length === 0 ? (
              <View style={styles.stateBox}>
                <Text style={styles.stateText}>
                  Waiting for live power readings from BLE polling...
                </Text>
              </View>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.sessionBarsWrap}>
                  {liveHistory.map((s, idx) => {
                    const solarH = Math.max(2, Math.round((Math.max(0, s.solarPower) / livePeakW) * 100));
                    const loadH = Math.max(2, Math.round((Math.max(0, s.loadPower) / livePeakW) * 100));
                    return (
                      <View key={`${s.timestamp}-${idx}`} style={styles.sessionPair}>
                        <View style={styles.sessionTrack}>
                          <View
                            style={[
                              styles.sessionBar,
                              { height: `${solarH}%`, backgroundColor: '#FFC107' },
                            ]}
                          />
                        </View>
                        <View style={styles.sessionTrack}>
                          <View
                            style={[
                              styles.sessionBar,
                              { height: `${loadH}%`, backgroundColor: '#FF9800' },
                            ]}
                          />
                        </View>
                      </View>
                    );
                  })}
                </View>
              </ScrollView>
            )}
          </View>
        </ErrorBoundary>
      </ScrollView>
    </SafeAreaView>
  );
}

function KpiCard({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <View style={styles.kpiCard}>
      <Text style={styles.kpiLabel}>{label}</Text>
      <Text style={[styles.kpiValue, { color: accent }]}>{value}</Text>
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
  },
  title: { color: '#FFFFFF', fontSize: 18, fontWeight: '700' },
  refreshBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#00BCD4',
  },
  refreshBtnText: { color: '#000000', fontSize: 12, fontWeight: '700' },
  btnDisabled: { opacity: 0.4 },
  scroll: { padding: 16, paddingBottom: 28 },
  segmented: {
    flexDirection: 'row',
    backgroundColor: '#111111',
    borderRadius: 10,
    padding: 4,
    borderWidth: 1,
    borderColor: '#222222',
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  segmentBtnActive: { backgroundColor: '#00BCD4' },
  segmentText: { color: '#888888', fontSize: 12, fontWeight: '700', letterSpacing: 0.6 },
  segmentTextActive: { color: '#000000' },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    backgroundColor: '#111111',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#222222',
  },
  stepBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#1A1A1A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepArrow: { color: '#00BCD4', fontSize: 22, fontWeight: '700' },
  periodText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  kpiRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  kpiCard: {
    flex: 1,
    backgroundColor: '#111111',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#222222',
  },
  kpiLabel: { color: '#888888', fontSize: 11, marginBottom: 4 },
  kpiValue: { fontSize: 15, fontWeight: '700' },
  sectionTitle: {
    color: '#666666',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginTop: 18,
    marginBottom: 8,
  },
  chartCard: {
    marginTop: 14,
    backgroundColor: '#111111',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#222222',
  },
  chartHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    flexWrap: 'wrap',
    gap: 6,
  },
  chartTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  tooltipText: { color: '#FFC107', fontSize: 12, fontWeight: '700' },
  stateBox: {
    height: 150,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    gap: 10,
  },
  stateText: { color: '#888888', fontSize: 13, textAlign: 'center' },
  errText: { color: '#FF5252', fontSize: 13, textAlign: 'center' },
  barsWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 180,
    gap: 6,
    paddingRight: 8,
  },
  barCol: {
    width: 24,
    alignItems: 'center',
    height: '100%',
    justifyContent: 'flex-end',
  },
  barTrack: {
    width: 16,
    height: 150,
    justifyContent: 'flex-end',
    backgroundColor: '#181818',
    borderRadius: 4,
    overflow: 'hidden',
  },
  barFill: { width: '100%', borderRadius: 4 },
  barLabel: { color: '#777777', fontSize: 9, marginTop: 6 },
  footerNote: { color: '#666666', fontSize: 11, marginTop: 10 },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
    flexWrap: 'wrap',
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { color: '#CCCCCC', fontSize: 12 },
  legendMeta: { color: '#777777', fontSize: 11, marginLeft: 'auto' },
  sessionBarsWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 130,
    gap: 6,
    paddingRight: 8,
  },
  sessionPair: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: '100%' },
  sessionTrack: {
    width: 6,
    height: '100%',
    justifyContent: 'flex-end',
    backgroundColor: '#181818',
    borderRadius: 2,
    overflow: 'hidden',
  },
  sessionBar: { width: '100%', borderRadius: 2 },
});
