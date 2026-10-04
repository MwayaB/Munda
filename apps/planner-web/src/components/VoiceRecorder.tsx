import { useEffect, useRef, useState } from 'react';

type VoiceRecorderProps = {
  value?: string;
  onChange: (audio: string) => void;
  recordLabel: string;
  recordedLabel: string;
  disabled?: boolean;
};

export function formatRecordingDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

export function preferredAudioMimeType() {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((type) =>
    MediaRecorder.isTypeSupported(type),
  );
}

function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function VoiceRecorder({
  value,
  onChange,
  recordLabel,
  recordedLabel,
  disabled = false,
}: VoiceRecorderProps) {
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);
  const [recording, setRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState('');

  const releaseMicrophone = () => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  };

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(
      () => setDuration(Math.max(1, Math.round((Date.now() - startedAt.current) / 1000))),
      250,
    );
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(
    () => () => {
      if (recorder.current?.state === 'recording') {
        recorder.current.onstop = null;
        recorder.current.stop();
      }
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
    },
    [],
  );

  const start = async () => {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = preferredAudioMimeType();
      const nextRecorder = new MediaRecorder(microphone, mimeType ? { mimeType } : undefined);
      stream.current = microphone;
      recorder.current = nextRecorder;
      chunks.current = [];
      setDuration(0);
      startedAt.current = Date.now();
      nextRecorder.ondataavailable = (event) => {
        if (event.data.size) chunks.current.push(event.data);
      };
      nextRecorder.onerror = () => {
        setError('Recording failed. Please try again.');
        setRecording(false);
        setProcessing(false);
        releaseMicrophone();
      };
      nextRecorder.onstop = async () => {
        setRecording(false);
        setProcessing(true);
        try {
          const blob = new Blob(chunks.current, { type: nextRecorder.mimeType || 'audio/webm' });
          if (!blob.size) throw new Error('The recording was empty.');
          onChange(await blobToDataUrl(blob));
        } catch {
          setError('The recording could not be saved. Please record it again.');
        } finally {
          setProcessing(false);
          releaseMicrophone();
        }
      };
      nextRecorder.start(250);
      setRecording(true);
    } catch (cause) {
      const denied = cause instanceof DOMException && cause.name === 'NotAllowedError';
      setError(
        denied
          ? 'Microphone access was denied. Allow it in your browser settings and try again.'
          : 'The microphone could not be opened. Check that it is available and try again.',
      );
      releaseMicrophone();
    }
  };

  const stop = () => {
    if (recorder.current?.state === 'recording') recorder.current.stop();
  };

  return (
    <div className="voice-recorder">
      {recording ? (
        <button type="button" className="record recording" onClick={stop}>
          ■ Stop recording · {formatRecordingDuration(duration)}
        </button>
      ) : value ? (
        <div className="voice-recording">
          <audio controls preload="metadata" src={value} aria-label={recordedLabel} />
          <button type="button" className="secondary" onClick={start} disabled={disabled}>
            Re-record
          </button>
        </div>
      ) : (
        <button type="button" className="record" onClick={start} disabled={disabled || processing}>
          {processing ? 'Saving recording…' : `● ${recordLabel}`}
        </button>
      )}
      {error && (
        <span className="recording-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
