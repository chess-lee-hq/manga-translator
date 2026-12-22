import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from './testing/memoryStorage';

vi.stubGlobal('localStorage', new MemoryStorage());
import { allowMoreToday, getBudgetStatus, saveDailyLimit } from './budget';
import { getTodayUsage, recordUsage, resetUsageTotals, saveModelPrices, type ModelPrice } from './usageLog';

/** 단가 $1/1M이므로 100만 토큰 = $1 */
const spend = (dollars: number, model = 'm', variant?: string) =>
  recordUsage({ provider: 'openai', model, variant, label: '', inputTokens: dollars * 1_000_000, outputTokens: 0 });

describe('하루 사용 금액 한도', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 22, 10));
    localStorage.clear();
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    saveModelPrices({ m: { input: 1, output: 1 } });
  });
  afterEach(() => vi.useRealTimers());

  it('한도를 정하지 않으면 아무리 써도 멈추지 않는다', () => {
    spend(100);
    expect(getBudgetStatus()).toMatchObject({ limit: null, exceeded: false, spent: 100 });
  });

  it('한도에 닿으면 멈추고, 요청 방식(장면)이 달라도 같은 단가로 합친다', () => {
    saveDailyLimit(2);
    spend(1);
    expect(getBudgetStatus().exceeded).toBe(false);
    spend(1, 'm', '장면');
    expect(getBudgetStatus()).toMatchObject({ exceeded: true, spent: 2, allowance: 2 });
  });

  it('사용량 창의 세션 초기화로는 오늘 쓴 금액이 지워지지 않는다', () => {
    spend(1);
    resetUsageTotals();
    expect(getBudgetStatus().spent).toBe(1);
  });

  it('오늘만 더 쓰기는 지금부터 한도만큼, 다음 날에는 다시 처음부터', () => {
    saveDailyLimit(2);
    spend(3);
    allowMoreToday();
    expect(getBudgetStatus()).toMatchObject({ exceeded: false, allowance: 5 });
    spend(2);
    expect(getBudgetStatus().exceeded).toBe(true);

    vi.setSystemTime(new Date(2026, 11, 23, 0, 1));
    expect(getTodayUsage()).toEqual({});
    expect(getBudgetStatus()).toMatchObject({ exceeded: false, allowance: 2, spent: 0 });
  });

  it('단가가 없거나 넣다 만 모델은 0원으로 치지 않고 따로 알려 준다', () => {
    saveDailyLimit(1);
    saveModelPrices({ half: { input: 1, output: NaN } as ModelPrice });
    spend(5, 'none');
    spend(5, 'half');
    expect(getBudgetStatus()).toMatchObject({ spent: 0, exceeded: false, unpriced: ['none', 'half'] });
  });
});
