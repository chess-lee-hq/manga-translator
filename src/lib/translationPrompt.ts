import { MAX_CHARACTERS, voiceRows, type CharacterVoice } from './characterVoices';
import { buildGlossaryInstruction } from './prompt';

/**
 * 번역 지침·단어장·앞 페이지 맥락을 한곳에서 만듭니다.
 * 어느 엔진을 쓰더라도 같은 규칙·같은 단어장·같은 맥락이 적용되도록 프롬프트 본문은 반드시 이 모듈을 거칩니다.
 *
 * ## 프롬프트 순서 규칙 (토큰 비용에 직접 영향 — 바꾸기 전에 꼭 읽을 것)
 * OpenAI·Gemini 모두 "프롬프트 앞에서부터 완전히 동일한 구간"을 캐시해 훨씬 싸게 계산해 줍니다.
 * 그래서 프롬프트를 세 구간으로 나누고, 자주 바뀌는 것일수록 뒤로 보냅니다.
 *
 *   (A) 고정   — 역할·읽기 규칙·번역 지침·출력 형식 (모든 요청에서 글자 하나까지 동일)
 *   (B) 준고정 — 단어장 → 작품 노트 (작품 단위로만 바뀜)
 *   (C) 매번   — 페이지 경계·화자 힌트·직전 대사·칸 수·재요청 안내
 *
 * (C)에 해당하는 내용을 (A)나 (B) 앞에 끼워 넣으면 캐시가 거기서 끊겨 입력 비용이 몇 배로 늘어납니다.
 */

/** 일본 만화 원문을 읽는 규칙 (OCR 공통) */
export const READING_RULES = `# 원문 읽기 규칙
- 세로쓰기 텍스트는 오른쪽 열에서 왼쪽 열로, 각 열은 위에서 아래로 읽어 하나의 문장으로 완성해.
- 장음 부호(ー), 촉음(っ), 손글씨 특유의 흘림이나 오탈자는 문맥에 맞게 보정해.
- 인쇄된 본문 글자만 그대로 옮겨 적어. 읽는 법(요미가나)을 직접 만들어 붙이지 마.
- 한자 옆에 작게 인쇄된 루비(후리가나)는 본문이 아니므로 적지 마. 예: 本気(ほんき)로 루비가 달려 있어도 → 本気
- 이어지는 점("……")은 무시해.`;

/** 한국어 번역 지침 (번역 공통) */
export const TRANSLATION_RULES = `# 번역 지침
- 직역을 피하고, 인물의 표정과 상황에 어울리는 자연스러운 한국어 구어체로 번역해.
- 캐릭터의 말투(반말/존댓말, 거친 말투, 특징적인 어미)를 일관되게 살려.
- 한국 정식 출판 만화·웹툰 수준의 문장으로 다듬어.
- 효과음(의성어·의태어)은 한국 만화에 어울리는 표현으로 바꿔. 예: ドキドキ → 두근두근
- 번역문에 [대사]·[효과음] 같은 분류 태그는 절대 넣지 마. (톤을 정할 때만 속으로 참고)
- 말줄임표는 원문의 점 개수와 상관없이 항상 점 2개(..)로만 적어. 예: 「そう……」 → 「그래..」`;

/**
 * 격자 번역 전용 세부 지침 (고정 구간 A에 들어감).
 *
 * 격자 요청은 한 권에 수십~수백 번 나가므로, 앞부분이 1,024토큰을 넘어야 OpenAI 프롬프트 캐시가 걸립니다.
 * (그보다 짧으면 매번 정가) 예전 고정 구간은 약 630토큰이라 단어장·노트가 적은 작품은 캐시가 전혀 안 걸렸음.
 * 그래서 번역에 실제로 도움이 되는 세부 지침으로 채워 넘깁니다 — 길어져도 캐시 단가로 계산되면 오히려 쌈.
 * translationPrompt.test.ts가 고정 구간 길이(o200k 기준)를 확인하니, 줄일 때는 테스트 기준도 함께 보세요.
 */
