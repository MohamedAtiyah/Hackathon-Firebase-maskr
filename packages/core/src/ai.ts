// Every Firebase AI Logic call in Maskr lives in this file.
import type { FirebaseApp } from 'firebase/app';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, InferenceSource, type GenerativeModel } from 'firebase/ai';
import { DETECTION_SCHEMA, buildDetectionPrompt, parseDetection } from './nano';
import type { Answer, Engine, NanoStatus } from './pipeline';
import type { Policy } from './types';

const EN = { expectedInputs: [{ type: 'text' as const, languages: ['en'] }], expectedOutputs: [{ type: 'text' as const, languages: ['en'] }] };

declare const LanguageModel: { availability(o?: object): Promise<string> } | undefined;

export interface FirebaseEngine extends Engine {
  /** Needs a user gesture. Reports 0..1. */
  downloadNano(onProgress: (fraction: number) => void): Promise<void>;
}

/** `extension`: Chrome allows sampling params (temperature/topK) only in extensions, so only there is detection made greedy. */
export function createEngine(app: FirebaseApp, { extension = false } = {}): FirebaseEngine {
  const ai = getAI(app, { backend: new GoogleAIBackend() });

  // Detection + risk: ONLY_ON_DEVICE. Never "prefer on-device": its cloud fallback would send raw text.
  const detector = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {
      // topK 1 = same items every run for the same text. Cast: Firebase's type omits Chrome's extension-only params.
      createOptions: (extension ? { ...EN, temperature: 0.1, topK: 1 } : EN) as typeof EN,
      promptOptions: { responseConstraint: DETECTION_SCHEMA },
    },
  });
  // High-risk answers: ONLY_ON_DEVICE, raw text stays here.
  const local = getGenerativeModel(ai, { mode: InferenceMode.ONLY_ON_DEVICE, onDeviceParams: { createOptions: EN } });
  // Low-risk answers on masked text: cloud preferred, Nano when offline.
  const cloudModels = new Map<string, GenerativeModel>();
  const cloud = (model: string) => {
    if (!cloudModels.has(model)) {
      cloudModels.set(model, getGenerativeModel(ai, {
        mode: InferenceMode.PREFER_IN_CLOUD,
        inCloudParams: { model },
        onDeviceParams: { createOptions: EN },
      }));
    }
    return cloudModels.get(model)!;
  };

  const answer = async (m: GenerativeModel, prompt: string): Promise<Answer> => {
    const { response } = await m.generateContent(prompt);
    return { text: response.text(), source: response.inferenceSource === InferenceSource.ON_DEVICE ? 'ON_DEVICE' : 'IN_CLOUD' };
  };

  return {
    async nanoStatus(): Promise<NanoStatus> {
      if (typeof LanguageModel === 'undefined') return 'unavailable';
      const s = await LanguageModel.availability(EN);
      return s === 'available' || s === 'downloadable' || s === 'downloading' ? s : 'unavailable';
    },
    async detect(text, policy: Policy) {
      const { response } = await detector.generateContent(buildDetectionPrompt(text, policy));
      if (response.inferenceSource !== InferenceSource.ON_DEVICE) throw new Error('maskr: detection did not run on device');
      return parseDetection(response.text(), text, policy.entity_types_enabled);
    },
    answerOnDevice: (prompt) => answer(local, prompt),
    answerCloud: (masked, policy) => answer(cloud(policy.cloud_model), masked),
    downloadNano: (onProgress) => detector.initializeDeviceModel(onProgress),
  };
}
