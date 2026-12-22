import { baseModelOf, estimateCost, getTodayUsage, loadModelPrices, localDay, notifyUsage } from './usageLog';

/**
 * 하루 사용 금액 한도. 오늘 쓴 금액(예상)이 한도에 닿으면 자동으로 나가는 요청(자동 번역·노트 자동 갱신)만 멈춥니다.
 * 직접 누른 번역은 막지 않습니다. 금액은 사용량 창에 단가를 넣은 모델만 계산할 수 있습니다.
 */
const LIMIT_KEY = 'manga-daily-budget';
/** 오늘만 더 쓰기로 한 금액 { day, extra } */
const EXTRA_KEY = 'manga-daily-budget-extra';

export function loadDailyLimit(): number | null {
  const value = Number(localStorage.getItem(LIMIT_KEY));
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function saveDailyLimit(limit: number | null) {
  try {
    if (limit && limit > 0) localStorage.setItem(LIMIT_KEY, String(limit));
    else localStorage.removeItem(LIMIT_KEY);
    localStorage.removeItem(EXTRA_KEY);
  } catch (error) {
    console.warn('사용 금액 한도 저장 실패:', error);
  }
  notifyUsage();
}

function loadExtra(): number {
  try {
    const saved = JSON.parse(localStorage.getItem(EXTRA_KEY) || '{}');
    return saved?.day === localDay() && saved.extra > 0 ? saved.extra : 0;
  } catch {
    return 0;
  }
}

export interface BudgetStatus {
  /** 하루 한도 (달러). null이면 한도 없음 */
  limit: number | null;
  /** 오늘 쓸 수 있는 금액 (한도 + 오늘만 더 쓰기로 한 금액) */
  allowance: number;
  /** 오늘 쓴 금액 (단가를 아는 모델만) */
  spent: number;
  exceeded: boolean;
  /** 오늘 썼지만 단가가 없어 금액에 들어가지 않은 모델 */
  unpriced: string[];
}

export function getBudgetStatus(): BudgetStatus {
  const prices = loadModelPrices();
  let spent = 0;
  const unpriced = new Set<string>();
  for (const [key, totals] of Object.entries(getTodayUsage())) {
    const cost = estimateCost(totals, prices[baseModelOf(key)]);
    if (cost === null) unpriced.add(baseModelOf(key));
    else spent += cost;
  }
  const limit = loadDailyLimit();
  const allowance = limit === null ? 0 : limit + loadExtra();
  return { limit, allowance, spent, exceeded: limit !== null && spent >= allowance, unpriced: [...unpriced] };
}

/** 오늘만 한도만큼 더 쓰기 (지금까지 쓴 금액에서부터 한도만큼) */
export function allowMoreToday() {
  const { limit, spent } = getBudgetStatus();
  if (limit === null) return;
  try {
    localStorage.setItem(EXTRA_KEY, JSON.stringify({ day: localDay(), extra: spent }));
  } catch (error) {
    console.warn('사용 금액 한도 저장 실패:', error);
  }
  notifyUsage();
}

export const formatDollars = (value: number) => `$${value.toFixed(value < 1 ? 3 : 2)}`;
