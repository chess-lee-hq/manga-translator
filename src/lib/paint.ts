import type { TranslationResult } from './gemini';

/**
 * 흰색 덧칠 — 번역 없이 페이지 일부를 흰 네모·마름모로 덮어 가리는 항목 (영역 수정에서 직접 그림).
 * 번역 결과와 같은 배열에 저장해 이동·크기·삭제·되돌리기·저장·드라이브를 그대로 쓰고,
 * 대본·감수·AI 요청·말풍선 배치 같은 "번역" 처리에서는 빠짐.
 */
export type PaintShape = 'rect' | 'diamond';
export const PAINT_SHAPES: readonly PaintShape[] = ['rect', 'diamond'];

export const isPaint = (result: Pick<TranslationResult, 'paint'>): boolean => result.paint === 'rect' || result.paint === 'diamond';

/** 번역 항목만 (덧칠 제외) */
export const translationsOnly = <T extends Pick<TranslationResult, 'paint'>>(results: T[]): T[] => results.filter(r => !isPaint(r));

/**
 * 번역을 마친 페이지인지. 번역 전 페이지에 그린 덧칠(paint_pending)만 있으면 아직 번역 전 (자동 번역 대상).
 * 빈 배열은 "번역했는데 글자가 없던 페이지"라 번역을 마친 것 — 거기에 덧칠을 더해도 다시 번역하지 않음.
 */
export function isTranslatedPage(results: Pick<TranslationResult, 'paint' | 'paint_pending'>[] | undefined): boolean {
  if (!results) return false;
  return !(results.length > 0 && results.every(r => isPaint(r) && r.paint_pending));
}

/** 마름모의 네 꼭짓점 (상자 각 변의 가운데) — 0~1 비율. CSS clip-path·캔버스 공통 */
export const DIAMOND_POINTS: [number, number][] = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
export const DIAMOND_CLIP_PATH = `polygon(${DIAMOND_POINTS.map(([x, y]) => `${x * 100}% ${y * 100}%`).join(', ')})`;
