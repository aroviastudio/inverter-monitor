import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { ConnectionStatus, DataSourceMode, TelemetryData } from '../store/useTelemetryStore';
import { cardShadow, COLORS } from '../theme/colors';

interface EnergyFlowDiagramProps {
  telemetry: TelemetryData;
  status: ConnectionStatus;
  dataSource: DataSourceMode;
}

function formatPower(w: number | null): string {
  if (w === null) return '--';
  const abs = Math.abs(w);
  if (abs >= 1000) return `${(abs / 1000).toFixed(2)} kW`;
  return `${Math.round(abs)} W`;
}

function speedForWatts(w: number): number {
  const abs = Math.abs(w);
  if (abs >= 3000) return 1400;
  if (abs >= 1500) return 1800;
  if (abs >= 500) return 2250;
  return 2750;
}

function AnimatedBeadTrack({
  active,
  direction,
  color,
  trackColor,
  durationMs,
  orientation,
  length,
}: {
  active: boolean;
  direction: 'forward' | 'reverse';
  color: string;
  trackColor: string;
  durationMs: number;
  orientation: 'vertical' | 'horizontal';
  length: number;
}) {
  const p0 = useRef(new Animated.Value(0)).current;
  const p1 = useRef(new Animated.Value(0.33)).current;
  const p2 = useRef(new Animated.Value(0.66)).current;
  const beads = [p0, p1, p2];

  useEffect(() => {
    if (!active) {
      beads.forEach((v) => v.stopAnimation());
      return;
    }

    const safeLoops = beads.map((val, idx) => {
      val.setValue(0);
      return Animated.loop(
        Animated.sequence([
          Animated.delay(Math.round((durationMs / 3) * idx)),
          Animated.timing(val, {
            toValue: 1,
            duration: durationMs,
            easing: Easing.linear,
            useNativeDriver: true,
          }),
          Animated.timing(val, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
        ]),
      );
    });

    safeLoops.forEach((l) => l.start());

    return () => {
      safeLoops.forEach((l) => l.stop());
    };
  }, [active, durationMs, direction]);

  const isVertical = orientation === 'vertical';
  const beadSize = 8;
  const maxTravel = Math.max(8, length - beadSize);

  return (
    <View
      style={[
        styles.trackBase,
        isVertical
          ? { width: 12, height: length, alignItems: 'center' }
          : { height: 12, width: length, justifyContent: 'center' },
      ]}>
      <View
        style={[
          isVertical
            ? { width: 3, height: length, borderRadius: 2 }
            : { height: 3, width: length, borderRadius: 2 },
          { backgroundColor: active ? trackColor : COLORS.border },
        ]}
      />
      {active
        ? beads.map((val, idx) => {
            const outputRange =
              direction === 'forward' ? [0, maxTravel] : [maxTravel, 0];
            const translate = val.interpolate({
              inputRange: [0, 1],
              outputRange,
            });
            const opacity = val.interpolate({
              inputRange: [0, 0.12, 0.88, 1],
              outputRange: [0, 1, 1, 0],
            });
            return (
              <Animated.View
                key={idx}
                style={[
                  styles.bead,
                  {
                    backgroundColor: color,
                    opacity,
                    transform: [
                      isVertical ? { translateY: translate } : { translateX: translate },
                    ],
                  },
                  isVertical ? { top: 0, left: 2 } : { left: 0, top: 2 },
                ]}
              />
            );
          })
        : null}
    </View>
  );
}

export function EnergyFlowDiagram({
  telemetry,
  status,
  dataSource,
}: EnergyFlowDiagramProps) {
  const pulse = useRef(new Animated.Value(0)).current;

  const solarW =
    telemetry.solarPower ??
    (telemetry.pv1Power !== null
      ? (telemetry.pv1Power ?? 0) +
        (telemetry.pv2Power ?? 0) +
        (telemetry.pv3Power ?? 0)
      : null);

  const loadW = telemetry.loadPower;
  const gridW = telemetry.gridPower;
  const batteryW = telemetry.batteryPower;
  const hasBattery =
    telemetry.batterySoc !== null ||
    telemetry.batteryVoltage !== null ||
    telemetry.batteryPower !== null;

  const solarActive = (solarW ?? 0) > 15;
  const loadActive = (loadW ?? 0) > 15;
  const gridExporting = (gridW ?? 0) > 15;
  const gridImporting = (gridW ?? 0) < -15;
  const batteryCharging = (batteryW ?? 0) > 15;
  const batteryDischarging = (batteryW ?? 0) < -15;

  const ledActive = status === 'live' || solarActive;

  useEffect(() => {
    if (!ledActive && !solarActive) {
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 1400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [ledActive, solarActive, pulse]);

  const haloScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.16],
  });
  const haloOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.35, 0.08],
  });

  const badgeInfo = useMemo(() => {
    if (status === 'live') {
      return { label: 'LIVE', bg: COLORS.greenSoft, color: COLORS.green, border: COLORS.greenBorder };
    }
    if (status === 'connecting' || status === 'reconnecting' || status === 'scanning') {
      return { label: status.toUpperCase(), bg: COLORS.solarSoft, color: COLORS.solar, border: COLORS.solarBorder };
    }
    if (dataSource === 'remote') {
      return { label: 'REMOTE', bg: COLORS.gridSoft, color: COLORS.grid, border: COLORS.gridBorder };
    }
    if (dataSource === 'cached') {
      return { label: 'CACHED', bg: COLORS.solarSoft, color: COLORS.solar, border: COLORS.solarBorder };
    }
    return { label: 'IDLE', bg: COLORS.surfaceMuted, color: COLORS.inkMuted, border: COLORS.border };
  }, [status, dataSource]);

  const gridRoleLabel = gridExporting
    ? 'EXPORT →'
    : gridImporting
      ? '← IMPORT'
      : 'GRID';

  const ledColor =
    status === 'live'
      ? '#10B981'
      : status === 'reconnecting' || status === 'connecting'
        ? '#F59E0B'
        : '#64748B';

  const batteryPct =
    telemetry.batterySoc !== null
      ? Math.max(0, Math.min(100, telemetry.batterySoc))
      : null;

  return (
    <View style={[styles.card, cardShadow]}>
      <View style={styles.headerRow}>
        <Text style={styles.headerLabel}>ENERGY FLOW</Text>
        <View
          style={[
            styles.sourcePill,
            { backgroundColor: badgeInfo.bg, borderColor: badgeInfo.border },
          ]}>
          <View style={[styles.sourceDot, { backgroundColor: badgeInfo.color }]} />
          <Text style={[styles.sourceText, { color: badgeInfo.color }]}>{badgeInfo.label}</Text>
        </View>
      </View>

      {/* Top Node: Solar Array */}
      <View style={styles.centerColumn}>
        <View style={styles.solarWrap}>
          {solarActive ? (
            <Animated.View
              style={[
                styles.solarHalo,
                { transform: [{ scale: haloScale }], opacity: haloOpacity },
              ]}
            />
          ) : null}
          <View style={[styles.solarNode, solarActive && styles.solarNodeActive]}>
            <View style={styles.panelIcon}>
              {[0, 1].map((row) => (
                <View key={row} style={styles.panelRow}>
                  {[0, 1, 2].map((col) => (
                    <View
                      key={col}
                      style={[
                        styles.panelCell,
                        solarActive && styles.panelCellActive,
                      ]}
                    />
                  ))}
                </View>
              ))}
            </View>
            <View style={styles.nodeMeta}>
              <Text style={styles.nodeTitle}>SOLAR PV</Text>
              <Text style={[styles.nodePower, { color: COLORS.solar }]}>
                {formatPower(solarW)}
              </Text>
              {telemetry.pv1Voltage !== null ? (
                <Text style={styles.nodeSub}>
                  {telemetry.pv1Voltage} V
                  {telemetry.pv2Voltage && telemetry.pv2Voltage > 0
                    ? ` · PV2 ${telemetry.pv2Voltage} V`
                    : ''}
                </Text>
              ) : (
                <Text style={styles.nodeSub}>DC Input</Text>
              )}
            </View>
          </View>
        </View>

        {/* Vertical DC Conduit */}
        <AnimatedBeadTrack
          active={solarActive}
          direction="forward"
          color={COLORS.solar}
          trackColor={COLORS.solarBorder}
          durationMs={speedForWatts(solarW ?? 0)}
          orientation="vertical"
          length={42}
        />

        {/* Middle Row: Home Load <-> Inverter <-> Utility Grid */}
        <View style={styles.middleRow}>
          {/* Home Load */}
          <View style={[styles.sideNode, loadActive && styles.loadNodeActive]}>
            <View style={[styles.iconBadge, { backgroundColor: COLORS.loadSoft }]}>
              <View style={styles.houseRoof} />
              <View style={styles.houseBody}>
                <View style={styles.houseDoor} />
              </View>
            </View>
            <Text style={styles.sideTitle}>HOME LOAD</Text>
            <Text style={[styles.sidePower, { color: COLORS.load }]}>
              {formatPower(loadW)}
            </Text>
            <Text style={styles.sideSub}>
              {telemetry.loadVoltage !== null ? `${telemetry.loadVoltage} V` : 'AC Out'}
            </Text>
          </View>

          {/* Conduit: Inverter -> Load */}
          <AnimatedBeadTrack
            active={loadActive}
            direction="reverse"
            color={COLORS.load}
            trackColor={COLORS.loadBorder}
            durationMs={speedForWatts(loadW ?? 0)}
            orientation="horizontal"
            length={36}
          />

          {/* Matte Slate Inverter Core */}
          <View style={styles.inverterCore}>
            <View style={styles.inverterTopRow}>
              <View style={[styles.led, { backgroundColor: ledColor }]} />
              <Text style={styles.inverterBrand}>DC / AC</Text>
            </View>
            <View style={styles.waveGlyphRow}>
              <View style={[styles.waveBar, { height: 6, backgroundColor: '#F59E0B' }]} />
              <View style={[styles.waveBar, { height: 14, backgroundColor: '#38BDF8' }]} />
              <View style={[styles.waveBar, { height: 18, backgroundColor: '#10B981' }]} />
              <View style={[styles.waveBar, { height: 11, backgroundColor: '#38BDF8' }]} />
              <View style={[styles.waveBar, { height: 6, backgroundColor: '#F59E0B' }]} />
            </View>
            <Text style={styles.inverterMode} numberOfLines={1}>
              {telemetry.operatingMode || 'Standby'}
            </Text>
            {telemetry.inverterTemp !== null ? (
              <Text style={styles.inverterTemp}>{telemetry.inverterTemp}°C</Text>
            ) : null}
          </View>

          {/* Conduit: Inverter <-> Grid */}
          <AnimatedBeadTrack
            active={gridExporting || gridImporting}
            direction={gridExporting ? 'forward' : 'reverse'}
            color={COLORS.grid}
            trackColor={COLORS.gridBorder}
            durationMs={speedForWatts(gridW ?? 0)}
            orientation="horizontal"
            length={36}
          />

          {/* Utility Grid */}
          <View
            style={[
              styles.sideNode,
              (gridExporting || gridImporting) && styles.gridNodeActive,
            ]}>
            <View style={[styles.iconBadge, { backgroundColor: COLORS.gridSoft }]}>
              <View style={styles.pylonTop} />
              <View style={styles.pylonCross} />
              <View style={styles.pylonStem} />
              <View style={styles.pylonBase} />
            </View>
            <Text
              style={[
                styles.sideTitle,
                (gridExporting || gridImporting) && { color: COLORS.grid },
              ]}>
              {gridRoleLabel}
            </Text>
            <Text style={[styles.sidePower, { color: COLORS.grid }]}>
              {formatPower(gridW)}
            </Text>
            <Text style={styles.sideSub}>
              {telemetry.gridVoltage !== null
                ? `${telemetry.gridVoltage} V`
                : 'Utility'}
            </Text>
          </View>
        </View>

        {/* Optional Battery Leg */}
        {hasBattery ? (
          <>
            <AnimatedBeadTrack
              active={batteryCharging || batteryDischarging}
              direction={batteryCharging ? 'forward' : 'reverse'}
              color={batteryCharging ? COLORS.green : COLORS.load}
              trackColor={batteryCharging ? COLORS.greenBorder : COLORS.loadBorder}
              durationMs={speedForWatts(batteryW ?? 0)}
              orientation="vertical"
              length={32}
            />
            <View style={styles.batteryNode}>
              <View style={styles.batteryIcon}>
                <View style={styles.batteryCap} />
                <View style={styles.batteryShell}>
                  {batteryPct !== null ? (
                    <View
                      style={[
                        styles.batteryFill,
                        {
                          width: `${Math.max(8, batteryPct)}%`,
                          backgroundColor:
                            batteryPct < 20 ? COLORS.danger : COLORS.green,
                        },
                      ]}
                    />
                  ) : null}
                </View>
              </View>
              <View style={styles.nodeMeta}>
                <Text style={styles.nodeTitle}>
                  BATTERY{' '}
                  {batteryCharging
                    ? '· CHARGING'
                    : batteryDischarging
                      ? '· DISCHARGING'
                      : ''}
                </Text>
                <Text style={[styles.nodePower, { color: COLORS.green }]}>
                  {batteryPct !== null ? `${batteryPct}%` : '--'}{' '}
                  <Text style={styles.nodeSubInline}>{formatPower(batteryW)}</Text>
                </Text>
              </View>
            </View>
          </>
        ) : null}
      </View>

      {/* Subtle Direction Legend */}
      <View style={styles.legendRow}>
        <LegendItem color={COLORS.solar} label="Solar DC" />
        <LegendItem color={COLORS.load} label="Load AC" />
        <LegendItem color={COLORS.grid} label="Grid Bi-dir" />
        {hasBattery ? <LegendItem color={COLORS.green} label="Battery" /> : null}
      </View>
    </View>
  );
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  headerLabel: {
    color: COLORS.inkMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  sourcePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  sourceDot: { width: 6, height: 6, borderRadius: 3 },
  sourceText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.6 },
  centerColumn: { alignItems: 'center' },
  solarWrap: { position: 'relative', alignItems: 'center', justifyContent: 'center' },
  solarHalo: {
    position: 'absolute',
    top: -6,
    bottom: -6,
    left: -8,
    right: -8,
    borderRadius: 20,
    backgroundColor: COLORS.solarBorder,
  },
  solarNode: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    minWidth: 186,
  },
  solarNodeActive: {
    backgroundColor: COLORS.solarSoft,
    borderColor: COLORS.solarBorder,
  },
  panelIcon: {
    width: 42,
    height: 30,
    backgroundColor: COLORS.inverterBody,
    borderRadius: 5,
    padding: 2,
    justifyContent: 'space-between',
    gap: 2,
  },
  panelRow: { flex: 1, flexDirection: 'row', gap: 2 },
  panelCell: { flex: 1, backgroundColor: '#475569', borderRadius: 1.5 },
  panelCellActive: { backgroundColor: '#F59E0B' },
  nodeMeta: { justifyContent: 'center' },
  nodeTitle: {
    color: COLORS.inkMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  nodePower: { fontSize: 17, fontWeight: '800', marginTop: 1 },
  nodeSub: { color: COLORS.inkSecondary, fontSize: 11, marginTop: 1 },
  nodeSubInline: { color: COLORS.inkSecondary, fontSize: 13, fontWeight: '600' },
  trackBase: { position: 'relative' },
  bead: {
    position: 'absolute',
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  middleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  sideNode: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 14,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    minHeight: 108,
    justifyContent: 'center',
  },
  loadNodeActive: {
    backgroundColor: COLORS.loadSoft,
    borderColor: COLORS.loadBorder,
  },
  gridNodeActive: {
    backgroundColor: COLORS.gridSoft,
    borderColor: COLORS.gridBorder,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  houseRoof: {
    width: 0,
    height: 0,
    borderLeftWidth: 10,
    borderRightWidth: 10,
    borderBottomWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: COLORS.load,
  },
  houseBody: {
    width: 14,
    height: 10,
    backgroundColor: COLORS.load,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  houseDoor: { width: 4, height: 6, backgroundColor: '#FFFFFF', borderTopLeftRadius: 1, borderTopRightRadius: 1 },
  pylonTop: {
    width: 6,
    height: 4,
    backgroundColor: COLORS.grid,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
  },
  pylonCross: { width: 18, height: 2.5, backgroundColor: COLORS.grid, borderRadius: 1 },
  pylonStem: { width: 3.5, height: 9, backgroundColor: COLORS.grid },
  pylonBase: { width: 14, height: 2.5, backgroundColor: COLORS.grid, borderRadius: 1 },
  sideTitle: {
    color: COLORS.inkMuted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  sidePower: { fontSize: 14, fontWeight: '800', marginTop: 2 },
  sideSub: { color: COLORS.inkSecondary, fontSize: 10, marginTop: 1 },
  inverterCore: {
    width: 90,
    height: 108,
    borderRadius: 18,
    backgroundColor: COLORS.inverterBody,
    paddingHorizontal: 8,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#334155',
  },
  inverterTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    width: '100%',
    justifyContent: 'center',
  },
  led: { width: 7, height: 7, borderRadius: 3.5 },
  inverterBrand: {
    color: '#CBD5E1',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  waveGlyphRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 22,
  },
  waveBar: { width: 4, borderRadius: 2 },
  inverterMode: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  inverterTemp: { color: '#94A3B8', fontSize: 10, fontWeight: '600' },
  batteryNode: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: COLORS.greenSoft,
    borderWidth: 1,
    borderColor: COLORS.greenBorder,
    minWidth: 186,
  },
  batteryIcon: { flexDirection: 'row-reverse', alignItems: 'center' },
  batteryCap: {
    width: 3,
    height: 10,
    backgroundColor: COLORS.green,
    borderTopRightRadius: 2,
    borderBottomRightRadius: 2,
  },
  batteryShell: {
    width: 30,
    height: 18,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: COLORS.green,
    padding: 2,
    justifyContent: 'center',
  },
  batteryFill: { height: '100%', borderRadius: 1.5 },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 14,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 7, height: 7, borderRadius: 3.5 },
  legendText: { color: COLORS.inkMuted, fontSize: 11, fontWeight: '600' },
});
