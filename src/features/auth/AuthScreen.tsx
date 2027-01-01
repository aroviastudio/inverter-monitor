import React, { useState } from 'react';
import {
  ActivityIndicator,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { BrandMark } from '../../components/BrandMark';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import {
  fetchLatestFromCloud,
  isCloudConfigured,
  pushSnapshotToCloud,
  signInWithEmail,
  signOutCloud,
  signUpWithEmail,
} from '../../services/cloud/CloudSyncService';
import { useAuthStore } from '../../store/useAuthStore';
import { useInverterStore } from '../../store/useInverterStore';
import { useTelemetryStore } from '../../store/useTelemetryStore';
import { cardShadow, COLORS } from '../../theme/colors';

interface AuthScreenProps {
  onContinueOffline?: () => void;
}

export function AuthScreen({ onContinueOffline }: AuthScreenProps) {
  const {
    cloudUrl,
    cloudAnonKey,
    session,
    autoSync,
    preferRemoteView,
    lastSyncAt,
    syncStatus,
    syncError,
    setCloudConfig,
    setAutoSync,
    setPreferRemoteView,
    setOfflineSkipped,
  } = useAuthStore();

  const activeInverter = useInverterStore((s) => s.getActiveInverter());
  const telemetry = useTelemetryStore((s) => s.telemetry);
  const dailyLedger = useTelemetryStore((s) => s.dailyLedger);

  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [serverOpen, setServerOpen] = useState(!isCloudConfigured());
  const [draftUrl, setDraftUrl] = useState(cloudUrl);
  const [draftKey, setDraftKey] = useState(cloudAnonKey);

  const configured = isCloudConfigured();

  const handleSaveConfig = () => {
    setCloudConfig(draftUrl, draftKey);
    setFeedback({ kind: 'ok', text: 'Cloud server settings saved.' });
    if (draftUrl.trim() && draftKey.trim()) {
      setServerOpen(false);
    }
  };

  const handleSubmitAuth = async () => {
    setFeedback(null);
    if (!email.trim() || !password) {
      setFeedback({ kind: 'err', text: 'Enter both email and password.' });
      return;
    }
    if (authMode === 'signup' && password.length < 6) {
      setFeedback({ kind: 'err', text: 'Password must be at least 6 characters.' });
      return;
    }

    setBusy(true);
    if (authMode === 'signup') {
      const res = await signUpWithEmail(email, password, fullName);
      setBusy(false);
      if (!res.ok) {
        setFeedback({ kind: 'err', text: res.error ?? 'Could not create account.' });
      } else if (res.needsEmailConfirm) {
        setFeedback({
          kind: 'ok',
          text: 'Account created! Check your email to confirm, then sign in.',
        });
        setAuthMode('login');
      } else {
        setFeedback({ kind: 'ok', text: 'Account created and signed in.' });
      }
    } else {
      const res = await signInWithEmail(email, password);
      setBusy(false);
      if (!res.ok) {
        setFeedback({ kind: 'err', text: res.error ?? 'Sign in failed.' });
      } else {
        setFeedback({ kind: 'ok', text: 'Signed in successfully.' });
      }
    }
  };

  const handleUploadNow = async () => {
    setFeedback(null);
    const invId = activeInverter?.id ?? 'default-inverter';
    const invName = activeInverter?.name ?? 'My Inverter';
    const sortedLogs = Object.values(dailyLedger).sort((a, b) =>
      b.date.localeCompare(a.date),
    );
    const res = await pushSnapshotToCloud(invId, invName, telemetry, sortedLogs);
    if (res.ok) {
      setFeedback({ kind: 'ok', text: 'Latest telemetry & daily log synced to cloud.' });
    } else {
      setFeedback({ kind: 'err', text: res.error ?? 'Sync upload failed.' });
    }
  };

  const handleFetchRemote = async () => {
    setFeedback(null);
    const res = await fetchLatestFromCloud();
    if (res.ok) {
      setFeedback({
        kind: 'ok',
        text: `Loaded remote readings for ${res.inverterName ?? 'your inverter'}.`,
      });
    } else {
      setFeedback({ kind: 'err', text: res.error ?? 'Could not load remote data.' });
    }
  };

  const handleOffline = () => {
    setOfflineSkipped(true);
    onContinueOffline?.();
  };

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <BrandMark size={38} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Account & Cloud</Text>
          <Text style={styles.subtitle}>
            Optional sync for remote inverter access
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <ErrorBoundary fallbackTitle="Account panel error">
          {feedback ? (
            <View
              style={[
                styles.feedbackCard,
                feedback.kind === 'ok' ? styles.feedbackOk : styles.feedbackErr,
              ]}>
              <Text
                style={[
                  styles.feedbackText,
                  { color: feedback.kind === 'ok' ? COLORS.green : COLORS.danger },
                ]}>
                {feedback.text}
              </Text>
            </View>
          ) : null}

          {!session ? (
            /* Signed-out View: Login / Signup */
            <View style={[styles.card, cardShadow]}>
              <View style={styles.segment}>
                <TouchableOpacity
                  style={[styles.segmentBtn, authMode === 'login' && styles.segmentBtnActive]}
                  onPress={() => {
                    setAuthMode('login');
                    setFeedback(null);
                  }}>
                  <Text
                    style={[
                      styles.segmentText,
                      authMode === 'login' && styles.segmentTextActive,
                    ]}>
                    Sign In
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.segmentBtn, authMode === 'signup' && styles.segmentBtnActive]}
                  onPress={() => {
                    setAuthMode('signup');
                    setFeedback(null);
                  }}>
                  <Text
                    style={[
                      styles.segmentText,
                      authMode === 'signup' && styles.segmentTextActive,
                    ]}>
                    Create Account
                  </Text>
                </TouchableOpacity>
              </View>

              {authMode === 'signup' ? (
                <>
                  <Text style={[styles.label, { marginTop: 14 }]}>Full Name</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. Aarav Patel"
                    placeholderTextColor={COLORS.inkMuted}
                    value={fullName}
                    onChangeText={setFullName}
                  />
                </>
              ) : null}

              <Text style={[styles.label, { marginTop: 12 }]}>Email</Text>
              <TextInput
                style={styles.input}
                placeholder="you@example.com"
                placeholderTextColor={COLORS.inkMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                value={email}
                onChangeText={setEmail}
              />

              <Text style={[styles.label, { marginTop: 12 }]}>Password</Text>
              <TextInput
                style={styles.input}
                placeholder={authMode === 'signup' ? 'At least 6 characters' : 'Your password'}
                placeholderTextColor={COLORS.inkMuted}
                secureTextEntry
                autoCapitalize="none"
                value={password}
                onChangeText={setPassword}
              />

              <TouchableOpacity
                style={[styles.primaryBtn, (busy || !configured) && styles.btnDisabled]}
                disabled={busy}
                onPress={() => void handleSubmitAuth()}>
                {busy ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>
                    {authMode === 'login' ? 'Sign In to Cloud' : 'Create Account'}
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity style={styles.offlineBtn} onPress={handleOffline}>
                <Text style={styles.offlineBtnText}>
                  Continue Offline (Local Bluetooth)
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            /* Signed-in Profile & Cloud Sync Controls */
            <>
              <View style={[styles.card, cardShadow]}>
                <View style={styles.profileRow}>
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>
                      {(session.fullName || session.email || 'U').charAt(0).toUpperCase()}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.profileName}>
                      {session.fullName || 'Solar Owner'}
                    </Text>
                    <Text style={styles.profileEmail}>{session.email}</Text>
                  </View>
                  <TouchableOpacity
                    style={styles.signOutBtn}
                    onPress={() => void signOutCloud()}>
                    <Text style={styles.signOutText}>Sign Out</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={[styles.card, cardShadow]}>
                <Text style={styles.cardHeading}>CLOUD SYNC</Text>
                <Text style={styles.syncMeta}>
                  Status:{' '}
                  <Text style={{ fontWeight: '700', color: COLORS.ink }}>
                    {syncStatus.toUpperCase()}
                  </Text>
                  {lastSyncAt
                    ? ` · Last synced ${new Date(lastSyncAt).toLocaleString()}`
                    : ' · Not synced yet'}
                </Text>
                {syncError ? (
                  <Text style={styles.syncErrorText}>{syncError}</Text>
                ) : null}

                <View style={styles.switchRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.switchTitle}>Auto-sync while connected</Text>
                    <Text style={styles.switchSub}>
                      Uploads live snapshot & daily units every 60 seconds
                    </Text>
                  </View>
                  <Switch
                    value={autoSync}
                    onValueChange={setAutoSync}
                    trackColor={{ false: COLORS.borderStrong, true: COLORS.gridBorder }}
                    thumbColor={autoSync ? COLORS.grid : '#FFFFFF'}
                  />
                </View>

                <View style={styles.switchRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.switchTitle}>Prefer remote view</Text>
                    <Text style={styles.switchSub}>
                      Fetch latest cloud snapshot when Bluetooth is out of range
                    </Text>
                  </View>
                  <Switch
                    value={preferRemoteView}
                    onValueChange={setPreferRemoteView}
                    trackColor={{ false: COLORS.borderStrong, true: COLORS.gridBorder }}
                    thumbColor={preferRemoteView ? COLORS.grid : '#FFFFFF'}
                  />
                </View>

                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={[styles.primaryBtn, { flex: 1, marginTop: 0 }]}
                    disabled={syncStatus === 'syncing'}
                    onPress={() => void handleUploadNow()}>
                    <Text style={styles.primaryBtnText}>Sync Now</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.secondaryBtn, { flex: 1 }]}
                    disabled={syncStatus === 'syncing'}
                    onPress={() => void handleFetchRemote()}>
                    <Text style={styles.secondaryBtnText}>Load Remote</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </>
          )}

          {/* Collapsible Cloud Server Config (Supabase) */}
          <View style={[styles.card, cardShadow]}>
            <TouchableOpacity
              style={styles.collapseHeader}
              onPress={() => setServerOpen((v) => !v)}>
              <View>
                <Text style={styles.cardHeadingNoMargin}>CLOUD SERVER SETTINGS</Text>
                <Text style={styles.serverStatus}>
                  {configured ? 'Supabase configured' : 'Not configured · Offline-only until set'}
                </Text>
              </View>
              <Text style={styles.chevron}>{serverOpen ? '▴' : '▾'}</Text>
            </TouchableOpacity>

            {serverOpen ? (
              <View style={{ marginTop: 14 }}>
                <Text style={styles.helperText}>
                  To enable cloud accounts and remote internet viewing, create a free Supabase
                  project, run supabase_schema.sql in the SQL Editor, and paste your Project URL
                  and Anon Key below.
                </Text>

                <Text style={styles.label}>Supabase Project URL</Text>
                <TextInput
                  style={styles.input}
                  placeholder="https://xxxx.supabase.co"
                  placeholderTextColor={COLORS.inkMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={draftUrl}
                  onChangeText={setDraftUrl}
                />

                <Text style={[styles.label, { marginTop: 12 }]}>Supabase Anon Key</Text>
                <TextInput
                  style={[styles.input, { fontFamily: 'monospace', fontSize: 12 }]}
                  placeholder="eyJhbGciOiJIUzI1NiIs..."
                  placeholderTextColor={COLORS.inkMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={draftKey}
                  onChangeText={setDraftKey}
                />

                <TouchableOpacity style={styles.saveBtn} onPress={handleSaveConfig}>
                  <Text style={styles.saveBtnText}>Save Cloud Settings</Text>
                </TouchableOpacity>
              </View>
            ) : null}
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
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  title: { color: COLORS.ink, fontSize: 19, fontWeight: '800' },
  subtitle: { color: COLORS.inkMuted, fontSize: 12, marginTop: 1 },
  scroll: { padding: 16, paddingBottom: 32, gap: 14 },
  feedbackCard: {
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
  },
  feedbackOk: { backgroundColor: COLORS.greenSoft, borderColor: COLORS.greenBorder },
  feedbackErr: { backgroundColor: COLORS.dangerSoft, borderColor: COLORS.dangerBorder },
  feedbackText: { fontSize: 13, fontWeight: '600' },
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
    marginBottom: 8,
  },
  cardHeadingNoMargin: {
    color: COLORS.inkMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: 10,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  segmentBtnActive: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  segmentText: { color: COLORS.inkMuted, fontSize: 13, fontWeight: '700' },
  segmentTextActive: { color: COLORS.grid },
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
  primaryBtn: {
    backgroundColor: COLORS.grid,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 16,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  offlineBtn: {
    marginTop: 10,
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  offlineBtnText: { color: COLORS.inkSecondary, fontSize: 13, fontWeight: '700' },
  btnDisabled: { opacity: 0.55 },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.gridSoft,
    borderWidth: 1,
    borderColor: COLORS.gridBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: COLORS.grid, fontSize: 18, fontWeight: '800' },
  profileName: { color: COLORS.ink, fontSize: 15.5, fontWeight: '700' },
  profileEmail: { color: COLORS.inkMuted, fontSize: 12.5, marginTop: 1 },
  signOutBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
  },
  signOutText: { color: COLORS.danger, fontSize: 12, fontWeight: '700' },
  syncMeta: { color: COLORS.inkSecondary, fontSize: 12.5, marginBottom: 10 },
  syncErrorText: { color: COLORS.danger, fontSize: 12, marginBottom: 10 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  switchTitle: { color: COLORS.ink, fontSize: 13.5, fontWeight: '600' },
  switchSub: { color: COLORS.inkMuted, fontSize: 11.5, marginTop: 2 },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  secondaryBtn: {
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: COLORS.gridSoft,
    borderWidth: 1,
    borderColor: COLORS.gridBorder,
  },
  secondaryBtnText: { color: COLORS.grid, fontSize: 14, fontWeight: '700' },
  collapseHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  serverStatus: { color: COLORS.inkMuted, fontSize: 12, marginTop: 2 },
  chevron: { color: COLORS.grid, fontSize: 16, fontWeight: '700' },
  helperText: {
    color: COLORS.inkSecondary,
    fontSize: 12.5,
    lineHeight: 18,
    marginBottom: 12,
  },
  saveBtn: {
    backgroundColor: COLORS.inverterBody,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 14,
  },
  saveBtnText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '700' },
});
