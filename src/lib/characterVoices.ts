/**
 * 인물별 말투표 — 작품 노트에서 "누가 / 어떤 말투로 / 누구를 뭐라고 부르는지"만 떼어 표로 둔 것.
 * 글로 풀어 쓴 노트보다 모델이 말하는 인물의 줄을 바로 찾아 따르기 쉽고, 사람이 한 줄씩 고치기도 쉽습니다.
 */
export interface CharacterVoice {
  name: string;
  speech: string;
  calls: string;
  /** 사용자가 직접 고친 줄 — AI가 노트를 갱신해도 바꾸지 않음 */
  locked?: boolean;
}

/** 번역 요청마다 통째로 들어가므로 줄 수와 길이를 제한 */
export const MAX_CHARACTERS = 12;
const LIMITS = { name: 40, speech: 80, calls: 100 } as const;

const clean = (value: unknown, max: number) => (typeof value === 'string' ? Array.from(value.replace(/\s+/g, ' ').trim()).slice(0, max).join('') : '');

/** 저장된 값·백업·AI 응답을 안전한 줄로 정리 (이름이 없는 줄은 버림) */
export function sanitizeVoices(value: unknown): CharacterVoice[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(raw => {
    const name = clean(raw?.name, LIMITS.name);
    if (!name) return [];
    return [{ name, speech: clean(raw.speech, LIMITS.speech), calls: clean(raw.calls, LIMITS.calls), ...(raw.locked === true ? { locked: true } : {}) }];
  });
}

/** "료 (검은 머리)"와 "료"를 같은 인물로 봄 */
const nameKey = (name: string) => name.replace(/[(（].*?[)）]/g, '').replace(/\s/g, '').toLowerCase() || name;

/**
 * AI가 정리한 표를 지금 표에 합칩니다.
 * 고정한 줄은 그대로, 나머지는 새 내용으로, 이번 대사에 안 나온 인물은 남겨 둠. 너무 많아지면 이번에 안 나온 인물부터 뺌.
 */
export function mergeVoices(current: CharacterVoice[], incoming: CharacterVoice[]): CharacterVoice[] {
  const updates = new Map(incoming.map(({ name, speech, calls }) => [nameKey(name), { name, speech, calls }]));
  const known = new Set(current.map(v => nameKey(v.name)));
  const merged = current.map(voice => {
    const next = updates.get(nameKey(voice.name));
    return !next || voice.locked ? voice : { ...voice, speech: next.speech || voice.speech, calls: next.calls || voice.calls };
  });
  updates.forEach((voice, key) => {
    if (!known.has(key)) merged.push(voice);
  });

  const removable = [
    ...merged.filter(v => !v.locked && !updates.has(nameKey(v.name))),
    ...merged.filter(v => !v.locked && updates.has(nameKey(v.name))).reverse(),
  ];
  const drop = new Set(removable.slice(0, Math.max(0, merged.length - MAX_CHARACTERS)));
  return merged.filter(v => !drop.has(v));
}

const rowText = ({ name, speech, calls }: CharacterVoice) =>
  [`- ${name}`, speech && `말투: ${speech}`, calls && `부르는 말: ${calls}`].filter(Boolean).join(' | ');

export const voiceRows = (voices: CharacterVoice[]) => voices.map(v => `${rowText(v)}${v.locked ? ' | (고정)' : ''}`).join('\n');

/** 번역 프롬프트에 넣을 작품 노트 전체: 자유 메모 + 인물별 말투표 */
export function notesForPrompt(notes: { text: string; characters?: CharacterVoice[] } | null | undefined): string | undefined {
  if (!notes) return undefined;
  const voices = notes.characters ?? [];
  if (voices.length === 0) return notes.text;
  const table = `### 인물별 말투표
말하는 인물을 알 수 있으면(대사 내용, 장면 이미지의 번호) 그 인물의 줄에 적힌 말투와 부르는 말을 그대로 따라. 분명하지 않으면 추측하지 말고 앞뒤 대사를 따라.
${voices.map(rowText).join('\n')}`;
  return [notes.text.trim(), table].filter(Boolean).join('\n');
}
