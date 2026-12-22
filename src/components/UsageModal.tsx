import { useState } from 'react';
import { BarChart3, RotateCcw, X } from 'lucide-react';
import {
  baseModelOf, clearWorkUsage, estimateCost, formatTokens, getUsageByModel, loadModelPrices, resetUsageTotals, saveModelPrices, sumUsage,
  type ModelPrice, type UsageTotals,
} from '../lib/usageLog';
import { formatDollars, getBudgetStatus, saveDailyLimit } from '../lib/budget';
import { useUsageVersion } from '../hooks/useUsageVersion';
import { isReduceReasoningEnabled, listReasoningUnsupportedModels, setReduceReasoning } from '../lib/requestTuning';

const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** 추론 토큰이 출력의 이 비율을 넘으면 "추론 줄이기"를 권함 */
const REASONING_WARN_RATIO = 0.3;

interface UsageModalProps {
  workKey: string;
  workTitle: string;
  /** 지금 1차 번역을 맡은 모델 (단가가 없으면 한도를 지킬 수 없다고 알려 줌) */
  mainModel: string;
  onClose: () => void;
}

/**
 * 토큰 사용량 창: 이번 세션 / 이 작품 누적을 모델별로 보여주고, 단가를 넣으면 예상 비용도 계산합니다.
 * 추론(생각) 토큰 비중이 크면 "추론 줄이기"를 켤 수 있습니다.
 */
