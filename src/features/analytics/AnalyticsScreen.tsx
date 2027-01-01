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
import { cardShadow, COLORS } from '../../theme/colors';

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
  const { status, charts, liveHistory, dailyLedger, chartCache, getCachedChart } =
    useTelemetryStore();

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
  const liveKeyMatches = activeSeries.key === targetKey && activeSeries.points.length > 0;
  const cachedSeries = useMemo(
    () => chartCache[granularity]?.[targetKey] ?? getCachedChart(granularity, targetKey),
    [chartCache, granularity, targetKey, getCachedChart],
  );
  const showingCached = !liveKeyMatches && Boolean(cachedSeries && cachedSeries.points.length > 0);
  const resolvedSeries = liveKeyMatches
    ? activeSeries
    : cachedSeries ?? activeSeries;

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

  const displayPoints = resolvedSeries.points;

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

  const ledgerRows = useMemo(
    () =>
      Object.values(dailyLedger)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 31),
    [dailyLedger],
  );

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
        <View>
          <Text style={styles.title}>Yield History</Text>
          <Text style={styles.subtitle}>Saved locally for offline review</Text>
        </View>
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
        <ErrorBoundary fallbackTitle="History panel error">
          {/* Granularity Selector */}
          <View style={[styles.segmented, cardShadow]}>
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
          <View style={[styles.stepper, cardShadow]}>
            <TouchableOpacity style={styles.stepBtn} onPress={() => handleStepPeriod(-1)}>
              <Text style={styles.stepArrow}>‹</Text>
            </TouchableOpacity>
            <View style={styles.periodCenter}>
              <Text style={styles.periodText}>{periodLabel}</Text>
              {showingCached ? (
                <Text style={styles.cachedBadge}>Cached · Offline</Text>
              ) : null}
            </View>
            <TouchableOpacity
              style={[styles.stepBtn, !canStepForward && styles.btnDisabled]}
              disabled={!canStepForward}
              onPress={() => handleStepPeriod(1)}>
              <Text style={styles.stepArrow}>›</Text>
            </TouchableOpacity>
          </View>

          {/* Summary KPI Row */}
          <View style={styles.kpiRow}>
            <KpiCard label="Total Yield" value={`${stats.total} kWh`} accent={COLORS.green} />
            <KpiCard label="Peak Bucket" value={`${stats.peak} kWh`} accent={COLORS.solar} />
            <KpiCard label="Active Avg" value={`${stats.avg} kWh`} accent={COLORS.grid} />
          </View>

          {/* Historical Bar Chart Card */}
          <View style={[styles.chartCard, cardShadow]}>
            <View style={styles.chartHeader}>
              <Text style={styles.chartTitle}>
                {granularity === 'daily'
                  ? 'Hourly Solar Yield (kWh)'
                  : granularity === 'monthly'
                    ? 'Daily Solar Yield (kWh)'
                    : 'Monthly Solar Yield (kWh)'}
              </Text>
              {selectedPoint ? (
                <View style={styles.tooltipPill}>
                  <Text style={styles.tooltipText}>
                    {selectedPoint.label}: {selectedPoint.valueKwh} kWh
                  </Text>
                </View>
              ) : null}
            </View>

            {activeSeries.loading && displayPoints.length === 0 ? (
              <View style={styles.stateBox}>
                <ActivityIndicator color={COLORS.grid} />
                <Text style={styles.stateText}>Reading stored history from inverter...</Text>
              </View>
            ) : activeSeries.error && activeSeries.key === targetKey && displayPoints.length === 0 ? (
              <View style={styles.stateBox}>
                <Text style={styles.errText}>{activeSeries.error}</Text>
              </View>
            ) : displayPoints.length === 0 ? (
              <View style={styles.stateBox}>
                <Text style={styles.stateText}>
                  {status === 'live'
                    ? 'No data fetched yet. Tap Refresh to read from the inverter.'
                    : 'No offline cache for this date yet. Connect on Overview to download and cache it.'}
                </Text>
              </View>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.barsWrap}>
                  {displayPoints.map((pt, idx) => {
                    const heightPct = Math.max(
                      pt.valueKwh > 0 ? 5 : 2,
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
                                  ? COLORS.solar
                                  : pt.valueKwh > 0
                                    ? COLORS.grid
                                    : COLORS.border,
                              },
                            ]}
                          />
                        </View>
                        <Text
                          style={[
                            styles.barLabel,
                            isSelected && { color: COLORS.solar, fontWeight: '800' },
                          ]}>
                          {granularity === 'daily' ? pt.label.slice(0, 2) : pt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>
            )}

            {resolvedSeries.fetchedAt ? (
              <Text style={styles.footerNote}>
                {showingCached ? 'Cached' : 'Fetched'}{' '}
                {new Date(resolvedSeries.fetchedAt).toLocaleString()} · Tap any bar for exact value
              </Text>
            ) : null}
          </View>

          {/* Daily Units Ledger (Offline-first table) */}
          <Text style={styles.sectionTitle}>DAILY UNITS LOG (OFFLINE)</Text>
          <View style={[styles.ledgerCard, cardShadow]}>
            <View style={styles.ledgerHeader}>
              <Text style={[styles.ledgerHeadText, { flex: 1.4 }]}>DATE</Text>
              <Text style={[styles.ledgerHeadText, { flex: 1, textAlign: 'right' }]}>YIELD</Text>
              <Text style={[styles.ledgerHeadText, { flex: 1, textAlign: 'right' }]}>PEAK PV</Text>
              <Text style={[styles.ledgerHeadText, { flex: 0.9, textAlign: 'right' }]}>SRC</Text>
            </View>
            {ledgerRows.length === 0 ? (
              <View style={styles.emptyLedger}>
                <Text style={styles.stateText}>
                  Daily kWh totals are recorded automatically as you view live or monthly history.
                </Text>
              </View>
            ) : (
              ledgerRows.map((row) => (
                <View key={row.date} style={styles.ledgerRow}>
                  <Text style={[styles.ledgerDate, { flex: 1.4 }]}>{row.date}</Text>
                  <Text style={[styles.ledgerVal, { flex: 1, textAlign: 'right', color: COLORS.green }]}>
                    {row.yieldKwh.toFixed(2)} kWh
                  </Text>
                  <Text style={[styles.ledgerPeak, { flex: 1, textAlign: 'right' }]}>
                    {row.peakSolarW > 0 ? `${row.peakSolarW} W` : '--'}
                  </Text>
                  <View style={{ flex: 0.9, alignItems: 'flex-end' }}>
                    <Text
                      style={[
                        styles.srcBadge,
                        row.source === 'inverter'
                          ? { backgroundColor: COLORS.gridSoft, color: COLORS.grid }
                          : row.source === 'cloud'
                            ? { backgroundColor: COLORS.solarSoft, color: COLORS.solar }
                            : { backgroundColor: COLORS.greenSoft, color: COLORS.green },
                      ]}>
                      {row.source === 'inverter'
                        ? 'INV'
                        : row.source === 'cloud'
                          ? 'CLD'
                          : 'LIVE'}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </View>

          {/* Live Session Trend */}
          <Text style={styles.sectionTitle}>RECENT SESSION TREND</Text>
          <View style={[styles.chartCard, cardShadow, { marginTop: 0 }]}>
            <View style={styles.legendRow}>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: COLORS.solar }]} />
                <Text style={styles.legendText}>Solar W</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: COLORS.load }]} />
                <Text style={styles.legendText}>Load W</Text>
              </View>
              <Text style={styles.legendMeta}>
                {liveHistory.length} samples · Peak {Math.round(livePeakW)} W
              </Text>
            </View>

            {liveHistory.length === 0 ? (
              <View style={styles.stateBox}>
                <Text style={styles.stateText}>
                  Waiting for live power readings from Bluetooth polling...
                </Text>
              </View>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.sessionBarsWrap}>
                  {liveHistory.map((s, idx) => {
                    const solarH = Math.max(
                      3,
                      Math.round((Math.max(0, s.solarPower) / livePeakW) * 100),
                    );
                    const loadH = Math.max(
                      3,
                      Math.round((Math.max(0, s.loadPower) / livePeakW) * 100),
                    );
                    return (
                      <View key={`${s.timestamp}-${idx}`} style={styles.sessionPair}>
                        <View style={styles.sessionTrack}>
                          <View
                            style={[
                              styles.sessionBar,
                              { height: `${solarH}%`, backgroundColor: COLORS.solar },
                            ]}
                          />
                        </View>
                        <View style={styles.sessionTrack}>
                          <View
                            style={[
                              styles.sessionBar,
                              { height: `${loadH}%`, backgroundColor: COLORS.load },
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
    <View style={[styles.kpiCard, cardShadow]}>
      <Text style={styles.kpiLabel}>{label}</Text>
      <Text style={[styles.kpiValue, { color: accent }]}>{value}</Text>
    </View>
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
  refreshBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: COLORS.grid,
  },
  refreshBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '700' },
  btnDisabled: { opacity: 0.4 },
  scroll: { padding: 14, paddingBottom: 28, gap: 12 },
  segmented: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  segmentBtnActive: { backgroundColor: COLORS.grid },
  segmentText: { color: COLORS.inkMuted, fontSize: 12, fontWeight: '700', letterSpacing: 0.6 },
  segmentTextActive: { color: '#FFFFFF' },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  stepBtn: {
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepArrow: { color: COLORS.grid, fontSize: 22, fontWeight: '700' },
  periodCenter: { alignItems: 'center' },
  periodText: { color: COLORS.ink, fontSize: 14.5, fontWeight: '700' },
  cachedBadge: { color: COLORS.solar, fontSize: 10.5, fontWeight: '700', marginTop: 1 },
  kpiRow: { flexDirection: 'row', gap: 8 },
  kpiCard: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  kpiLabel: { color: COLORS.inkMuted, fontSize: 11, fontWeight: '600', marginBottom: 4 },
  kpiValue: { fontSize: 14.5, fontWeight: '800' },
  sectionTitle: {
    color: COLORS.inkMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.1,
    marginTop: 6,
  },
  chartCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chartHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    flexWrap: 'wrap',
    gap: 6,
  },
  chartTitle: { color: COLORS.ink, fontSize: 14, fontWeight: '800' },
  tooltipPill: {
    backgroundColor: COLORS.solarSoft,
    borderColor: COLORS.solarBorder,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  tooltipText: { color: COLORS.solar, fontSize: 11.5, fontWeight: '800' },
  stateBox: {
    height: 140,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    gap: 10,
  },
  stateText: { color: COLORS.inkMuted, fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
  errText: { color: COLORS.danger, fontSize: 13, textAlign: 'center' },
  barsWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 180,
    gap: 7,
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
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: 4,
    overflow: 'hidden',
  },
  barFill: { width: '100%', borderRadius: 4 },
  barLabel: { color: COLORS.inkMuted, fontSize: 9.5, marginTop: 6, fontWeight: '600' },
  footerNote: { color: COLORS.inkMuted, fontSize: 11, marginTop: 10 },
  ledgerCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  ledgerHeader: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: COLORS.surfaceMuted,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  ledgerHeadText: {
    color: COLORS.inkMuted,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  emptyLedger: { padding: 18, alignItems: 'center' },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  ledgerDate: { color: COLORS.ink, fontSize: 12.5, fontWeight: '600', fontFamily: 'monospace' },
  ledgerVal: { fontSize: 12.5, fontWeight: '800' },
  ledgerPeak: { color: COLORS.inkSecondary, fontSize: 12, fontWeight: '600' },
  srcBadge: {
    fontSize: 9.5,
    fontWeight: '800',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
    flexWrap: 'wrap',
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { color: COLORS.inkSecondary, fontSize: 12, fontWeight: '600' },
  legendMeta: { color: COLORS.inkMuted, fontSize: 11, marginLeft: 'auto' },
  sessionBarsWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 126,
    gap: 6,
    paddingRight: 8,
  },
  sessionPair: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: '100%' },
  sessionTrack: {
    width: 6,
    height: '100%',
    justifyContent: 'flex-end',
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: 2,
    overflow: 'hidden',
  },
  sessionBar: { width: '100%', borderRadius: 2 },
});
