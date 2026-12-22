import { describe, expect, it } from 'vitest';
import { MAX_CHARACTERS, mergeVoices, notesForPrompt, sanitizeVoices, voiceRows } from './characterVoices';

const voice = (name: string, speech = '반말', calls = '', locked = false) => ({ name, speech, calls, ...(locked ? { locked } : {}) });

describe('sanitizeVoices', () => {
  it('이름 없는 줄·잘못된 값은 버리고 길이를 줄인다', () => {
    expect(sanitizeVoices([{ name: ' 료 ', speech: '거친\n반말' }, { name: '' }, null, 3])).toEqual([{ name: '료', speech: '거친 반말', calls: '' }]);
    expect(sanitizeVoices([{ name: '료', speech: '가'.repeat(200) }])[0].speech).toHaveLength(80);
    expect(sanitizeVoices('x')).toEqual([]);
  });
});

describe('mergeVoices', () => {
  it('고정한 줄은 지키고, 나머지는 갱신하고, 안 나온 인물은 남긴다', () => {
    const merged = mergeVoices(
      [voice('료 (검은 머리)', '반말', '스승→영감', true), voice('미사키'), voice('스승')],
      [voice('료', '존댓말'), voice('미사키', '존댓말', '료→료 군'), voice('켄')],
    );
    expect(merged).toEqual([voice('료 (검은 머리)', '반말', '스승→영감', true), voice('미사키', '존댓말', '료→료 군'), voice('스승'), voice('켄')]);
  });

  it('빈 값으로는 덮어쓰지 않는다', () => {
    expect(mergeVoices([voice('료', '반말', '야')], [voice('료', '', '')])).toEqual([voice('료', '반말', '야')]);
  });

  it('너무 많으면 이번에 안 나온 인물부터 빼고, 고정한 줄은 남긴다', () => {
    const current = [voice('고정', '반말', '', true), ...Array.from({ length: MAX_CHARACTERS - 1 }, (_, i) => voice(`인물${i}`))];
    const names = mergeVoices(current, [voice('새 인물')]).map(v => v.name);
    expect(names).toHaveLength(MAX_CHARACTERS);
    expect(names).toContain('고정');
    expect(names).toContain('새 인물');
    expect(names).not.toContain('인물0');
  });
});

describe('notesForPrompt', () => {
  it('표가 없으면 예전처럼 노트 글만', () => {
    expect(notesForPrompt({ text: '- 톤: 진지' })).toBe('- 톤: 진지');
    expect(notesForPrompt(null)).toBeUndefined();
  });

  it('노트 글 뒤에 표를 붙이고 빈 칸은 뺀다', () => {
    const text = notesForPrompt({ text: '- 톤: 진지', characters: [voice('료', '반말', '스승→영감', true), voice('켄', '', '')] })!;
    expect(text.startsWith('- 톤: 진지\n### 인물별 말투표')).toBe(true);
    expect(text).toContain('- 료 | 말투: 반말 | 부르는 말: 스승→영감\n- 켄');
    expect(text).not.toContain('고정');
  });

  it('정리 요청에는 고정한 줄을 표시한다', () => {
    expect(voiceRows([voice('료', '반말', '', true)])).toBe('- 료 | 말투: 반말 | (고정)');
  });
});