export function UsageModal({ workKey, workTitle, mainModel, onClose }: UsageModalProps) {
  useUsageVersion();
  const [scope, setScope] = useState<'session' | 'work'>('session');
  const [prices, setPrices] = useState<Record<string, ModelPrice>>(loadModelPrices);
  const [reduceReasoning, setReduceReasoningState] = useState(isReduceReasoningEnabled);

  const budget = getBudgetStatus();
  const [limitText, setLimitText] = useState(() => (budget.limit === null ? '' : String(budget.limit)));
  const hasPrice = (model: string) => estimateCost(sumUsage({}), prices[model]) !== null;
  /** 한도 계산에 필요한데 단가가 없는 모델 */
  const unpriced = [...new Set([mainModel, ...budget.unpriced])].filter(model => !hasPrice(model));
  // 단가를 치는 도중 입력칸이 사라지지 않도록, 창을 열 때 단가가 없던 모델은 닫을 때까지 보여 줌
  const [unpricedAtOpen] = useState(unpriced);
  const priceRows = [...new Set([...unpricedAtOpen, ...unpriced])];

  const byModel = getUsageByModel(scope);
  const models = Object.keys(byModel).sort();
  const total = sumUsage(byModel);
  const unsupported = listReasoningUnsupportedModels();
  const reasoningHeavy = total.outputTokens > 0 && total.reasoningTokens / total.outputTokens >= REASONING_WARN_RATIO;

  // "모델 · 방식" 줄도 단가는 모델 단가를 씀
  const costs = models.map(model => estimateCost(byModel[model], prices[baseModelOf(model)]));
  const knownCost = costs.filter((c): c is number => c !== null).reduce((sum, c) => sum + c, 0);
  const missingPrice = costs.some(c => c === null);

  const updatePrice = (model: string, field: keyof ModelPrice, raw: string) => {
    const value = raw.trim() === '' ? undefined : Number(raw);
    const current: ModelPrice = prices[model] ?? { input: NaN, output: NaN };
    const nextPrice = { ...current, [field]: value === undefined ? (field === 'cachedInput' || field === 'cacheWrite' ? undefined : NaN) : value };
    const next = { ...prices, [model]: nextPrice };
    setPrices(next);
    saveModelPrices(next);
  };

  const toggleReduceReasoning = () => {
    setReduceReasoning(!reduceReasoning);
    setReduceReasoningState(!reduceReasoning);
  };

  const reset = () => {
    if (scope === 'session') resetUsageTotals();
    else if (confirm(`「${workTitle}」의 누적 사용량 기록을 지울까요? (번역 기록은 그대로입니다)`)) clearWorkUsage(workKey);
  };

  const priceInput = (model: string, field: keyof ModelPrice, placeholder: string) => {
    const value = prices[model]?.[field];
    return (
      <input
        type="number"
        min="0"
        step="0.01"
        placeholder={placeholder}
        defaultValue={value !== undefined && Number.isFinite(value) ? value : ''}
        onChange={e => updatePrice(model, field, e.target.value)}
        className="w-14 px-1 py-0.5 border border-gray-200 rounded text-right text-xs"
      />
    );
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full p-6 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2 text-sky-600">
            <BarChart3 size={22} />
            <h3 className="text-lg font-bold text-gray-800">토큰 사용량</h3>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" title="닫기">
            <X size={22} />
          </button>
        </div>

        <div className="flex items-center justify-between mb-3">
          <div className="flex bg-gray-100 p-0.5 rounded-md border border-gray-200">
            {([['session', '이번 세션'], ['work', `이 작품 누적 「${workTitle}」`]] as const).map(([value, label]) => (
              <button
                key={value}
                onClick={() => setScope(value)}
                className={`px-3 py-1 rounded text-xs font-medium max-w-xs truncate ${scope === value ? 'bg-white text-sky-700 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button onClick={reset} disabled={models.length === 0} className="flex items-center gap-1 text-xs text-gray-500 hover:text-red-600 disabled:opacity-40">
            <RotateCcw size={12} /> 초기화
          </button>
        </div>

        {models.length === 0 ? (
          <p className="text-sm text-gray-500 py-8 text-center">아직 기록된 요청이 없습니다.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-gray-500 border-b">
                  <th className="text-left py-1.5 font-medium">모델</th>
                  <th className="text-right font-medium">요청</th>
                  <th className="text-right font-medium">입력</th>
                  <th className="text-right font-medium" title="입력 중 캐시에서 읽어 할인된 비율 (높을수록 좋음)">캐시</th>
                  <th className="text-right font-medium" title="입력 중 캐시에 새로 쓴 비율 (GPT-5.6 이후 1.25배 단가 — 같은 작품을 이어 읽으면 낮아져야 정상)">쓰기</th>
                  <th className="text-right font-medium" title="추론(생각) 토큰 포함">출력</th>
                  <th className="text-right font-medium" title="출력 중 추론(생각)에 쓴 비율">추론</th>
                  <th className="text-right font-medium pl-3" title="100만 토큰당 달러: 입력 / 캐시 읽기(비우면 입력 단가) / 캐시 쓰기(비우면 입력 단가) / 출력">단가 $/1M (입력·캐시·쓰기·출력)</th>
                  <th className="text-right font-medium pl-2">예상 비용</th>
                </tr>
              </thead>
              <tbody>
                {models.map((model, i) => (
                  <UsageRow key={model} model={model} totals={byModel[model]} cost={costs[i]}>
                    {baseModelOf(model) === model ? (
                      <>
                        {priceInput(model, 'input', '입력')}
                        {priceInput(model, 'cachedInput', '캐시')}
                        {priceInput(model, 'cacheWrite', '쓰기')}
                        {priceInput(model, 'output', '출력')}
                      </>
                    ) : (
                      <span className="text-[11px] text-gray-400">{baseModelOf(model)} 단가</span>
                    )}
                  </UsageRow>
                ))}
                <tr className="border-t font-semibold text-gray-800">
                  <td className="py-1.5">합계</td>
                  <td className="text-right">{total.calls}</td>
                  <td className="text-right">{formatTokens(total.inputTokens)}</td>
                  <td className="text-right">{percent(total.cachedInputTokens, total.inputTokens)}%</td>
                  <td className="text-right">{percent(total.cacheWriteTokens ?? 0, total.inputTokens)}%</td>
                  <td className="text-right">{formatTokens(total.outputTokens)}</td>
                  <td className="text-right">{percent(total.reasoningTokens, total.outputTokens)}%</td>
                  <td />
                  <td className="text-right pl-2">{knownCost > 0 || !missingPrice ? `$${knownCost.toFixed(3)}` : '—'}{missingPrice && knownCost > 0 ? '+' : ''}</td>
                </tr>
              </tbody>
            </table>
            {missingPrice && <p className="text-[11px] text-gray-400 mt-1">단가를 넣은 모델만 비용을 계산합니다. 단가는 각 서비스의 가격표를 보고 직접 넣어 주세요.</p>}
          </div>
        )}

        <div className="mt-5 p-3 rounded-lg border border-gray-200 bg-gray-50 text-xs text-gray-700">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2">
              <b className="text-gray-800">하루 사용 금액 한도</b>
              <span>$</span>
              <input
                type="number"
                min="0"
                step="0.1"
                value={limitText}
                placeholder="없음"
                onChange={e => { setLimitText(e.target.value); saveDailyLimit(Number(e.target.value) || null); }}
                className="w-20 px-2 py-1 border border-gray-300 rounded text-right bg-white"
              />
            </label>
            <span className={budget.exceeded ? 'text-amber-700 font-medium' : 'text-gray-500'}>
              오늘 {formatDollars(budget.spent)} 사용{budget.limit !== null && ` / ${formatDollars(budget.allowance)}`}{budget.exceeded && ' — 자동 번역 멈춤'}
            </span>
          </div>
          <p className="mt-1 text-gray-500">
            한도에 닿으면 자동 번역과 작품 노트 자동 갱신을 멈춥니다. 직접 누른 번역은 됩니다. 이미 보낸 요청은 끝까지 진행돼 조금 넘을 수 있고, 이 브라우저에서 쓴 금액만 셉니다. 비우면 한도가 없습니다.
          </p>
          {budget.limit !== null && priceRows.length > 0 && (
            <div className={`mt-2 p-2 rounded border ${unpriced.length > 0 ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-gray-200 bg-white'}`}>
              <p>{unpriced.length === 0 ? '단가를 저장했습니다. 이제 한도가 적용됩니다.' : '단가가 없는 모델은 금액을 계산할 수 없어 한도가 걸리지 않습니다. 가격표를 보고 100만 토큰당 달러를 넣어 주세요.'}</p>
              {priceRows.map(model => (
                <div key={model} className="mt-1 flex items-center gap-1">
                  <span className="font-mono mr-1">{model}</span>
                  {models.includes(model) ? '위 표의 단가 칸에 넣어 주세요.' : <>{priceInput(model, 'input', '입력')}{priceInput(model, 'cachedInput', '캐시')}{priceInput(model, 'cacheWrite', '쓰기')}{priceInput(model, 'output', '출력')}</>}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={`mt-3 p-3 rounded-lg border ${reasoningHeavy ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-gray-50'}`}>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" checked={reduceReasoning} onChange={toggleReduceReasoning} className="mt-0.5" />
            <span className="text-xs text-gray-700">
              <b className="text-gray-800">추론 줄이기 (실험)</b> — 모델이 답하기 전에 속으로 생각하는 토큰을 줄입니다.
              원문 읽기·번역은 깊은 추론이 거의 필요 없어 출력 비용이 크게 줄 수 있지만, 어려운 장면의 번역 품질이 조금 떨어질 수 있습니다.
              지원하지 않는 모델은 자동으로 건너뜁니다.
              {reasoningHeavy && (
                <span className="block mt-1 text-amber-700">
                  지금 출력의 {percent(total.reasoningTokens, total.outputTokens)}%가 추론 토큰입니다. 켜 보면 비용이 눈에 띄게 줄 수 있습니다.
                </span>
              )}
              {unsupported.length > 0 && (
                <span className="block mt-1 text-gray-500">지원하지 않아 건너뛰는 모델: {unsupported.join(', ')}</span>
              )}
            </span>
          </label>
        </div>
      </div>
    </div>
  );
}

function UsageRow({ model, totals, cost, children }: { model: string; totals: UsageTotals; cost: number | null; children: React.ReactNode }) {
  return (
    <tr className="border-b border-gray-100 text-gray-700">
      <td className="py-1.5 font-mono">{model}</td>
      <td className="text-right">{totals.calls}</td>
      <td className="text-right">{formatTokens(totals.inputTokens)}</td>
      <td className="text-right">{percent(totals.cachedInputTokens, totals.inputTokens)}%</td>
      <td className="text-right">{percent(totals.cacheWriteTokens ?? 0, totals.inputTokens)}%</td>
      <td className="text-right">{formatTokens(totals.outputTokens)}</td>
      <td className="text-right">{percent(totals.reasoningTokens ?? 0, totals.outputTokens)}%</td>
      <td className="text-right pl-3 whitespace-nowrap space-x-1">{children}</td>
      <td className="text-right pl-2">{cost === null ? '—' : `$${cost.toFixed(3)}`}</td>
    </tr>
  );
}
