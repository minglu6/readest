import { TTSClient, TTSMessageEvent } from './TTSClient';
import { TTSGranularity, TTSVoice, TTSVoicesGroup } from './types';
import { AppService } from '@/types/system';
import { TTSController } from './TTSController';

/**
 * Post-SSO migration (PR3): the Edge TTS provider depended on the
 * `/api/tts/edge` server route, which has been removed for the internal
 * deployment. This stub satisfies the `TTSClient` shape so `TTSController`
 * keeps compiling, but `init()` always returns false — the controller will
 * fall back to the WebSpeechClient (and NativeTTSClient on Android).
 *
 * Kept as a class (rather than removing it from `TTSController` entirely) so
 * we minimise the churn in `TTSController` itself and stay close to the
 * readest upstream shape.
 */
export class EdgeTTSClient implements TTSClient {
  name = 'edge-tts';
  initialized = false;
  controller?: TTSController;
  appService?: AppService | null;

  constructor(controller?: TTSController, appService?: AppService | null) {
    this.controller = controller;
    this.appService = appService;
  }

  async init(): Promise<boolean> {
    return false;
  }

  async *speak(_ssml: string, _signal: AbortSignal, _preload = false) {
    yield { code: 'error', message: 'Edge TTS not available' } as TTSMessageEvent;
  }

  async pause(): Promise<boolean> {
    return true;
  }

  async resume(): Promise<boolean> {
    return true;
  }

  async stop(): Promise<void> {}

  async setRate(_rate: number): Promise<void> {}

  async setPitch(_pitch: number): Promise<void> {}

  async setVoice(_voice: string): Promise<void> {}

  async getAllVoices(): Promise<TTSVoice[]> {
    return [];
  }

  async getVoices(_lang: string): Promise<TTSVoicesGroup[]> {
    return [];
  }

  setPrimaryLang(_lang: string): void {}

  getGranularities(): TTSGranularity[] {
    return ['sentence'];
  }

  getVoiceId(): string {
    return '';
  }

  getSpeakingLang(): string {
    return '';
  }

  async shutdown(): Promise<void> {
    this.initialized = false;
  }
}
