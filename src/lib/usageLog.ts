/**
 * API 토큰 사용량을 모읍니다. (헤더의 "사용량" 창과 콘솔 `[tokens]` 로그에 표시)
 * 브라우저 콘솔에서 `__mangaTokenUsage` 로 이번 세션 누적치를 바로 볼 수 있습니다.
 *
 * - cachedInputTokens: 프롬프트 앞부분이 이전 요청과 같아서 싸게 계산된 입력 토큰
 *   (프롬프트를 고정 → 준고정 → 매번 바뀜 순으로 배치한 효과가 여기에 드러남. translationPrompt.ts 참고)
 * - reasoningTokens: 출력 토큰 중 모델이 답을 내기 전에 속으로 생각하는 데 쓴 토큰 (OpenAI 추론·Gemini thinking).
 *   원문 읽기·번역은 깊은 추론이 거의 필요 없어, 이 비중이 크면 "추론 줄이기"로 비용을 크게 줄일 수 있음
 *
 * 이번 세션 합계(메모리)와 작품별 누적(localStorage)을 모델별로 함께 쌓습니다.
 */
export type UsageProvider = 'gemini' | 'openai';

export interface UsageTotals {
  calls: number;
  inputTokens: number;
  /** inputTokens 중 캐시가 걸려 할인된 분량 */
  cachedInputTokens: number;
  /** 추론 토큰 포함 */
  outputTokens: number;
  /** outputTokens 중 추론(생각)에 쓴 분량 */
  reasoningTokens: number;
  /** inputTokens 중 캐시에 새로 쓴 분량 (GPT-5.6 이후: 1.25배 단가) */
  cacheWriteTokens?: number;
}

export interface UsageRecord {
  provider: UsageProvider;
  model: string;
  /** 로그에 표시할 요청 이름 (격자 번역, 재요청 등) */
  label: string;
  /**
   * 같은 모델이라도 따로 집계할 요청 방식 (예: "장면" = 장면 이미지를 함께 보낸 요청).
   * 사용량 창에 "모델 · 방식" 줄로 나뉘어 켰을 때와 껐을 때 토큰을 비교할 수 있음
   */
  variant?: string;
  inputTokens: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  outputTokens: number;
  reasoningTokens?: number;
}

const WORK_USAGE_PREFIX = 'manga-usage-work-';
/** 오늘 쓴 양 { day, byModel } — 하루 사용 금액 한도(lib/budget.ts)용. 새로고침하거나 작품을 바꿔도 이어짐 */
const DAY_USAGE_KEY = 'manga-usage-day';

const emptyUsage = (): UsageTotals => ({ calls: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, reasoningTokens: 0 });

const byProvider: Record<UsageProvider, UsageTotals> = { gemini: emptyUsage(), openai: emptyUsage() };
let sessionByModel: Record<string, UsageTotals> = {};
/** 지금 열린 작품 (작품별 누적을 어디에 쌓을지). App이 작품이 바뀔 때 알려 줌 */
let currentWorkKey: string | null = null;
const listeners = new Set<() => void>();
/** useSyncExternalStore가 바뀐 줄 알 수 있도록 기록할 때마다 올림 */
let version = 0;

function add(target: UsageTotals, record: UsageRecord) {
  target.calls += 1;
  target.inputTokens += record.inputTokens;
  target.cachedInputTokens += record.cachedInputTokens ?? 0;
  target.cacheWriteTokens = (target.cacheWriteTokens ?? 0) + (record.cacheWriteTokens ?? 0);
  target.outputTokens += record.outputTokens;
  target.reasoningTokens += record.reasoningTokens ?? 0;
}

