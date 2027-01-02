export type PronunciationRule = { from: string; to: string };
export function parsePronunciationRules(raw: string): PronunciationRule[];
export function parseCleanupRules(raw: string): PronunciationRule[];
export function applyCleanupRules(text: string, rules?: PronunciationRule[]): string;
export function cleanTextForSpeech(text: string, rules?: PronunciationRule[]): string;
export function splitSpeechChunks(text: string, maxLen?: number): string[];
