import { describe, expect, it, vi } from 'vitest';
import {
  formatRecordingDuration,
  preferredAudioMimeType,
} from '../../src/components/VoiceRecorder.js';

describe('VoiceRecorder helpers', () => {
  it('formats elapsed recording time', () => {
    expect(formatRecordingDuration(0)).toBe('0:00');
    expect(formatRecordingDuration(65)).toBe('1:05');
  });

  it('selects the first supported recording format', () => {
    vi.stubGlobal('MediaRecorder', {
      isTypeSupported: (type: string) => type === 'audio/mp4',
    });
    expect(preferredAudioMimeType()).toBe('audio/mp4');
    vi.unstubAllGlobals();
  });
});
