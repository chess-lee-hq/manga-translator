import { describe, expect, it } from 'vitest';
import { isPaint, isTranslatedPage, paintRadiusPx, translationsOnly } from './paint';
import { sanitizeResults } from './results';

const text = { paint: undefined };
const paint = { paint: 'rect' as const };
const pending = { paint: 'rect' as const, paint_pending: true };

describe('흰색 덧칠', () => {
  it('덧칠과 번역 항목을 가른다', () => {
    expect(isPaint(paint)).toBe(true);
    expect(isPaint(text)).toBe(false);
    expect(translationsOnly([text, paint, pending])).toEqual([text]);
  });

  it('번역 전 페이지에 그린 덧칠만 있으면 아직 번역 전, 번역 뒤 더한 덧칠은 번역을 마친 페이지', () => {
    expect(isTranslatedPage(undefined)).toBe(false);
    expect(isTranslatedPage([])).toBe(true);
    expect(isTranslatedPage([pending])).toBe(false);
    expect(isTranslatedPage([paint])).toBe(true);
    expect(isTranslatedPage([pending, text])).toBe(true);
  });

  it('모서리는 처음엔 뾰족하고, 고른 둥글기(짧은 변 대비)를 따른다', () => {
    expect(paintRadiusPx({}, 100, 40)).toBe(0);
    expect(paintRadiusPx({ corner_radius: 0.25 }, 100, 40)).toBe(10);
    expect(paintRadiusPx({ corner_radius: 0.9 }, 100, 40)).toBe(20);
  });

  it('저장·불러오기에서 번역문이 없어도 덧칠은 남고, 모르는 모양은 버린다', () => {
    const out = sanitizeResults([
      { box_2d: [0, 0, 10, 10], translated_text: '', paint: 'rect', paint_pending: true },
      { box_2d: [0, 0, 10, 10], translated_text: '', paint: 'circle' },
      { box_2d: [0, 0, 10, 10], translated_text: '번역', paint_pending: true },
    ])!;
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ paint: 'rect', paint_pending: true, translated_text: '' });
    expect(out[1].paint).toBeUndefined();
    expect(out[1].paint_pending).toBeUndefined();
  });
});