function readWorkUsage(workKey: string): Record<string, UsageTotals> {
  try {
    const parsed = JSON.parse(localStorage.getItem(`${WORK_USAGE_PREFIX}${workKey}`) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** 이 컴퓨터 시각 기준 날짜 */
export function localDay(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** 오늘 이 브라우저에서 쓴 양 (모델별) */
export function getTodayUsage(): Record<string, UsageTotals> {
  try {
    const parsed = JSON.parse(localStorage.getItem(DAY_USAGE_KEY) || '{}');
    return parsed?.day === localDay() && parsed.byModel && typeof parsed.byModel === 'object' ? parsed.byModel : {};
  } catch {
    return {};
  }
}

function notify() {
  version++;
  listeners.forEach(listener => listener());
}

/** 사용량 창의 줄 이름 → 단가를 찾을 모델 이름 */
export const VARIANT_SEPARATOR = ' · ';
export const baseModelOf = (usageKey: string) => usageKey.split(VARIANT_SEPARATOR)[0];

export function recordUsage(record: UsageRecord) {
  const { provider, model, label } = record;
  const key = record.variant ? `${model}${VARIANT_SEPARATOR}${record.variant}` : model;
  add(byProvider[provider], record);
  add((sessionByModel[key] ??= emptyUsage()), record);

  if (currentWorkKey) {
    const work = readWorkUsage(currentWorkKey);
    add((work[key] = { ...emptyUsage(), ...work[key] }), record);
    try {
      localStorage.setItem(`${WORK_USAGE_PREFIX}${currentWorkKey}`, JSON.stringify(work));
    } catch {
      // 저장 공간이 부족해도 번역은 계속되어야 하므로 사용량 누적만 건너뜀
    }
  }

  const today = getTodayUsage();
  add((today[key] = { ...emptyUsage(), ...today[key] }), record);
  try {
    localStorage.setItem(DAY_USAGE_KEY, JSON.stringify({ day: localDay(), byModel: today }));
  } catch {
    // 저장 공간이 부족하면 하루 합계도 건너뜀
  }

  const total = byProvider[provider];
  const cached = (record.cachedInputTokens ? ` (캐시 ${record.cachedInputTokens})` : '')
    + (record.cacheWriteTokens ? ` (캐시 쓰기 ${record.cacheWriteTokens})` : '');
  const reasoning = record.reasoningTokens ? ` (추론 ${record.reasoningTokens})` : '';
  console.debug(
    `[tokens] ${provider} · ${key} · ${label} — 입력 ${record.inputTokens}${cached} / 출력 ${record.outputTokens}${reasoning}`
    + ` (누적 ${total.calls}회, 입력 ${total.inputTokens} / 캐시 ${total.cachedInputTokens} / 출력 ${total.outputTokens} / 추론 ${total.reasoningTokens})`,
  );
  notify();
}

/** 모델별 합계 — session: 앱을 연 뒤부터 / work: 지금 작품에서 지금까지 */
export function getUsageByModel(scope: 'session' | 'work'): Record<string, UsageTotals> {
  if (scope === 'session') return structuredClone(sessionByModel);
  return currentWorkKey ? readWorkUsage(currentWorkKey) : {};
}

export function setUsageWork(workKey: string | null) {
  if (currentWorkKey === workKey) return;
  currentWorkKey = workKey;
  notify();
}

export function resetUsageTotals() {
  byProvider.gemini = emptyUsage();
  byProvider.openai = emptyUsage();
  sessionByModel = {};
  notify();
}

export function clearWorkUsage(workKey: string) {
  try {
    localStorage.removeItem(`${WORK_USAGE_PREFIX}${workKey}`);
  } catch {
    // 지울 게 없음
  }
  notify();
}

export function subscribeUsage(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getUsageVersion = () => version;
/** 한도·단가처럼 금액 계산에 쓰는 값이 바뀌었을 때 */
export const notifyUsage = notify;

export function sumUsage(totals: Record<string, UsageTotals>): UsageTotals {
  return Object.values(totals).reduce((sum, t) => ({
    calls: sum.calls + (t.calls ?? 0),
    inputTokens: sum.inputTokens + (t.inputTokens ?? 0),
    cachedInputTokens: sum.cachedInputTokens + (t.cachedInputTokens ?? 0),
    outputTokens: sum.outputTokens + (t.outputTokens ?? 0),
    reasoningTokens: sum.reasoningTokens + (t.reasoningTokens ?? 0),
    cacheWriteTokens: (sum.cacheWriteTokens ?? 0) + (t.cacheWriteTokens ?? 0),
  }), emptyUsage());
}

/** 모델 단가 (미국 달러 / 100만 토큰). 모델마다 달라 사용자가 직접 넣음 */
export interface ModelPrice {
  input: number;
  /** 캐시된 입력 단가. 비우면 입력 단가로 계산 */
  cachedInput?: number;
  /** 캐시에 새로 쓰는 입력 단가 (GPT-5.6 이후는 입력의 1.25배). 비우면 입력 단가로 계산 */
  cacheWrite?: number;
  output: number;
}

const PRICES_KEY = 'manga-model-prices';
/** 같은 가격으로 이름만 바뀐 모델 (예전 이름에 넣어 둔 단가를 이어 씀) */
const MODEL_RENAMES: [string, string][] = [['gpt-6.1-sol', 'gpt-6.2-sol']];

export function loadModelPrices(): Record<string, ModelPrice> {
  try {
    const parsed = JSON.parse(localStorage.getItem(PRICES_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    // 6.1 Sol → 6.2 Sol (2026-11-17, 가격 같음): 입력해 둔 단가를 새 모델 이름에도 그대로
    for (const [from, to] of MODEL_RENAMES) if (parsed[from] && !parsed[to]) parsed[to] = parsed[from];
    return parsed;
  } catch {
    return {};
  }
}

export function saveModelPrices(prices: Record<string, ModelPrice>) {
  try {
    localStorage.setItem(PRICES_KEY, JSON.stringify(prices));
  } catch {
    // 저장 못 해도 이번 화면에서는 계산됨
  }
  notify();
}

/** 예상 비용(달러). 단가가 없으면 null */
export function estimateCost(totals: UsageTotals, price: ModelPrice | undefined): number | null {
  // 입력·출력 중 하나만 넣다 만 단가(저장하면 null이 됨)를 0원으로 계산하지 않도록 숫자인지까지 확인
  const isPrice = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  if (!price || !isPrice(price.input) || !isPrice(price.output)) return null;
  const cached = Math.min(totals.cachedInputTokens, totals.inputTokens);
  const written = Math.min(totals.cacheWriteTokens ?? 0, totals.inputTokens - cached);
  const fresh = totals.inputTokens - cached - written;
  return (fresh * price.input + cached * (price.cachedInput ?? price.input) + written * (price.cacheWrite ?? price.input)
    + totals.outputTokens * price.output) / 1_000_000;
}

if (typeof window !== 'undefined') {
  (window as unknown as { __mangaTokenUsage: unknown }).__mangaTokenUsage = byProvider;
}

/** 12345 → "12.3k" */
export function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${Math.round(value / 1000)}k`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}
