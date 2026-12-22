import { describe, expect, it } from 'vitest';
import type { TranslationResult } from '../types';
import { findDialogue, replaceDialogue } from './dialogueSearch';

const line = (id: string, original_text: string, translated_text: string, extra: Partial<TranslationResult> = {}): TranslationResult =>
  ({ id, box_2d: [0, 0, 1, 1], original_text, translated_text, ...extra });

describe('findDialogue', () => {
  const pages = [
    { imgIndex: 0, key: 'a', results: [line('1', '竜(りゅう)は?', '료는? 료!'), line('p', '', '', { paint: 'rect' })] },
    { imgIndex: 3, key: 'b', results: [line('2', '竜だ', '그 녀석이다'), line('3', 'はい', '네'), line('4', '...', '번역 중...')] },
  ];

  it('번역문에서 찾고 횟수를 센다', () => {
    expect(findDialogue(pages, ' 료 ')).toMatchObject([{ id: '1', imgIndex: 0, count: 2 }]);
  });

  it('원문에서도 찾되 바꿀 수 없는 줄(0회)로 표시, 요미가나 괄호는 무시', () => {
    expect(findDialogue(pages, '竜は').map(h => [h.id, h.count])).toEqual([['1', 0]]);
    expect(findDialogue(pages, '竜').map(h => h.id)).toEqual(['1', '2']);
  });

  it('빈 검색어·번역 중인 말풍선·흰 네모는 나오지 않는다', () => {
    expect(findDialogue(pages, '  ')).toEqual([]);
    expect(findDialogue(pages, '번역')).toEqual([]);
  });
});

describe('replaceDialogue', () => {
  it('모든 곳을 바꾼다', () => {
    expect(replaceDialogue('료! 료 군!', '료', '류')).toBe('류! 류 군!');
  });

  it('받침이 달라지면 조사도 고친다', () => {
    expect(replaceDialogue('켄은 켄이 켄을 켄과 켄아!', '켄', '료')).toBe('료는 료가 료를 료와 료야!');
    expect(replaceDialogue('료는 료가, 료를 료와', '료', '켄')).toBe('켄은 켄이, 켄을 켄과');
  });

  it('(으)로는 ㄹ 받침도 구분한다', () => {
    expect(replaceDialogue('부산으로', '부산', '서울')).toBe('서울로');
    expect(replaceDialogue('서울로', '서울', '부산')).toBe('부산으로');
    expect(replaceDialogue('서울은', '서울', '부산')).toBe('부산은');
  });

  it('조사가 아닌 글자는 건드리지 않는다', () => {
    expect(replaceDialogue('켄이치', '켄', '료')).toBe('료이치');
    expect(replaceDialogue('료가 간다', '료', 'Ryo')).toBe('Ryo가 간다');
  });

  it('특수문자도 글자 그대로 찾고, 빈칸으로 바꾸면 지운다', () => {
    expect(replaceDialogue('뭐..? (웃음) $&', '(웃음)', '$1')).toBe('뭐..? $1 $&');
    expect(replaceDialogue('저기 선배 있잖아', '선배', '')).toBe('저기 있잖아');
  });
});
