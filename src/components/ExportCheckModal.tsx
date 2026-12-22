import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Download, Loader2, X } from 'lucide-react';
import { findOverflowingBubbles, type RenderPageOptions } from '../lib/exportCanvas';
import { getCacheKey } from '../hooks/useTranslationCache';
import { translationsOnly } from '../lib/paint';
import type { TranslationCache, UploadedImage } from '../types';
import type { ReviewItem } from './ReviewHubModal';

interface ExportCheckModalProps {
  images: UploadedImage[];
  translationCache: TranslationCache;
  reviewItems: ReviewItem[];
  /** 저장할 때와 같은 글자 크기 기준 */
  renderOptions: RenderPageOptions;
  /** 넘침은 덮어쓰기 화면에서, 검토 표시는 대본에서 고치기 쉬워 함께 알려 줌 */
  onJump: (imgIndex: number, style: 'overlay' | 'side') => void;
  onExport: () => void;
  onClose: () => void;
}

interface OverflowItem {
  imgIndex: number;
  id: string;
  text: string;
}

/**
 * 전체 저장 전 점검: 저장 이미지와 같은 계산으로 말풍선 밖으로 넘치는 글, 검토 표시가 남은 말풍선, 번역 없는 페이지를 모아 봅니다.
 * API 요청은 없고, 기다리지 않고 바로 저장할 수도 있습니다.
 */
export function ExportCheckModal({ images, translationCache, reviewItems, renderOptions, onJump, onExport, onClose }: ExportCheckModalProps) {
  // 점검은 창을 연 순간의 내용으로 (창이 떠 있는 동안 다시 그려져도 처음부터 다시 하지 않게)
  const [target] = useState({ images, translationCache, renderOptions });
  const [checked, setChecked] = useState(0);
  const [overflow, setOverflow] = useState<OverflowItem[]>([]);
  const [failedPages, setFailedPages] = useState<number[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const found: OverflowItem[] = [];
      const failed: number[] = [];
      for (let imgIndex = 0; imgIndex < target.images.length; imgIndex++) {
        const img = target.images[imgIndex];
        const results = target.translationCache[getCacheKey(img.file)] ?? [];
        try {
          const ids = new Set(await findOverflowingBubbles(img.src, results, target.renderOptions));
          found.push(...results.filter(r => ids.has(r.id)).map(r => ({ imgIndex, id: r.id, text: r.translated_text })));
        } catch (error) {
          console.warn(`${imgIndex + 1}쪽 점검 실패:`, error);
          failed.push(imgIndex);
        }
        if (cancelled) return;
        setChecked(imgIndex + 1);
        setOverflow([...found]);
        setFailedPages([...failed]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [target]);

  const untranslated = images.flatMap((img, i) => (translationsOnly(translationCache[getCacheKey(img.file)] ?? []).length ? [] : [i]));
  const isDone = checked >= target.images.length;
  const isClean = isDone && overflow.length === 0 && reviewItems.length === 0 && untranslated.length === 0 && failedPages.length === 0;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl max-w-xl w-full p-6 max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-lg font-bold text-gray-800">저장 전 점검</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" title="닫기"><X size={22} /></button>
        </div>
        <p className="text-xs text-gray-500 mb-3">총 {images.length}장을 번역이 입혀진 고해상도 이미지로 ZIP 저장합니다. 추가 번역 요청은 하지 않습니다.</p>

        <div className="overflow-y-auto -mx-2 px-2 space-y-4 min-h-0">
          {!isDone && (
            <p className="flex items-center gap-2 text-sm text-gray-600">
              <Loader2 size={14} className="animate-spin" /> 말풍선을 넘치는 글이 있는지 살펴보는 중… {checked}/{target.images.length}
            </p>
          )}
          {isClean && <p className="flex items-center gap-2 text-sm text-green-700 py-4"><CheckCircle2 size={18} /> 고칠 곳을 찾지 못했습니다.</p>}

          {overflow.length > 0 && (
            <Section title={`말풍선 밖으로 넘치는 글 ${overflow.length}개`} hint="이동한 뒤 [넘침] 표시를 누르면 짧게 다시 번역하고(요청 1번), 대본에서 직접 줄여도 됩니다.">
              {overflow.map(item => <Row key={item.id} imgIndex={item.imgIndex} text={item.text} onClick={() => onJump(item.imgIndex, 'overlay')} />)}
            </Section>
          )}
          {reviewItems.length > 0 && (
            <Section title={`검토 표시가 남은 말풍선 ${reviewItems.length}개`} hint="원문을 확신하지 못한 곳입니다. 대본에서 확인하면 표시가 사라집니다.">
              {reviewItems.map(item => <Row key={item.id} imgIndex={item.imgIndex} text={item.translatedText} note={item.review} onClick={() => onJump(item.imgIndex, 'side')} />)}
            </Section>
          )}
          {untranslated.length > 0 && (
            <Section title={`번역이 없는 페이지 ${untranslated.length}장`} hint="원본 그대로 들어갑니다.">
              <PageChips pages={untranslated} onClick={i => onJump(i, 'side')} />
            </Section>
          )}
          {failedPages.length > 0 && (
            <Section title={`점검하지 못한 페이지 ${failedPages.length}장`} hint="이미지를 읽지 못했습니다. 저장에서도 빠질 수 있습니다.">
              <PageChips pages={failedPages} onClick={i => onJump(i, 'side')} />
            </Section>
          )}
        </div>

        <div className="mt-4 pt-4 border-t border-gray-100 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50">취소</button>
          <button onClick={onExport} className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-orange-600 text-white hover:bg-orange-700">
            <Download size={14} /> {isDone ? (isClean ? 'ZIP 저장' : '이대로 ZIP 저장') : '점검 건너뛰고 저장'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="text-sm font-bold text-gray-800">{title}</h4>
      <p className="text-[11px] text-gray-500 mb-1">{hint}</p>
      <div className="divide-y divide-gray-100">{children}</div>
    </section>
  );
}

function Row({ imgIndex, text, note, onClick }: { imgIndex: number; text: string; note?: string; onClick: () => void }) {
  return (
    <button onClick={onClick} title="이 페이지로 이동" className="w-full flex items-start gap-2 py-1.5 px-1 text-left text-sm hover:bg-gray-50 group">
      <span className="shrink-0 w-11 text-xs font-bold text-gray-500 pt-0.5">{imgIndex + 1}쪽</span>
      <span className="flex-1 min-w-0 text-gray-800 break-keep">
        {text}
        {note && <span className="ml-1.5 text-[11px] text-amber-700">{note}</span>}
      </span>
      <ArrowRight size={14} className="shrink-0 mt-1 text-gray-300 group-hover:text-gray-600" />
    </button>
  );
}

function PageChips({ pages, onClick }: { pages: number[]; onClick: (imgIndex: number) => void }) {
  return (
    <div className="flex flex-wrap gap-1 pt-1">
      {pages.map(i => (
        <button key={i} onClick={() => onClick(i)} title="이 페이지로 이동" className="px-2 py-0.5 text-xs rounded border border-gray-200 text-gray-600 hover:bg-gray-100">{i + 1}쪽</button>
      ))}
    </div>
  );
}
