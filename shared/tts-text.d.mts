export type PronunciationRule = { from: string; to: string };
export function parsePronunciationRules(raw: string): PronunciationRule[];
export function cleanTextForSpeech(text: string, rules?: PronunciationRule[]): string;
export function splitSpeechChunks(text: string, maxLen?: number): string[];
