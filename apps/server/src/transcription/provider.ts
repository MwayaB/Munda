import { loadMedia } from '../media-store.js';

export type TranscriptionResult = {
  text: string;
  provider: string;
  model: string;
  outputLanguage: string;
};

export interface TranscriptionProvider {
  transcribe(input: {
    audioUri: string;
    sourceLanguage: string;
    outputLanguage: string;
  }): Promise<TranscriptionResult>;
}

export class TranscriptionProviderUnavailableError extends Error {}

export class DisabledTranscriptionProvider implements TranscriptionProvider {
  async transcribe(): Promise<TranscriptionResult> {
    throw new TranscriptionProviderUnavailableError(
      'Voice transcription is not configured on the server.',
    );
  }
}

export class GroqTranscriptionProvider implements TranscriptionProvider {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = process.env.MUNDA_AI_BASE_URL ?? 'https://api.groq.com/openai/v1',
    private readonly model = process.env.MUNDA_TRANSCRIPTION_MODEL ?? 'whisper-large-v3',
  ) {}

  async transcribe(input: {
    audioUri: string;
    sourceLanguage: string;
    outputLanguage: string;
  }): Promise<TranscriptionResult> {
    const mediaId = input.audioUri.match(/^\/api\/media\/([0-9a-f-]{36})$/i)?.[1];
    if (!mediaId) throw new Error('The report voice recording has no supported media reference.');
    const media = await loadMedia(mediaId);
    if (!media) throw new Error('The report voice recording could not be found.');
    if (!media.mimeType.startsWith('audio/'))
      throw new Error('The report voice evidence is not an audio recording.');

    const translateToEnglish = input.outputLanguage.toLowerCase().startsWith('en');
    const endpoint = translateToEnglish ? 'translations' : 'transcriptions';
    const body = new FormData();
    body.append('file', new Blob([media.buffer], { type: media.mimeType }), `report-${mediaId}`);
    body.append('model', this.model);
    body.append('response_format', 'json');
    body.append('temperature', '0');
    if (!translateToEnglish && /^[a-z]{2}$/i.test(input.sourceLanguage))
      body.append('language', input.sourceLanguage.toLowerCase());

    const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/audio/${endpoint}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}` },
      body,
    });
    if (!response.ok)
      throw new TranscriptionProviderUnavailableError(
        `The transcription provider returned ${response.status}.`,
      );
    const result = (await response.json()) as { text?: string };
    const text = result.text?.trim();
    if (!text) throw new Error('The transcription provider returned no text.');
    return {
      text,
      provider: 'groq',
      model: this.model,
      outputLanguage: translateToEnglish ? 'en' : input.outputLanguage,
    };
  }
}

export function defaultTranscriptionProvider(): TranscriptionProvider {
  const apiKey = process.env.MUNDA_TRANSCRIPTION_API_KEY ?? process.env.GROQ_API_KEY;
  const provider = process.env.MUNDA_TRANSCRIPTION_PROVIDER ?? (apiKey ? 'groq' : 'disabled');
  if (provider === 'groq' && apiKey) return new GroqTranscriptionProvider(apiKey);
  return new DisabledTranscriptionProvider();
}
