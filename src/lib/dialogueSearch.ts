import type { ConsistencyPage, LineRef } from './consistency';
import { isPaint } from './paint';
import { stripFurigana } from './prompt';

/**
 * 대사 찾기와 한꺼번에 바꾸기 (API 요청 없음).
 * 이름·호칭을 바꾸면 뒤에 붙은 조사도 받침에 맞게 고칩니다. (켄은 → 료는)
 */
export interface DialogueHit extends LineRef {
  /** 번역문에 들어 있는 횟수. 0이면 원문에서만 찾은 줄 (바꿀 수 없음) */
  count: number;
}

/** 아직 번역이 끝나지 않은 임시 말풍선 */
const PENDING_TEXT = '번역 중...';

const countOf = (text: string, query: string) => text.split(query).length - 1;

export function findDialogue(pages: ConsistencyPage[], rawQuery: string): DialogueHit[] {
  const query = rawQuery.trim();
  if (!query) return [];
  return pages.flatMap(({ imgIndex, key, results }) => results.flatMap(r => {
    if (isPaint(r) || r.translated_text === PENDING_TEXT) return [];
    const original = r.original_text ?? '';
    const count = countOf(r.translated_text ?? '', query);
    if (count === 0 && !original.includes(query) && !stripFurigana(original).includes(query)) return [];
    return [{ imgIndex, key, id: r.id, originalText: original, translatedText: r.translated_text ?? '', count }];
  }));
}

/** 받침: 없음 0 / ㄹ 'l' / 그 밖 1. 한글로 끝나지 않으면 null (조사를 고칠 수 없음) */
function finalOf(text: string): 0 | 1 | 'l' | null {
  const code = text.charCodeAt(text.length - 1);
  if (!(code >= 0xac00 && code <= 0xd7a3)) return null;
  const jong = (code - 0xac00) % 28;
  return jong === 0 ? 0 : jong === 8 ? 'l' : 1;
}

/** [받침 있을 때, 없을 때] */
const PARTICLES: [string, string][] = [['은', '는'], ['이', '가'], ['을', '를'], ['과', '와'], ['아', '야']];
/** 조사 뒤가 한글로 이어지면 조사가 아닐 수 있어(켄이치) 건드리지 않음 */
const BOUNDARY = /^(?![가-힣])/;

/** 바꾼 낱말 바로 뒤의 글에서, 받침에 맞지 않게 된 조사만 고침 */
function fixParticle(after: string, from: string, to: string): string {
  const before = finalOf(from);
  const next = finalOf(to);
  if (before === null || next === null || before === next) return after;
  // (으)로: 받침이 없거나 ㄹ이면 "로"
  const wantsRo = next !== 1;
  if (before === 1 && wantsRo && after.startsWith('으로') && BOUNDARY.test(after.slice(2))) return after.slice(1);
  if (before !== 1 && !wantsRo && after.startsWith('로') && BOUNDARY.test(after.slice(1))) return `으${after}`;
  for (const [closed, open] of PARTICLES) {
    const current = before === 0 ? open : closed;
    const wanted = next === 0 ? open : closed;
    if (current !== wanted && after.startsWith(current) && BOUNDARY.test(after.slice(1))) return wanted + after.slice(1);
  }
  return after;
}

export function replaceDialogue(text: string, rawFrom: string, rawTo: string): string {
  const from = rawFrom.trim();
  const to = rawTo.trim();
  if (!from) return text;
  const parts = text.split(from);
  // 지우는 경우(바꿀 말이 빈칸)에는 조사를 고칠 기준이 없으므로 그대로 두고 남는 공백만 정리
  if (!to) return parts.join('').replace(/ {2,}/g, ' ').trim();
  return parts.map((part, i) => (i === 0 ? part : fixParticle(part, from, to))).join(to);
}
