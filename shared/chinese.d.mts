export type ReadingScript='original'|'simplified'|'traditional';
export function displayChinese(text: string, script: ReadingScript): string;
export function mapOffset(offset: number, from?: string, to?: string): number;