const GRID_STYLE_GUIDE = `# 세부 지침 (단어장·작품 노트가 있으면 그쪽이 우선)
## 호칭·경어
- 존댓말(です·ます)은 존댓말로, 반말은 반말로. 윗사람에게 반말하는 인물의 무례한 성격은 그대로 살려.
- さん → 이름 + 씨 / 님 (관계에 맞게). 様 → 님 (격식), 시대극에서는 문맥에 따라 나리·마님·전하 등.
- 君 → 대개 이름만 부르거나 "~군"(윗사람이 아랫사람에게). ちゃん → 이름만 부르거나 친근한 호격(~야/~아).
- 先輩 → 선배, 先生 → 선생님, 殿 → 님·공(시대극), 兄貴 → 형님, お兄ちゃん·お姉ちゃん → 말하는 사람에 따라 오빠·형·누나·언니.
- 같은 인물이 같은 상대를 부르는 호칭은 작품 내내 하나로 유지해.

## 시대극·고어체
- 〜でござる·〜じゃ·〜ぞ·〜ておる 같은 옛 말투는 한국 사극 말투(~하오, ~하게, ~느니라, ~소)로 옮겨.
- 拙者·某(それがし) → 소인·나, 御館様·お屋形様 → 주군·대감, 殿 → 주군(문맥상 주인을 부를 때).
- 옛 관직·제도·무기 이름은 한국에서 통용되는 표기가 있으면 그것을, 없으면 일본어 발음을 한글로 적어.

## 인명·지명·외래어
- 일본 인명·지명은 한자를 한국식 음으로 읽지 말고 일본어 발음을 한글로 적어. 예: 晴信 → 하루노부, 甲斐 → 가이.
- 널리 알려진 역사 인물·사건은 한국에서 통용되는 표기를 따라. 예: 武田信玄 → 다케다 신겐.
- 가타카나 외래어는 원래 단어의 한국어 표준 표기로. 예: コーヒー → 커피, チーム → 팀.

## 효과음·감탄사
- 효과음은 짧고 강하게. 예: ドン → 쾅, バン → 탕, ゴゴゴ → 우우웅, ザワザワ → 웅성웅성, シーン → 정적, ニヤ → 씨익, ガーン → 쿵.
- 감탄사는 한국어 감탄사로. 예: えっ → 어?, はっ → 헉, ちっ → 쳇, うむ → 음, よし → 좋아.

## 표기
- 말풍선 전체가 대사이므로 원문을 감싼 「」『』 괄호는 번역에 넣지 마.
- 느낌표·물음표는 원문의 느낌을 살리되 3개 이상 겹치지 않게. 물결(〜)은 ~로.
- 말풍선에 들어가야 하니 짧고 간결하게. 번역문 글자 수(공백·문장부호 제외)가 원문 글자 수의 1.3배를 넘지 않게 하고, 뜻이 같으면 더 짧은 표현을 골라. 예: 「本当に大丈夫なのか？」 → 「정말 괜찮은 거야?」
- 번역문이 공백 제외 12자를 넘어 말풍선에서 여러 줄로 나뉠 만하면, 한국어판 식자처럼 줄을 바꿔도 자연스러운 띄어쓰기 자리(의미 단위 사이)에 | 를 넣어. 앱이 그 자리를 우선해 줄을 나누고 | 는 화면에 보이지 않아.
  어절 중간·문장 맨 앞뒤에는 넣지 말고, 짧은 대사에는 넣지 마. 예: 「9동 3층 서쪽 통로 | 엘리베이터 부근입니다. | 들것 급히 요망!」, 「그렇다면 | 내가 직접 가겠소」`;

export interface PromptContextOptions {
  glossary?: Record<string, string>;
  /** (B) 작품 노트처럼 작품 단위로만 바뀌는 맥락 — 캐시가 걸리도록 앞쪽에 들어감 */
  context?: string;
  /** (C) 직전 대사·내 교정처럼 요청마다 바뀌는 맥락 — 캐시를 깨지 않도록 맨 뒤에 들어감 */
  recentContext?: string;
  /** 원문을 미리 아는 경우(텍스트 재번역 등). 주면 원문에 등장하는 단어장 항목만 넣어 토큰을 아낌 */
  sourceText?: string;
}

/** (B) 준고정 구간: 단어장 → 작품 노트 */
function stableContext({ glossary, context, sourceText }: PromptContextOptions): string {
  return `${buildGlossaryInstruction(glossary, sourceText)}${context ?? ''}`;
}

