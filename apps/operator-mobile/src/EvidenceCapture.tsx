import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';

export type CapturedEvidence = {
  id: string;
  kind: 'photo' | 'voice';
  uri: string;
  capturedAt: string;
  placeId: string;
  markerLabel: string | null;
};

export function EvidenceCapture({
  placeId,
  markerLabel,
  value,
  onChange,
}: {
  placeId: string;
  markerLabel: string | null;
  value: CapturedEvidence[];
  onChange: (items: CapturedEvidence[]) => void;
}) {
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [cameraOpen, setCameraOpen] = useState(false);
  const camera = useRef<CameraView>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder);
  async function durable(uri: string, extension: string) {
    const target = `${FileSystem.documentDirectory}munda-${crypto.randomUUID()}.${extension}`;
    await FileSystem.copyAsync({ from: uri, to: target });
    return target;
  }
  async function takePhoto() {
    if (!cameraPermission?.granted) {
      const permission = await requestCameraPermission();
      if (!permission.granted) return;
    }
    if (!cameraOpen) {
      setCameraOpen(true);
      return;
    }
    const picture = await camera.current?.takePictureAsync({ quality: 0.7 });
    if (!picture) return;
    const uri = await durable(picture.uri, 'jpg');
    onChange([
      ...value,
      {
        id: crypto.randomUUID(),
        kind: 'photo',
        uri,
        capturedAt: new Date().toISOString(),
        placeId,
        markerLabel,
      },
    ]);
    setCameraOpen(false);
  }
  async function toggleVoice() {
    if (recorderState.isRecording) {
      await recorder.stop();
      if (recorder.uri) {
        const uri = await durable(recorder.uri, 'm4a');
        onChange([
          ...value,
          {
            id: crypto.randomUUID(),
            kind: 'voice',
            uri,
            capturedAt: new Date().toISOString(),
            placeId,
            markerLabel,
          },
        ]);
      }
      return;
    }
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) return;
    await recorder.prepareToRecordAsync();
    recorder.record();
  }
  return (
    <View style={styles.wrap}>
      <Text style={styles.heading}>UMBONI WOCHOKERA PAMALO</Text>
      {cameraOpen && <CameraView ref={camera} style={styles.camera} facing="back" />}
      <View style={styles.row}>
        <Pressable style={styles.button} onPress={() => void takePhoto()}>
          <Text style={styles.buttonText}>
            {cameraOpen ? 'Jambulani' : 'Tsegulani kamera'} ·{' '}
            {value.filter((x) => x.kind === 'photo').length}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.button, recorderState.isRecording && styles.active]}
          onPress={() => void toggleVoice()}
        >
          <Text style={styles.buttonText}>
            {recorderState.isRecording ? 'Imitsani mawu' : 'Jambulani mawu'} ·{' '}
            {value.filter((x) => x.kind === 'voice').length}
          </Text>
        </Pressable>
      </View>
      <Text style={styles.note}>
        Chithunzi ndi mawu zimasungidwa pa foni ndi malo komanso chizindikiro cha ntchitoyi.
      </Text>
    </View>
  );
}
const styles = StyleSheet.create({
  wrap: { marginTop: 22 },
  heading: {
    color: '#4c5e43',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.4,
    marginBottom: 8,
  },
  camera: { height: 260, borderColor: '#20241d', borderWidth: 2 },
  row: { flexDirection: 'row', gap: 8, marginTop: 8 },
  button: {
    backgroundColor: '#d5d0c0',
    borderColor: '#20241d',
    borderWidth: 2,
    flex: 1,
    padding: 13,
  },
  active: { backgroundColor: '#a5614a' },
  buttonText: { fontSize: 11, fontWeight: '900', textAlign: 'center' },
  note: { color: '#5b6154', fontSize: 11, lineHeight: 16, marginTop: 7 },
});
