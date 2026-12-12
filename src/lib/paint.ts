import type { TranslationResult } from './gemini';
import { cornerRadiusPx } from './overlayLayout';

/**
 * 흰색 덧칠 — 번역 없이 페이지 일부를 흰 네모로 덮어 가리는 항목 (영역 수정에서 직접 그림).
 * 번역 결과와 같은 배열에 저장해 이동·크기·삭제·되돌리기·저장·드라이브를 그대로 쓰고,
 * 대본·감수·AI 요청·말풍선 배치 같은 "번역" 처리에서는 빠짐.
 * 모서리는 처음엔 뾰족하고(직각), 영역 수정의 노란 손잡이로 둥글게 (corner_radius, 짧은 변 대비 0~0.5)
 */
export const isPaint = (result: Pick<TranslationResult, 'paint'>): boolean => result.paint === 'rect';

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

/** 덧칠 네모의 모서리 둥글기 px (고르지 않았으면 0 = 뾰족) */
export const paintRadiusPx = (result: Pick<TranslationResult, 'corner_radius'>, widthPx: number, heightPx: number): number =>
  cornerRadiusPx(result, widthPx, heightPx, 0);