/** 품질 검사에서 걸린 칸만 다시 요청할 때 맨 뒤에 덧붙이는 안내 */
const RETRY_INSTRUCTION = `
# 재요청 안내 (중요)
이 칸들은 앞선 응답에서 번역문이 비어 있거나, 한국어로 번역되지 않고 일본어가 남아 있었어.
각 칸의 글자를 다시 정확히 읽고, ko에는 반드시 자연스러운 한국어만 적어.
정말로 글자가 없는 칸만 두 필드를 모두 빈 문자열("")로 둬.`;

/**
 * (A) 고정 구간. 이 문자열은 **모든 격자 요청에서 완전히 동일**해야 캐시가 걸립니다.
 * 응답 형태는 API 스키마(OpenAI json_schema / Gemini responseSchema)로 강제하므로
 * 여기서는 각 칸에 무엇을 담는지만 짧게 알려줍니다.
 */
const GRID_STATIC = `# 역할
너는 최고 수준의 일본 만화 번역가야. 원문을 정확히 읽고(OCR) 한국어로 번역해.

첨부한 이미지는 만화 페이지에서 대사가 있는 말풍선만 네모나게 잘라내어 바둑판(Grid) 형태로 이어 붙인 크롭 이미지야.
크롭 이미지의 각 칸(Cell) 왼쪽 위에는 빨간색 글씨로 고유 번호(예: #1, #2)가 적혀 있어.
이미지가 여러 장이면 칸 번호는 다음 장으로 이어져. (예: 첫 장 #1~#12, 둘째 장 #13~)

${READING_RULES}

${TRANSLATION_RULES}

${GRID_STYLE_GUIDE}

# 출력
칸마다 객체 하나씩: id = 칸에 적힌 빨간 번호, jp = 일본어 원문, ko = 한국어 번역.
글자가 없는 칸은 jp·ko를 모두 빈 문자열("")로 둬.
unsure = 글자가 너무 작거나 흐리거나 잘려서 원문을 확신하지 못한 칸 번호 목록. 확신하면 빈 배열([])로 두고, 정말 애매할 때만 넣어. (그 칸은 고해상도로 다시 읽음)`;

export interface GridPromptOptions extends PromptContextOptions {
  /** 격자 이미지의 칸 수 */
  expectedCells: number;
  /** 여러 페이지를 한 격자에 묶었을 때 페이지별 칸 수 (예: [6, 5] = 1~6번은 첫 페이지, 7~11번은 다음 페이지) */
  pageCellCounts?: number[];
  /** 얼굴 위치로 추정한 화자 힌트 (speakerHints.buildSpeakerHint) */
  speakerHint?: string;
  /** 말풍선 크기로 잰 칸별 글자 수 한도 (charBudget.buildLengthHint) */
  lengthHint?: string;
  /** 품질 검사에 걸린 칸을 다시 보내는 요청이면 true */
  retry?: boolean;
  /** [실험] 격자 뒤에 붙인 장면 이미지(페이지 전체 축소본) 수 */
  sceneCount?: number;
}

/**
 * 프롬프트를 캐시 경계에서 나눈 두 부분.
 * - stable: 고정 + 준고정 구간 (지침·단어장·작품 노트) — OpenAI에는 developer 메시지로 보내고 끝에 캐시 지점을 찍음
 * - volatile: 매번 바뀌는 구간 (직전 대사·페이지 구분·칸 수 등) — user 메시지로, 캐시에 쓰지 않음
 * 한 문자열로 합치면(joinPromptParts) 예전과 글자 하나까지 같은 프롬프트가 됨 (Gemini는 합친 것을 씀)
 */
export interface PromptParts {
  stable: string;
  volatile: string;
}

export const joinPromptParts = ({ stable, volatile }: PromptParts) => (volatile ? `${stable}\n${volatile}` : stable);

/** 말풍선 격자 이미지를 읽고 번역하도록 요청하는 프롬프트 */
export function buildGridPrompt(options: GridPromptOptions): string {
  return joinPromptParts(buildGridPromptParts(options));
}

