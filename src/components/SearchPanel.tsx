import { useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, Replace, Undo2 } from 'lucide-react';
import type { ConsistencyPage } from '../lib/consistency';
import { findDialogue, replaceDialogue } from '../lib/dialogueSearch';
import { normalizeEllipsis } from '../lib/ellipsis';
import type { TranslationChange } from './ReviewHubModal';

interface SearchPanelProps {
  pages: ConsistencyPage[];
  onJump: (imgIndex: number) => void;
  onApplyChanges: (changes: TranslationChange[]) => void;
  onUndo: () => void;
}

/** 한 번에 그리는 줄 수 (흔한 글자를 찾아도 창이 버벅이지 않게). 바꾸기는 보이지 않는 줄까지 모두 적용 */
const MAX_ROWS = 200;

/** 페이지로 갔다가 창을 다시 열어도 이어서 보도록 마지막 검색어를 기억 */
let lastQuery = '';
let lastReplacement = '';

/** 대사 찾기 · 한꺼번에 바꾸기. API 요청 없이 이 작품의 번역 기록에서 바로 찾습니다. */
export function SearchPanel({ pages, onJump, onApplyChanges, onUndo }: SearchPanelProps) {
  const [query, setQueryState] = useState(lastQuery);
  const [replacement, setReplacementState] = useState(lastReplacement);
  /** 바꾸지 않기로 체크를 끈 줄 */
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const [appliedCount, setAppliedCount] = useState(0);

  const setQuery = (value: string) => {
    lastQuery = value;
    setQueryState(value);
    setExcluded(new Set());
    setAppliedCount(0);
  };
  const setReplacement = (value: string) => {
    lastReplacement = value;
    setReplacementState(value);
    setAppliedCount(0);
  };

  const needle = query.trim();
  const hits = useMemo(() => findDialogue(pages, query), [pages, query]);
  const replaceable = hits.filter(h => h.count > 0);
  const preview = (text: string) => normalizeEllipsis(replaceDialogue(text, needle, replacement));
  // 바꾼 결과가 빈 대사가 되는 줄은 건너뜀 (말풍선이 비어 버림)
  const changes = replaceable
    .filter(h => !excluded.has(h.id))
    .map(h => ({ key: h.key, id: h.id, before: h.translatedText, translated: preview(h.translatedText) }))
    .filter(c => c.translated && c.translated !== c.before);

  const apply = () => {
    if (!replacement.trim() && !confirm(`${changes.length}줄에서 "${needle}"을(를) 지울까요?`)) return;
    onApplyChanges(changes.map(({ key, id, translated }) => ({ key, id, translated })));
    setAppliedCount(changes.length);
  };

  const toggle = (id: string) => setExcluded(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <>
      <p className="text-xs text-gray-500 mb-3">
        이름·호칭을 이 작품 전체에서 찾아 한꺼번에 바꿉니다. 받침이 달라지면 조사(은/는, 이/가 등)도 맞춰 고칩니다. API 요청은 없습니다.
      </p>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <input
          autoFocus
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="찾을 말 (번역·원문)"
          aria-label="찾을 말"
          className="flex-1 min-w-[140px] px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
        />
        <ArrowRight size={14} className="text-gray-400 shrink-0" />
        <input
          value={replacement}
          onChange={e => setReplacement(e.target.value)}
          placeholder="바꿀 말"
          aria-label="바꿀 말"
          className="flex-1 min-w-[140px] px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
        />
        <button
          onClick={apply}
          disabled={!needle || changes.length === 0}
          className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-40"
        >
          <Replace size={14} /> {changes.length}줄 바꾸기
        </button>
      </div>

      {appliedCount > 0 && (
        <div className="flex items-center justify-between gap-2 mb-3 px-3 py-2 rounded-lg bg-green-50 border border-green-200 text-xs text-green-800">
          <span>{appliedCount}줄을 바꿨습니다. 앞으로의 번역에도 쓰려면 단어장에 추가해 주세요.</span>
          <button onClick={() => { onUndo(); setAppliedCount(0); }} className="flex items-center gap-1 font-medium hover:underline shrink-0">
            <Undo2 size={12} /> 되돌리기
          </button>
        </div>
      )}

      {needle && hits.length === 0 && appliedCount === 0 && <p className="text-sm text-gray-500 py-8 text-center">찾는 말이 없습니다.</p>}
      {hits.length > 0 && (
        <p className="text-xs text-gray-500 mb-1">
          {hits.length}줄에서 찾음{hits.length > replaceable.length && ` · ${hits.length - replaceable.length}줄은 원문에만 있어 바꾸지 않음`}
          {hits.length > MAX_ROWS && ` · 앞의 ${MAX_ROWS}줄만 표시 (바꾸기는 모두 적용)`}
        </p>
      )}
      <ul className="divide-y divide-gray-100">
        {hits.slice(0, MAX_ROWS).map(hit => {
          const after = replacement.trim() && hit.count > 0 && !excluded.has(hit.id) ? preview(hit.translatedText) : null;
          return (
            <li key={hit.id} className="flex items-start gap-2 py-2 text-sm">
              <input
                type="checkbox"
                checked={hit.count > 0 && !excluded.has(hit.id)}
                disabled={hit.count === 0}
                onChange={() => toggle(hit.id)}
                aria-label="이 줄도 바꾸기"
                className="mt-1 accent-amber-600 disabled:opacity-30"
              />
              <button onClick={() => onJump(hit.imgIndex)} title="이 페이지로 이동" className="shrink-0 w-11 text-left text-xs font-bold text-gray-500 hover:text-amber-700 pt-0.5">{hit.imgIndex + 1}쪽</button>
              <span className="flex-1 min-w-0">
                <span className="text-gray-800 break-keep">{highlight(hit.translatedText, needle)}</span>
                {after && after !== hit.translatedText && <span className="block text-green-700 break-keep">→ {after}</span>}
                <span className="block text-[11px] text-gray-400 font-serif">{highlight(hit.originalText, needle)}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function highlight(text: string, needle: string): ReactNode {
  return text.split(needle).map((part, i) => (i === 0 ? part : [<mark key={i} className="bg-amber-200 text-inherit rounded-sm">{needle}</mark>, part]));
}
