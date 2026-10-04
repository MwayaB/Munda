import { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import * as Network from 'expo-network';
import { createAudioPlayer } from 'expo-audio';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { AssignedTask, LocalSubmission, Review } from '@munda/contracts';
import { demoTask } from './src/demo';
import {
  acknowledgeSubmissions,
  estimateSyncSeconds,
  initialiseStorage,
  listOpenAssignments,
  listPendingSubmissions,
  listReviews,
  pendingSubmissionCount,
  recordSyncRun,
  recordUploadedMedia,
  saveSubmission,
  storeAssignment,
  storeReviews,
} from './src/storage';
import { EvidenceCapture, type CapturedEvidence } from './src/EvidenceCapture';

const OPERATOR_LABEL = 'Muhammad';
const API_BASE = process.env.EXPO_PUBLIC_MUNDA_API_URL ?? 'http://localhost:4100/api';
const SERVER_ORIGIN = API_BASE.replace(/\/api\/?$/, '');
const mediaUri = (uri: string) => (uri.startsWith('/') ? `${SERVER_ORIGIN}${uri}` : uri);

export default function App() {
  const [loading, setLoading] = useState(true);
  const [tasks, setTasks] = useState<AssignedTask[]>([]);
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(false);
  const [performer, setPerformer] = useState(demoTask.intendedPerformerLabel ?? '');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reportPlaceId, setReportPlaceId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [evidence, setEvidence] = useState<CapturedEvidence[]>([]);
  const [updates, setUpdates] = useState<Review[]>([]);
  const [syncEstimate, setSyncEstimate] = useState<{
    low: number;
    high: number;
    samples: number;
  } | null>(null);
  const [connectionType, setConnectionType] = useState('unknown');

  async function refresh() {
    const [open, queued, network, reviewItems] = await Promise.all([
      listOpenAssignments(),
      pendingSubmissionCount(),
      Network.getNetworkStateAsync(),
      listReviews(),
    ]);
    const type = String(network.type ?? 'unknown');
    const queuedItems = await listPendingSubmissions();
    const bytes = queuedItems.reduce((sum, item) => sum + JSON.stringify(item).length, 0);
    setTasks(open);
    setPending(queued);
    setUpdates(reviewItems);
    setConnectionType(type);
    setSyncEstimate(await estimateSyncSeconds(type, bytes));
    setOnline(Boolean(network.isConnected && network.isInternetReachable !== false));
  }

  useEffect(() => {
    void (async () => {
      await initialiseStorage();
      if (process.env.EXPO_PUBLIC_SEED_DEMO_TASK === 'true') await storeAssignment(demoTask);
      await refresh();
      setLoading(false);
    })();
  }, []);

  async function complete(task: AssignedTask) {
    const photoCount = evidence.filter((item) => item.kind === 'photo').length;
    const voiceCount = evidence.filter((item) => item.kind === 'voice').length;
    if (!performer.trim()) {
      Alert.alert('Zina sizinalembedwe', 'Lembani amene anagwira ntchito.');
      return;
    }
    if (task.evidence && photoCount < task.evidence.minimumPhotos) {
      Alert.alert(
        'Zithunzi sizikukwana',
        `Jambulani zithunzi ${task.evidence.minimumPhotos} musanasunge.`,
      );
      return;
    }
    if (task.evidence?.voiceRequired && voiceCount < 1) {
      Alert.alert('Mawu akufunika', 'Jambulani mawu a umboni musanasunge.');
      return;
    }
    if (task.evidence?.markerRequired && !task.markerLabel) {
      Alert.alert(
        'Chizindikiro chikufunika',
        'Ntchitoyi siyikhoza kusungidwa popanda chizindikiro cha malo.',
      );
      return;
    }
    const capturedAt = new Date().toISOString();
    if (voiceCount < 1) {
      Alert.alert('Mawu akufunika', 'Jambulani mawu a zomwe mwaona musanasunge.');
      return;
    }
    const submission: LocalSubmission = {
      id: crypto.randomUUID(),
      kind: 'assigned',
      taskId: task.id,
      assignmentSnapshot: task,
      farmId: task.farmId,
      placeId: task.placeId,
      placeLabel: task.placeLabel,
      markerId: task.markerId,
      markerLabel: task.markerLabel,
      operatorLabel: OPERATOR_LABEL,
      actualPerformer: performer.trim(),
      media: evidence,
      capturedAt,
      syncState: 'pending',
    };
    await saveSubmission(submission);
    setEvidence([]);
    setSelectedTaskId(null);
    await refresh();
    Alert.alert('Zasungidwa pa foni', 'Zidzadikira mpaka musankhe kutumiza pamene intaneti ilipo.');
  }

  async function saveUnplannedReport() {
    const placeTask = tasks.find((item) => item.placeId === (reportPlaceId ?? tasks[0]?.placeId));
    const photos = evidence.filter((item) => item.kind === 'photo').length;
    const voices = evidence.filter((item) => item.kind === 'voice').length;
    if (!placeTask) {
      Alert.alert('Malo akufunika', 'Tumizani kuti malo a famu apezeke pa foni.');
      return;
    }
    if (photos < 1 || voices < 1) {
      Alert.alert('Umboni ukufunika', 'Jambulani mawu ndi chithunzi chimodzi musanasunge.');
      return;
    }
    const capturedAt = new Date().toISOString();
    const submission: LocalSubmission = {
      id: crypto.randomUUID(),
      kind: 'unplanned',
      taskId: null,
      assignmentSnapshot: null,
      farmId: placeTask.farmId,
      placeId: placeTask.placeId,
      placeLabel: placeTask.placeLabel,
      markerId: placeTask.markerId,
      markerLabel: placeTask.markerLabel,
      operatorLabel: OPERATOR_LABEL,
      actualPerformer: performer.trim() || OPERATOR_LABEL,
      media: evidence,
      capturedAt,
      syncState: 'pending',
    };
    await saveSubmission(submission);
    setEvidence([]);
    setReporting(false);
    await refresh();
    Alert.alert(
      'Zasungidwa pa foni',
      'Zomwe simunayembekezere zidzatumizidwa mukasankha Tumizani.',
    );
  }

  async function synchronise() {
    setSyncing(true);
    const started = Date.now();
    try {
      const farmsResponse = await fetch(`${API_BASE}/farms`);
      if (!farmsResponse.ok) throw new Error('Munda server is not reachable.');
      const farms = (await farmsResponse.json()) as Array<{ id: string }>;
      const farmId = farms[0]?.id;
      if (!farmId) throw new Error('No farm has been configured on the server.');
      const localSubmissions = await listPendingSubmissions();
      const submissions = await Promise.all(
        localSubmissions.map(async (submission) => ({
          ...submission,
          media: await Promise.all(
            (submission.media ?? []).map(async (item) => {
              if (item.uri.startsWith('/api/media/')) return item;
              const form = new FormData();
              if (Platform.OS === 'web') {
                const blob = await (await fetch(item.uri)).blob();
                form.append('file', blob, `${item.id}.${item.kind === 'photo' ? 'jpg' : 'm4a'}`);
              } else {
                form.append('file', {
                  uri: item.uri,
                  name: `${item.id}.${item.kind === 'photo' ? 'jpg' : 'm4a'}`,
                  type: item.kind === 'photo' ? 'image/jpeg' : 'audio/mp4',
                } as unknown as Blob);
              }
              const uploaded = await fetch(`${API_BASE}/media`, { method: 'POST', body: form });
              if (!uploaded.ok) throw new Error('Evidence upload was interrupted.');
              const media = (await uploaded.json()) as { uri: string };
              await recordUploadedMedia(submission.id, item.id, media.uri);
              return { ...item, uri: media.uri };
            }),
          ),
        })),
      );
      const acknowledgedBytes = submissions.reduce(
        (sum, item) => sum + JSON.stringify(item).length,
        0,
      );
      const response = await fetch(`${API_BASE}/farms/${farmId}/sync`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ submissions }),
      });
      if (!response.ok) throw new Error('Munda did not acknowledge this synchronisation.');
      const result = (await response.json()) as {
        acknowledged: string[];
        assignments: AssignedTask[];
        reviews: Review[];
      };
      await acknowledgeSubmissions(result.acknowledged);
      for (const assignment of result.assignments) await storeAssignment(assignment);
      await storeReviews(result.reviews);
      await recordSyncRun(connectionType, acknowledgedBytes, Date.now() - started);
      await refresh();
      Alert.alert(
        'Kutumiza kwatha',
        `${result.acknowledged.length} zasungidwa ku Munda; ${result.assignments.length} ntchito zapezeka.`,
      );
    } catch (error) {
      Alert.alert(
        'Kutumiza kwalephera',
        error instanceof Error ? error.message : 'Yesaninso nthawi ina.',
      );
    } finally {
      setSyncing(false);
    }
  }

  if (loading)
    return (
      <SafeAreaView style={styles.safe}>
        <ActivityIndicator style={styles.loader} color="#20241d" />
      </SafeAreaView>
    );
  const task = tasks.find((candidate) => candidate.id === selectedTaskId);
  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <View style={styles.grow}>
          <Text style={styles.brand}>MUNDA</Text>
          <Text style={styles.farm}>LINDENI FARM · MUHAMMAD</Text>
        </View>
        {(task || reporting) && (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setSelectedTaskId(null);
              setReporting(false);
              setEvidence([]);
            }}
            style={styles.homeButton}
          >
            <Text style={styles.homeButtonText}>← BWELELANI</Text>
          </Pressable>
        )}
      </View>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.sync}>
          <View style={[styles.light, online && styles.lightOnline]} />
          <View style={styles.grow}>
            <Text style={styles.syncTitle}>{online ? 'Intaneti ilipo' : 'Palibe intaneti'}</Text>
            <Text style={styles.small}>
              {pending} zosungidwa zikudikira ·{' '}
              {syncEstimate
                ? `pafupifupi ${syncEstimate.low}–${syncEstimate.high} masekondi`
                : 'nthawi idzadziwika mbiri ikakwana'}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => void synchronise()}
            disabled={!online || syncing}
            style={({ pressed }) => [
              styles.syncButton,
              (!online || syncing) && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.syncButtonText}>{syncing ? 'IKUTUMIZA…' : 'TUMIZANI'}</Text>
          </Pressable>
        </View>
        {!selectedTaskId && !reporting ? (
          <View>
            <Text style={styles.kicker}>TSAMBA LOYAMBA</Text>
            <Text style={styles.title}>Ntchito za lero</Text>
            <Text style={styles.copy}>
              {tasks.length} ntchito {tasks.length === 1 ? 'yokonzeka' : 'zokonzeka'} pa foni.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setReporting(true);
                setReportPlaceId(tasks[0]?.placeId ?? null);
                setPerformer(OPERATOR_LABEL);
                setEvidence([]);
              }}
              style={styles.audio}
            >
              <Text style={styles.audioText}>NENANI ZOMWE SIMUNAYEMBEKEZERE</Text>
            </Pressable>
            {tasks.map((candidate) => (
              <Pressable
                accessibilityRole="button"
                key={candidate.id}
                onPress={() => {
                  setPerformer(candidate.intendedPerformerLabel ?? '');
                  setEvidence([]);
                  setSelectedTaskId(candidate.id);
                }}
                style={({ pressed }) => [styles.taskCard, pressed && styles.pressed]}
              >
                <Text style={styles.taskPlace}>{candidate.placeLabel}</Text>
                <Text style={styles.taskTitle}>{candidate.title}</Text>
                <Text style={styles.taskMeta}>
                  {candidate.intendedPerformerLabel ?? 'Wogwira ntchito sanasankhidwe'}
                </Text>
                <Text style={styles.openTask}>TSEGULANI NTCHITO →</Text>
              </Pressable>
            ))}
            {tasks.length === 0 && (
              <View style={styles.empty}>
                <Text style={styles.value}>Palibe ntchito pa foni pano</Text>
                <Text style={styles.copy}>
                  Ntchito zonse zamalizidwa kapena zikudikira kutumizidwa.
                </Text>
              </View>
            )}
            {updates.length > 0 && (
              <View>
                <Text style={styles.label}>MAUTHENGA OCHOKERA KWA WOYANG'ANIRA</Text>
                {updates.map((update) => (
                  <Pressable
                    key={update.id}
                    style={styles.taskCard}
                    onPress={() => {
                      if (update.feedbackAudioUri) {
                        const player = createAudioPlayer(mediaUri(update.feedbackAudioUri));
                        player.play();
                      } else Alert.alert('Zotsatira', update.note ?? update.outcome);
                    }}
                  >
                    <Text style={styles.taskTitle}>
                      {update.outcome === 'accepted'
                        ? 'UMBONI WAVOMEREZEDWA'
                        : 'NTCHITO YOWONJEZERA IKUFUNIKA'}
                    </Text>
                    <Text style={styles.taskMeta}>{update.note}</Text>
                    {update.feedbackAudioUri && (
                      <Text style={styles.openTask}>▶ MVETSERANI MAWU</Text>
                    )}
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        ) : reporting ? (
          <>
            <Text style={styles.kicker}>UTHENGA WOSAYEMBEKEZERE</Text>
            <Text style={styles.title}>Nenani zomwe mwaona</Text>
            <Text style={styles.copy}>
              Jambulani mawu ndi chithunzi. Zimasungidwa pa foni mpaka musankhe Tumizani.
            </Text>
            {tasks.length > 0 && (
              <View>
                <Text style={styles.label}>MALO</Text>
                {Array.from(new Map(tasks.map((item) => [item.placeId, item])).values()).map(
                  (item) => (
                    <Pressable
                      key={item.placeId}
                      style={[styles.choice, reportPlaceId === item.placeId && styles.choiceActive]}
                      onPress={() => setReportPlaceId(item.placeId)}
                    >
                      <Text>{item.placeLabel}</Text>
                    </Pressable>
                  ),
                )}
              </View>
            )}
            <Text style={styles.label}>AMENE ANALI POMWEPO</Text>
            <TextInput
              value={performer}
              onChangeText={setPerformer}
              style={styles.input}
              placeholder="Dzina kapena gulu"
            />
            <EvidenceCapture
              placeId={reportPlaceId ?? tasks[0]?.placeId ?? '00000000-0000-4000-8000-000000000000'}
              markerLabel={
                tasks.find((item) => item.placeId === reportPlaceId)?.markerLabel ?? null
              }
              value={evidence}
              onChange={setEvidence}
            />
            <Pressable style={styles.primary} onPress={() => void saveUnplannedReport()}>
              <Text style={styles.primaryText}>SUNGANI PA FONI</Text>
            </Pressable>
          </>
        ) : !task ? (
          <View style={styles.empty}>
            <Text style={styles.title}>Ntchito sinapezeke</Text>
            <Pressable onPress={() => setSelectedTaskId(null)} style={styles.audio}>
              <Text style={styles.audioText}>BWELELANI</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <Text style={styles.kicker}>NTCHITO · {task.placeLabel}</Text>
            <Text style={styles.title}>{task.title}</Text>
            <View style={styles.card}>
              <Text style={styles.label}>MALO NDI UMBONI</Text>
              <Text style={styles.value}>{task.placeLabel}</Text>
              <Text style={styles.copy}>{task.markerLabel}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [styles.audio, pressed && styles.pressed]}
              onPress={() => {
                try {
                  const player = createAudioPlayer(mediaUri(task.instructionAudioUri));
                  player.play();
                } catch {
                  Alert.alert(
                    'Mawu sakutseguka',
                    'Kujambula kwa munthu sikunapezeke pa foni. Yesani Tumizani kachiwiri.',
                  );
                }
              }}
            >
              <Text style={styles.audioText}>▶ MVETSERANI MALANGIZO</Text>
            </Pressable>
            <Text style={styles.label}>AMENE ANAGWIRA NTCHITO</Text>
            <TextInput
              value={performer}
              onChangeText={setPerformer}
              style={styles.input}
              placeholder="Dzina kapena gulu"
            />
            <Text style={styles.copy}>
              Yankhani ndi mawu. Jambulani zithunzi za umboni monga mwanenera m'malangizo.
            </Text>
            <EvidenceCapture
              placeId={task.placeId}
              markerLabel={task.markerLabel}
              value={evidence}
              onChange={setEvidence}
            />
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
              onPress={() => void complete(task)}
            >
              <Text style={styles.primaryText}>SUNGANI PA FONI</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#e7e4d8' },
  loader: { flex: 1 },
  header: {
    alignItems: 'center',
    backgroundColor: '#20241d',
    borderBottomColor: '#9db36f',
    borderBottomWidth: 4,
    flexDirection: 'row',
    padding: 18,
  },
  brand: { color: '#f4f1e5', fontSize: 23, fontWeight: '900', letterSpacing: 3 },
  farm: { color: '#c5c9bc', fontSize: 10, fontWeight: '700', marginTop: 4, letterSpacing: 1 },
  homeButton: { borderColor: '#c5c9bc', borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9 },
  homeButtonText: { color: '#f4f1e5', fontSize: 11, fontWeight: '900' },
  body: { padding: 18, paddingBottom: 48 },
  sync: {
    alignItems: 'center',
    borderColor: '#20241d',
    borderWidth: 2,
    flexDirection: 'row',
    padding: 12,
    marginBottom: 26,
  },
  grow: { flex: 1 },
  light: {
    backgroundColor: '#a5614a',
    borderColor: '#20241d',
    borderWidth: 1,
    height: 12,
    marginRight: 10,
    width: 12,
  },
  lightOnline: { backgroundColor: '#81945f' },
  syncTitle: { color: '#20241d', fontWeight: '900' },
  small: { color: '#5b6154', fontSize: 11, marginTop: 2 },
  syncButton: { backgroundColor: '#20241d', paddingHorizontal: 10, paddingVertical: 9 },
  disabled: { opacity: 0.35 },
  syncButtonText: { color: '#f4f1e5', fontSize: 10, fontWeight: '900' },
  empty: { paddingTop: 40 },
  kicker: { color: '#4c5e43', fontSize: 12, fontWeight: '900', letterSpacing: 2, marginBottom: 10 },
  title: { color: '#20241d', fontSize: 27, fontWeight: '900', textTransform: 'uppercase' },
  taskCard: {
    backgroundColor: '#f4f1e5',
    borderColor: '#20241d',
    borderLeftColor: '#81945f',
    borderLeftWidth: 6,
    borderWidth: 2,
    marginTop: 22,
    padding: 18,
  },
  taskPlace: {
    color: '#4c5e43',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.3,
    textTransform: 'uppercase',
  },
  taskTitle: {
    color: '#20241d',
    fontSize: 20,
    fontWeight: '900',
    marginTop: 8,
    textTransform: 'uppercase',
  },
  taskMeta: { color: '#5b6154', fontSize: 13, marginTop: 10 },
  openTask: { color: '#20241d', fontSize: 12, fontWeight: '900', marginTop: 20 },
  card: {
    backgroundColor: '#d5d0c0',
    borderLeftColor: '#81945f',
    borderLeftWidth: 5,
    marginTop: 20,
    padding: 14,
  },
  label: {
    color: '#4c5e43',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.4,
    marginTop: 20,
    marginBottom: 7,
  },
  value: { color: '#20241d', fontSize: 18, fontWeight: '800' },
  copy: { color: '#5b6154', fontSize: 15, lineHeight: 22, marginTop: 6 },
  audio: { borderColor: '#20241d', borderWidth: 2, marginTop: 16, padding: 15 },
  audioText: { color: '#20241d', fontWeight: '900', textAlign: 'center' },
  input: {
    backgroundColor: '#f4f1e5',
    borderColor: '#20241d',
    borderWidth: 2,
    color: '#20241d',
    fontSize: 18,
    minHeight: 52,
    padding: 12,
  },
  hint: { color: '#5b6154', fontSize: 12, lineHeight: 18, marginTop: 7 },
  choiceRow: { flexDirection: 'row', gap: 10 },
  choice: {
    backgroundColor: '#f4f1e5',
    borderColor: '#20241d',
    borderWidth: 2,
    flex: 1,
    padding: 15,
    alignItems: 'center',
  },
  choiceActive: { backgroundColor: '#9db36f' },
  primary: {
    backgroundColor: '#81945f',
    borderColor: '#20241d',
    borderWidth: 2,
    marginTop: 28,
    padding: 17,
  },
  primaryText: {
    color: '#20241d',
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 1,
    textAlign: 'center',
  },
  pressed: { opacity: 0.65 },
});