export function buildGridPromptParts(options: GridPromptOptions): PromptParts {
  const { expectedCells, pageCellCounts, speakerHint = '', lengthHint = '', recentContext, retry, sceneCount = 0, ...contextOptions } = options;

  // (C) 요청마다 바뀌는 것들 — 반드시 맨 뒤
  const volatile: string[] = [];

  // [실험] 장면 이미지: 고정 구간(A)에 넣으면 끄고 켤 때마다 캐시가 깨지므로 여기에 둠
  if (sceneCount > 0) {
    volatile.push(`# 장면 이미지\n격자 뒤에 붙은 작은 이미지 ${sceneCount}장은 페이지 전체를 줄인 것이야(페이지 순서대로). 빨간 동그라미 숫자는 그 자리에 있는 말풍선의 격자 칸 번호야. 여기서 글자는 읽지 말고, 번호마다 말풍선 꼬리와 가까운 인물을 보고 누가 누구에게 말하는지, 표정과 상황이 어떤지를 파악해 그 번호 대사의 말투와 호칭을 정하는 데만 참고해. 누구 대사인지 분명하지 않으면 추측하지 말고 앞뒤 대사를 따라.`);
  }

  // 여러 페이지를 묶어 보낼 때, 어디서 페이지가 넘어가는지 알려주면 장면 전환을 이해하고 말투를 이어감
  if (pageCellCounts && pageCellCounts.length > 1) {
    let start = 1;
    const ranges = pageCellCounts.map((count, i) => {
      const end = start + count - 1;
      const label = count === 0 ? '(대사 없음)' : `${start}~${end}번`;
      start = end + 1;
      return `${i + 1}번째 페이지: ${label}`;
    });
    volatile.push(`이 격자에는 연속된 ${pageCellCounts.length}개 페이지의 대사가 읽는 순서대로 들어 있어. (${ranges.join(' / ')})\n같은 장면이 이어지니 말투와 호칭을 페이지가 넘어가도 일관되게 유지해.`);
  }
  if (speakerHint.trim()) volatile.push(speakerHint.trim());
  if (lengthHint.trim()) volatile.push(lengthHint.trim());
  if (recentContext?.trim()) volatile.push(recentContext.trim());
  if (retry) volatile.push(RETRY_INSTRUCTION.trim());
  volatile.push(`1번부터 ${expectedCells}번까지 빠짐없이, 정확히 ${expectedCells}개를 순서대로 출력해.`);

  return { stable: `${GRID_STATIC}\n${stableContext(contextOptions)}`, volatile: volatile.join('\n\n') };
}

/** (A) 고정 구간 — 말풍선을 찾지 못해 페이지 전체를 읽어야 할 때 */
const FULL_PAGE_STATIC = `# 역할
너는 최고 수준의 일본 만화 번역가야. 첨부한 만화 페이지에서 글자가 있는 모든 영역을 찾아 원문을 읽고(OCR) 한국어로 번역해.

${READING_RULES}

${TRANSLATION_RULES}

# 읽는 순서 (일본 만화: 우→좌, 상→하)
- 컷(Panel) 순서: [오른쪽 위 → 왼쪽 위 → 오른쪽 아래 → 왼쪽 아래]
- 같은 컷 안에서는 [우측 상단 말풍선 → 좌측·하단 말풍선] 순서
- 목차 등에 나오는 반복되는 점("……")은 인식·번역하지 마.

# 출력
글자 영역마다 객체 하나씩: box = 영역 좌표 [ymin, xmin, ymax, xmax] (페이지 왼쪽 위 0, 오른쪽 아래 1000 기준 정수), jp = 일본어 원문, ko = 한국어 번역.`;

/** 말풍선을 찾지 못해 페이지 전체를 읽어야 할 때 쓰는 프롬프트 (좌표까지 모델이 찍어야 함) */
export function buildFullPagePrompt(options: PromptContextOptions = {}): string {
  return joinPromptParts(buildFullPagePromptParts(options));
}

export function buildFullPagePromptParts(options: PromptContextOptions = {}): PromptParts {
  const { recentContext, ...contextOptions } = options;
  return { stable: `${FULL_PAGE_STATIC}\n${stableContext(contextOptions)}`, volatile: recentContext?.trim() ?? '' };
}

