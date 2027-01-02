export type PronunciationRule = { from: string; to: string };
export type SpeechSegment = {
  id: number;
  paragraph: number;
  chunk: number;
  text: string;
  estimatedSec: number;
};
export type SpeechTimeline = {
  starts: number[];
  durations: number[];
  total: number;
};
export function parsePronunciationRules(raw: string): PronunciationRule[];
export function parseCleanupRules(raw: string): PronunciationRule[];
export function applyCleanupRules(text: string, rules?: PronunciationRule[]): string;
export function cleanTextForSpeech(text: string, rules?: PronunciationRule[]): string;
export function splitSpeechChunks(text: string, maxLen?: number): string[];
export function estimateSpeechSeconds(text: string, rate?: number): number;
export function buildChapterSpeechPlan(paragraphs: string[], rules?: PronunciationRule[], rate?: number, maxLen?: number): SpeechSegment[];
export function computeSpeechTimeline(plan: SpeechSegment[], actualDurations?: Record<number, number> | Map<number, number> | null): SpeechTimeline;
export function findSegmentAtTime(timeline: SpeechTimeline, timeSec: number): { segmentIndex: number; offsetSec: number };
export function mergeCachedTimelineRanges(timeline: SpeechTimeline, cachedIds: number[] | Set<number>): { start: number; end: number }[];
export function parseWavDurationSeconds(bytes: Uint8Array): number | null;