/** (A) 고정 구간 — 한 문장 재번역 */
const RETRANSLATE_STATIC = `# 역할
너는 최고 수준의 일본 만화 번역가야. 아래 일본어 대사 한 줄을 한국어로 번역해.

${TRANSLATION_RULES}`;

/** 한 문장만 다시 번역할 때 쓰는 프롬프트 */
export function buildRetranslatePrompt(originalText: string, options: PromptContextOptions = {}): string {
  const { recentContext, ...contextOptions } = options;
  const tail = recentContext?.trim() ? `${recentContext.trim()}\n\n` : '';
  return `${RETRANSLATE_STATIC}
${stableContext({ ...contextOptions, sourceText: originalText })}
${tail}# 원문
${originalText}

번역문만 출력해. 따옴표·JSON·설명은 넣지 마.`;
}

/** (A) 고정 구간 — 말풍선에 안 들어가는 번역문 줄이기 */
const SHORTEN_STATIC = `# 역할
너는 최고 수준의 일본 만화 번역가야. 아래 한국어 번역문이 말풍선에 다 들어가지 않아서, 더 짧게 다듬어야 해.

${TRANSLATION_RULES}
- 뜻과 인물의 말투(반말/존댓말·어미)는 그대로 유지하고, 군더더기 표현·반복·불필요한 접속어부터 줄여.
- 대사의 핵심 정보(누가·무엇을·감정)는 빼지 마.`;

/** 말풍선에 들어가지 않는 번역문을 뜻·말투는 살리고 글자 수만 줄이도록 요청하는 프롬프트 */
export function buildShortenPrompt(originalText: string, currentTranslation: string, maxChars: number, options: PromptContextOptions = {}): string {
  const { recentContext, ...contextOptions } = options;
  const tail = recentContext?.trim() ? `${recentContext.trim()}\n\n` : '';
  return `${SHORTEN_STATIC}
${stableContext({ ...contextOptions, sourceText: originalText })}
${tail}# 원문
${originalText}

# 지금 번역문 (${Array.from(currentTranslation).length}자)
${currentTranslation}

공백을 포함해 ${maxChars}자 이내로 줄인 번역문만 출력해. 따옴표·설명은 넣지 마.`;
}

/**
 * 작품 노트(말투·호칭 기억)를 정리하면서, 단어장에 올릴 만한 고유명사 후보도 함께 받는 프롬프트.
 * 요청 하나로 두 가지를 얻어 추가 요청을 만들지 않음.
 */
export function buildWorkNotesPrompt(
  pairs: { original: string; translated: string }[],
  previousNotes?: string,
  correctionSection = '',
  existingGlossary: string[] = [],
  previousCharacters: CharacterVoice[] = [],
): string {
  const known = existingGlossary.slice(0, 60);
  return `너는 만화 번역 감수자야. 아래는 같은 작품에서 번역한 대사들이야. 세 가지를 만들어.

# 1) 작품 노트 (notes)
다음 페이지를 번역할 때 말투와 표기를 일관되게 유지할 수 있도록 한국어로 정리해.
- 300자 이내, 불릿(-) 목록으로만 작성.
- 항목: 반복되는 고유명사의 한국어 표기, 작품 전반의 톤, 인물 관계나 상황처럼 표에 담기 어려운 것. 인물별 말투·호칭은 여기 적지 말고 아래 characters에 적어.
- 대사에서 확인되는 내용만 적어. 추측은 적지 마.

# 2) 인물별 말투표 (characters)
이름으로(모르면 주인공·스승처럼 역할로) 구분할 수 있는 인물만 한 명에 한 줄씩, 최대 ${MAX_CHARACTERS}명.
- name = 번역에서 쓴 한국어 이름. speech = 말투(반말/존댓말, 거친지 정중한지, 특징적인 어미. 상대에 따라 다르면 그것도), 40자 이내. calls = 누구를 뭐라고 부르는지, "상대→호칭"을 쉼표로 이어서. 모르면 빈 문자열.
- 대사에서 확인되는 것만. 누구 말인지 분명하지 않은 대사로 말투를 짐작하지 마.

# 3) 단어장 후보 (glossary)
번역이 흔들리면 안 되는 고유명사(인물 이름·별명, 지명, 조직, 기술·필살기 이름, 작품 고유 용어)만 골라.
- 되풀이해 나오는 것만 (기존 노트에 나온 이름이 대사에 다시 나오면 포함). 일반 단어·감탄사·조사는 넣지 마.
- original은 요미가나 괄호 없이 원문 표기 그대로, translated는 지금까지 번역에서 쓴 한국어 표기.
- 최대 10개. 없으면 빈 배열.
${known.length ? `- 이미 단어장에 있는 원문은 제외: ${known.join(', ')}\n` : ''}${previousNotes?.trim() ? `\n# 기존 노트 (아래 대사를 반영해 갱신해. 아래 대사에 안 나온 표기도 지우지 말고 유지하고, 300자를 넘으면 덜 중요한 것부터 줄여. 인물별 말투·호칭이 적혀 있으면 characters로 옮겨)\n${previousNotes.trim()}\n` : ''}${previousCharacters.length ? `\n# 지금 말투표 (아래 대사로 새로 확인된 것만 고쳐서, 이름 표기는 그대로 써서 돌려줘. "(고정)" 줄은 사용자가 정한 것이니 바꾸지 마)\n${voiceRows(previousCharacters)}\n` : ''}${correctionSection ? `\n# ${correctionSection.replace(/^## /, '')}\n(사용자가 고친 방향에서 말투·호칭·표기 규칙을 읽어내 노트와 말투표에 반영해)\n` : ''}
# 반영할 대사 (원문 → 번역)
${pairs.map(p => `- ${p.original || '(원문 없음)'} → ${p.translated}`).join('\n')}`;
}

/** 다듬기(감수) 패스에 보내는 한 줄 */
export interface PolishLine {
  /** 이번 요청 안에서의 줄 번호 (1부터) */
  i: number;
  /** 1부터 시작하는 쪽 번호 */
  page: number;
  jp: string;
  ko: string;
}

/** (A) 고정 구간 — 다듬기(감수) 패스 */
const POLISH_STATIC = `# 역할
너는 일본 만화 번역 감수자야. 아래는 같은 작품의 연속된 페이지 대사를 이미 한국어로 번역한 목록이야.
페이지를 하나씩 따로 번역해서 흐름이 어긋난 곳이 있을 수 있어. 전체를 이어 읽고 꼭 필요한 줄만 고쳐.

# 고칠 것
- 같은 인물의 말투(반말/존댓말, 특징적인 어미)가 줄마다 흔들리면 맞춰.
- 인물 사이의 호칭, 고유명사 표기가 서로 다르면 하나로 맞춰. 단어장이 있으면 단어장 표기를 따라.
- 원문과 뜻이 명백히 다른 오역, 어색한 직역투는 자연스러운 한국어 구어체로.

# 지킬 것
- 괜찮은 줄은 절대 건드리지 마. 취향 차이만으로 바꾸지 마.
- 말풍선에 들어가야 하니 원래 번역보다 눈에 띄게 길게 만들지 마.
- 말줄임표는 원문의 점 개수와 상관없이 점 2개(..)로만 적어.

# 출력
changes = 고친 줄만: i = 줄 번호, ko = 고친 번역, why = 고친 이유 (15자 이내, 예: "호칭 통일", "말투 반말로"). 고칠 게 없으면 빈 배열.`;

/** 번역이 끝난 대사 목록을 텍스트만으로 한 번 더 감수하는 프롬프트 (이미지 없음) */
export function buildPolishPrompt(lines: PolishLine[], options: PromptContextOptions = {}): string {
  return joinPromptParts(buildPolishPromptParts(lines, options));
}

export function buildPolishPromptParts(lines: PolishLine[], options: PromptContextOptions = {}): PromptParts {
  const { recentContext, ...contextOptions } = options;
  const sourceText = lines.map(line => line.jp).join('\n');
  const tail = recentContext?.trim() ? `${recentContext.trim()}\n\n` : '';
  const body = lines.map(line => `${line.i} | ${line.page}쪽 | ${line.jp || '(원문 없음)'} → ${line.ko}`).join('\n');
  return {
    stable: `${POLISH_STATIC}\n${stableContext({ ...contextOptions, sourceText })}`,
    volatile: `${tail}# 대사 (줄 번호 | 쪽 | 원문 → 번역)\n${body}`,
  };
}
