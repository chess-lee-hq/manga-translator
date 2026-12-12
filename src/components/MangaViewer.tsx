import { Diamond, Download, Languages, Square } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { getCacheKey } from '../hooks/useTranslationCache';
import { useBubbleShapes } from '../hooks/useBubbleShapes';
import { effectiveDisplayMode, layoutTags, TAG_STYLE, wantsBubbleFit, type DisplayMode } from '../lib/bubbleDisplay';
import { BUBBLE_FIT, bubbleCapacity, fontFloor, planBubble, uniformFontTargets, type BubblePlan } from '../lib/bubbleLayout';
import { NO_BUBBLE_FAILURES, type BubbleDetection, type BubbleShape } from '../lib/bubbleShape';
import { boxStyleFor, cornerRadiusPx, createTextMeasurer, estimateFontRatios, getDisplayBox, layoutVerticalText, OVERLAY_STYLE, resolveTextDirection, VIEWER_CHROME_PX } from '../lib/overlayLayout';
import { getOverlayFontVersion, subscribeOverlayFont } from '../lib/translationOptions';
import { DIAMOND_CLIP_PATH, isPaint, translationsOnly, type PaintShape } from '../lib/paint';
import { BubbleFitText } from './BubbleFitText';
import { GlyphMaskOverlay } from './GlyphMaskOverlay';
import { VerticalBubbleText } from './VerticalBubbleText';
import type { Box2d, HoveredBubble, ScriptStyle, TranslationCache, TranslationResult, UploadedImage, ViewMode } from '../types';
import { BoxEditor } from './BoxEditor';

interface MangaViewerProps {
  images: UploadedImage[];
  visibleIndices: number[];
  viewMode: ViewMode;
  scriptStyle: ScriptStyle;
  scale: number;
  onScaleChange: (updater: (scale: number) => number) => void;
  isEditingBoxes: boolean;
  translationCache: TranslationCache;
  hoveredBubble: HoveredBubble | null;
  onHoverBubble: (bubble: HoveredBubble | null) => void;
  onBoxChange: (imgIndex: number, id: string, box: Box2d) => void;
  /** current: 지금 화면에 보이는 표시 방식 (말풍선이 없어 자동으로 "작게"가 된 경우도 반대로 바꾸도록) */
  onToggleDisplayMode: (imgIndex: number, id: string, current?: DisplayMode) => void;
  onSetTextDirection: (imgIndex: number, id: string, direction: 'horizontal' | 'vertical') => void;
  /** 작은 딱지 위치를 직접 옮김. null이면 자동 배치로 되돌림 */
  onSetTagPosition: (imgIndex: number, id: string, pos: [number, number] | null) => void;
  /** 작은 딱지 크기 배율을 직접 조절 */
  onSetTagScale: (imgIndex: number, id: string, scale: number) => void;
  /** 딱지 위치·크기를 모두 자동으로 되돌림 */
  onResetTag: (imgIndex: number, id: string) => void;
  onDelete: (imgIndex: number, id: string) => void;
  /** 원본 말풍선 모양에 맞춰 넣기 켜기/끄기 */
  onSetBubbleFit: (imgIndex: number, id: string, enabled: boolean) => void;
  /** 덮는 흰 상자 모서리 둥글기 (짧은 변 대비 0~0.5) */
  onSetCornerRadius: (imgIndex: number, id: string, ratio: number, wholePage?: boolean) => void;
  /** 말풍선에 들어가도록 번역문을 maxChars자 안쪽으로 짧게 다시 번역 */
  onShorten: (imgIndex: number, id: string, maxChars: number) => void;
  /** 원문을 잘못 읽었을 때 이미지에서 고해상도로 다시 읽기 */
  onReread: (imgIndex: number, id: string) => void;
  onCreateBox: (imgIndex: number, box: Box2d) => void;
  /** 영역 수정에서 번역 없이 흰 네모·마름모로 덮기 */
  onCreatePaint: (imgIndex: number, box: Box2d, shape: PaintShape) => void;
  onSetPaintShape: (imgIndex: number, id: string, shape: PaintShape) => void;
  onDeletePaint: (imgIndex: number, id: string) => void;
  onDownloadPage: (imgIndex: number) => void;
  footer: ReactNode;
}

/** 말풍선 모양별 배치 결과 (화면이 다시 그려질 때마다 배치를 새로 찾지 않도록) */
const bubblePlanCache = new WeakMap<BubbleDetection, Map<string, BubblePlan>>();
/** 페이지마다 마지막으로 남긴 배치 요약 (같은 내용을 반복해서 찍지 않게) */
const loggedPlacement = new Map<string, string>();

/** "넘침" 표시 위치: 말풍선 오른쪽 위 바깥 (넘친 글자는 가운데 세로로 늘어나므로 가리지 않음) */
function overflowBadgePosition(area: BubbleShape | null, boxRight: number, boxTop: number) {
  if (!area) return { left: `${boxRight / 10}%`, top: `${boxTop / 10}%` };
  const right = Math.max(...area.rows.map(r => (r ? r[1] : 0)));
  return { left: `${right / 10}%`, top: `${area.top / 10}%` };
}

interface DrawingBox {
  imgIndex: number;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

/** 포인터 위치를 페이지 기준 0~1000 좌표로 변환 */
function toPageCoords(e: React.PointerEvent<HTMLElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * 1000,
    y: ((e.clientY - rect.top) / rect.height) * 1000,
  };
}

export function MangaViewer({
  images, visibleIndices, viewMode, scriptStyle, scale, onScaleChange, isEditingBoxes, translationCache,
  hoveredBubble, onHoverBubble, onBoxChange, onToggleDisplayMode, onSetTextDirection,
  onSetTagPosition, onSetTagScale, onResetTag, onDelete, onSetBubbleFit, onSetCornerRadius, onShorten, onReread, onCreateBox, onCreatePaint, onSetPaintShape, onDeletePaint, onDownloadPage, footer,
}: MangaViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // 작은 딱지 배치에 페이지의 실제 px 크기가 필요 (페이지 높이 = (화면 높이 - 250px) × 배율)
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight);
  const { measure: measureText } = useMemo(() => createTextMeasurer(getComputedStyle(document.documentElement).fontFamily), []);
  // 글자 굵기 옵션을 바꾸면 폭이 달라지므로 다시 배치 (배치 캐시 키에도 넣음)
  const fontVersion = useSyncExternalStore(subscribeOverlayFont, getOverlayFontVersion);

  useEffect(() => {
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const panStart = useRef({ x: 0, y: 0, scrollLeft: 0, scrollTop: 0 });

  // 원본 말풍선 모양 (페이지 픽셀을 읽어 비동기로 계산) + 모양·글·페이지 크기가 같으면 배치 결과를 재사용
  // 보이는 페이지 먼저, 그다음 앞뒤 2장씩 미리 계산 (넘길 때 말풍선 배치가 바로 그려지도록)
  const shapePages = useMemo(() => {
    if (visibleIndices.length === 0) return [];
    const first = Math.min(...visibleIndices);
    const last = Math.max(...visibleIndices);
    const around = [last + 1, last + 2, first - 1, first - 2].filter(i => i >= 0 && i < images.length);
    return [...visibleIndices, ...around];
  }, [visibleIndices, images.length]);
  const detectionOf = useBubbleShapes(
    shapePages.filter(i => images[i]).map(i => ({ src: images[i].src, results: translationsOnly(translationCache[getCacheKey(images[i].file)] || []) })),
    scriptStyle === 'overlay',
  );
  /** 덮는 말풍선의 배치 (말풍선 모양 → 타원 → 네모 상자). 모양·글·페이지 크기·설정이 같으면 재사용 */
  const planFor = (result: TranslationResult, detection: BubbleDetection | undefined, pageWidth: number, pageHeight: number, maxFont: number): BubblePlan => {
    if (!detection) return { kind: 'box' };
    let byKey = bubblePlanCache.get(detection);
    if (!byKey) {
      byKey = new Map();
      bubblePlanCache.set(detection, byKey);
    }
    const key = `${fontVersion}|${maxFont.toFixed(2)}|${pageWidth.toFixed(1)}|${pageHeight.toFixed(1)}|${scale}|${wantsBubbleFit(result)}|${result.box_2d.join(',')}|${!!result.is_edited_box}|${result.corner_radius ?? ''}|${result.translated_text}`;
    if (!byKey.has(key)) {
      byKey.set(key, planBubble(result, detection, pageWidth, pageHeight, measureText, BUBBLE_FIT.minFontPx * scale, maxFont, fontFloor(BUBBLE_FIT.minFontPx * scale, maxFont)));
    }
    return byKey.get(key)!;
  };
  const [isPanning, setIsPanning] = useState(false);
  const [drawingBox, setDrawingBox] = useState<DrawingBox | null>(null);
  /** 영역 수정에서 끌어 그릴 때 만들 것: 새 번역 영역 / 흰 네모 / 흰 마름모 */
  const [drawTool, setDrawTool] = useState<'translate' | PaintShape>('translate');

  // Ctrl/⌘ + 휠(트랙패드 핀치) 확대. React의 onWheel은 passive라 preventDefault가 안 돼 브라우저 화면까지 같이 확대됐음
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      onScaleChange(s => (e.deltaY < 0 ? Math.min(s + 0.1, 3.0) : Math.max(s - 0.1, 0.5)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const handlePanStart = (e: React.MouseEvent) => {
    const el = containerRef.current;
    if (!el) return;
    setIsPanning(true);
    panStart.current = {
      x: e.pageX - el.offsetLeft,
      y: e.pageY - el.offsetTop,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
  };

  const handlePanMove = (e: React.MouseEvent) => {
    const el = containerRef.current;
    if (!isPanning || !el) return;
    e.preventDefault();
    const walkX = (e.pageX - el.offsetLeft - panStart.current.x) * 1.5;
    const walkY = (e.pageY - el.offsetTop - panStart.current.y) * 1.5;
    el.scrollLeft = panStart.current.scrollLeft - walkX;
    el.scrollTop = panStart.current.scrollTop - walkY;
  };

  const handlePanEnd = () => setIsPanning(false);

  return (
    <div className={`flex flex-col h-full bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden relative transition-all duration-300 ${scriptStyle === 'side' ? 'flex-1 min-w-0' : 'flex-1 w-full'}`}>
      {isEditingBoxes && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[60] flex items-center gap-0.5 bg-gray-900/90 text-white rounded-full shadow-lg p-1 text-xs font-medium">
          {([
            ['translate', '번역 영역', <Languages key="t" size={14} />, '끌어서 새 번역 영역 만들기 (그 자리를 번역)'],
            ['rect', '흰 네모', <Square key="r" size={14} />, '끌어서 흰 네모로 덮기 — 번역 없이 그 자리를 가림'],
            ['diamond', '흰 마름모', <Diamond key="d" size={14} />, '끌어서 흰 마름모로 덮기 — 번역 없이 그 자리를 가림'],
          ] as const).map(([tool, label, icon, title]) => (
            <button
              key={tool}
              type="button"
              onClick={() => setDrawTool(tool)}
              title={title}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-full transition-colors ${drawTool === tool ? 'bg-white text-gray-900' : 'hover:bg-white/20'}`}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>
      )}
      <div
        ref={containerRef}
        className={`flex-1 overflow-auto bg-gray-800 ${isPanning ? 'cursor-grabbing' : 'cursor-grab'} [&::-webkit-scrollbar]:hidden`}
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        onMouseDown={handlePanStart}
        onMouseMove={handlePanMove}
        onMouseUp={handlePanEnd}
        onMouseLeave={handlePanEnd}
      >
        <div className="min-w-full min-h-full flex flex-col" style={{ width: 'max-content', height: 'max-content' }}>
          <div className="flex-1 min-h-[3rem]"></div>
          <div className="flex flex-row">
            <div className="flex-1 min-w-[3rem]"></div>
            <div className={`flex ${viewMode === '2page' ? 'flex-row-reverse' : 'flex-row'} gap-4 transition-all duration-200`}>
              {visibleIndices.map((imgIndex) => {
                const img = images[imgIndex];
                const results = translationCache[getCacheKey(img.file)] || [];
                // 흰색 덧칠은 그림처럼 덮기만 하고 번역 배치(딱지·글자 크기·말풍선 모양)에는 넣지 않음
                const texts = translationsOnly(results);
                const isDrawingHere = drawingBox?.imgIndex === imgIndex;
                const pageHeight = Math.max(1, (viewportHeight - VIEWER_CHROME_PX) * scale);
                const pageWidth = (pageHeight * img.width) / img.height;
                // 표시 방식: 직접 고른 방식 → 효과음 → 말풍선 없는 글자는 "작게(옆에 붙임)" (이미지 저장과 같은 규칙)
                const modeOf = (result: TranslationResult) => effectiveDisplayMode(result, detectionOf(img.src, result));
                // 작은 딱지 위치는 이미지 저장과 같은 계산(lib/bubbleDisplay.ts)으로 페이지 px 기준 배치
                const tagLayouts = scriptStyle === 'overlay' ? layoutTags(texts, pageWidth, pageHeight, scale, measureText, modeOf) : {};
                // 글자 크기: 페이지 기준 크기 하나로 통일하고, 원문이 확실히 큰(작은) 대사만 따라감 (원문 크기를 못 재면 예전 최대 22px)
                const fontTargets = scriptStyle === 'overlay'
                  ? uniformFontTargets(
                    texts.filter(r => modeOf(r) === 'cover').map(r => ({ id: r.id, glyph: detectionOf(img.src, r)?.glyph, edited: r.is_edited_box })),
                    pageHeight,
                    BUBBLE_FIT.minFontPx * scale,
                    BUBBLE_FIT.maxEmphasisPx * scale,
                    true,
                  )
                  : new Map<string, number>();
                const maxFontOf = (r: TranslationResult) => fontTargets.get(r.id) ?? BUBBLE_FIT.maxFontPx * scale;
                if (scriptStyle === 'overlay') logPlacement(img.src, imgIndex, texts, r => detectionOf(img.src, r), modeOf, r => planFor(r, detectionOf(img.src, r), pageWidth, pageHeight, maxFontOf(r)));

                return (
                  <div key={imgIndex} className="relative shadow-2xl bg-white select-none flex-shrink-0 group">
                    <div id={`manga-page-${imgIndex}`} className="relative bg-white">
                      {isEditingBoxes && (
                        <div
                          className="absolute inset-0 z-40 cursor-crosshair"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            const { x, y } = toPageCoords(e);
                            setDrawingBox({ imgIndex, startX: x, startY: y, currentX: x, currentY: y });
                          }}
                          onPointerMove={(e) => {
                            if (!isDrawingHere) return;
                            e.stopPropagation();
                            e.preventDefault();
                            const { x, y } = toPageCoords(e);
                            setDrawingBox(prev => (prev ? { ...prev, currentX: x, currentY: y } : null));
                          }}
                          onPointerUp={(e) => {
                            if (!drawingBox || !isDrawingHere) return;
                            e.stopPropagation();
                            e.preventDefault();
                            const { x: endX, y: endY } = toPageCoords(e);
                            const xmin = Math.min(drawingBox.startX, endX);
                            const xmax = Math.max(drawingBox.startX, endX);
                            const ymin = Math.min(drawingBox.startY, endY);
                            const ymax = Math.max(drawingBox.startY, endY);
                            setDrawingBox(null);
                            // 너무 작은 박스는 무시 (덧칠은 작은 점도 가릴 수 있게 더 작게까지)
                            const minSize = drawTool === 'translate' ? 20 : 6;
                            if (xmax - xmin < minSize || ymax - ymin < minSize) return;
                            if (drawTool === 'translate') onCreateBox(imgIndex, [ymin, xmin, ymax, xmax]);
                            else onCreatePaint(imgIndex, [ymin, xmin, ymax, xmax], drawTool);
                          }}
                          onPointerLeave={() => {
                            if (isDrawingHere) setDrawingBox(null);
                          }}
                        />
                      )}

                      {drawingBox && isDrawingHere && (
                        <div
                          className={`absolute z-50 pointer-events-none ${drawTool === 'translate' ? 'border-2 border-blue-500 bg-blue-500/20' : 'bg-white outline outline-2 outline-dashed outline-pink-500'}`}
                          style={{
                            left: `${Math.min(drawingBox.startX, drawingBox.currentX) / 10}%`,
                            top: `${Math.min(drawingBox.startY, drawingBox.currentY) / 10}%`,
                            width: `${Math.abs(drawingBox.currentX - drawingBox.startX) / 10}%`,
                            height: `${Math.abs(drawingBox.currentY - drawingBox.startY) / 10}%`,
                            ...(drawTool === 'diamond' ? { clipPath: DIAMOND_CLIP_PATH, outline: 'none' } : {}),
                          }}
                        />
                      )}

                      <img
                        src={img.src}
                        alt={`Manga Page ${imgIndex + 1}`}
                        className="block"
                        // 너비를 이미지 비율로 미리 정해 둠 — width:auto면 새 페이지 이미지가 읽히기 전 너비가 0이라,
                        // 페이지 비율(%)로 놓인 번역문이 가운데 세로 한 줄로 몰렸다가 펴지며 깜빡였음
                        style={{
                          height: `calc((100vh - ${VIEWER_CHROME_PX}px) * ${scale})`,
                          width: img.width > 0 && img.height > 0 ? `calc((100vh - ${VIEWER_CHROME_PX}px) * ${scale} * ${img.width / img.height})` : 'auto',
                          objectFit: 'contain',
                        }}
                        draggable={false}
                      />

                      {results.map((result, bubbleIndex) => {
                        // 흰색 덧칠: 그린 자리 그대로 흰 네모·마름모 (번역문보다 아래, 대본 보기에서도 보임)
                        if (isPaint(result)) {
                          const [pTop, pLeft, pBottom, pRight] = result.box_2d;
                          const paintBox = (
                            <div
                              className="absolute inset-0 bg-white pointer-events-none"
                              style={result.paint === 'diamond' ? { clipPath: DIAMOND_CLIP_PATH } : undefined}
                            />
                          );
                          if (isEditingBoxes) {
                            return (
                              <BoxEditor
                                key={result.id}
                                initialBox={result.box_2d}
                                onChange={(newBox: Box2d) => onBoxChange(imgIndex, result.id, newBox)}
                                paintShape={result.paint}
                                onTogglePaintShape={() => onSetPaintShape(imgIndex, result.id, result.paint === 'diamond' ? 'rect' : 'diamond')}
                                onDelete={() => onDeletePaint(imgIndex, result.id)}
                                deleteTitle="이 흰색 덧칠 지우기"
                              >
                                {paintBox}
                              </BoxEditor>
                            );
                          }
                          return (
                            <div
                              key={result.id}
                              className="absolute pointer-events-none"
                              style={{ top: `${pTop / 10}%`, left: `${pLeft / 10}%`, height: `${(pBottom - pTop) / 10}%`, width: `${(pRight - pLeft) / 10}%`, zIndex: 15 }}
                            >
                              {paintBox}
                            </div>
                          );
                        }
                        // 말풍선 모양 계산 전에는 덮어쓰기를 그리지 않음 — 임시 배치(큰 네모 상자)가 잠깐 보였다가 바뀌며 깜빡였음 (영역 수정 중엔 그대로 보임)
                        if (scriptStyle === 'overlay' && !isEditingBoxes && !detectionOf.isReady(img.src, result)) return null;
                        const [top0, left0, bottom0, right0] = getDisplayBox(result);
                        const boxWidth = right0 - left0;
                        const boxHeight = bottom0 - top0;
                        const top = `${top0 / 10}%`;
                        const left = `${left0 / 10}%`;
                        const height = `${boxHeight / 10}%`;
                        const width = `${boxWidth / 10}%`;
                        const isHovered = hoveredBubble?.imageIndex === imgIndex && hoveredBubble?.bubbleIndex === bubbleIndex;

                        if (scriptStyle === 'overlay') {
                          const displayMode = modeOf(result);
                          if (displayMode === 'tag') {
                            // 효과음 등: 원문은 그대로 보이게 두고, 원문 영역 바깥에 작은 딱지
                            const tag = tagLayouts[result.id];
                            const tagInner = tag && (
                              <>
                                {tag.lines.map((line, i) => (
                                  <div key={i} style={{ whiteSpace: 'pre' }}>{line}</div>
                                ))}
                              </>
                            );
                            const tagStyle = tag && {
                              fontSize: tag.fontSize,
                              fontWeight: OVERLAY_STYLE.fontWeight,
                              lineHeight: OVERLAY_STYLE.lineHeight,
                              letterSpacing: `${OVERLAY_STYLE.letterSpacingEm}em`,
                              borderRadius: TAG_STYLE.radiusPx * scale * tag.scale,
                              boxShadow: `0 ${OVERLAY_STYLE.shadowOffsetYPx * scale * tag.scale}px ${OVERLAY_STYLE.shadowBlurPx * scale * tag.scale}px rgba(0, 0, 0, 0.15)`,
                            };
                            // 딱지 드래그 편집용 박스(0~1000). 너비·높이 변화로 "이동"과 "크기 조절"을 구분함
                            const tagPosBox: Box2d | null = tag ? [
                              (tag.rect.y / pageHeight) * 1000,
                              (tag.rect.x / pageWidth) * 1000,
                              ((tag.rect.y + tag.rect.height) / pageHeight) * 1000,
                              ((tag.rect.x + tag.rect.width) / pageWidth) * 1000,
                            ] : null;
                            const initTagWidth = tagPosBox ? tagPosBox[3] - tagPosBox[1] : 0;
                            const initTagHeight = tagPosBox ? tagPosBox[2] - tagPosBox[0] : 0;

                            return (
                              <Fragment key={result.id}>
                                {isEditingBoxes && (
                                  <BoxEditor
                                    initialBox={result.box_2d}
                                    onChange={(newBox: Box2d) => onBoxChange(imgIndex, result.id, newBox)}
                                    displayMode="tag"
                                    onToggleDisplayMode={() => onToggleDisplayMode(imgIndex, result.id, displayMode)}
                                    onDelete={() => onDelete(imgIndex, result.id)}
                                    onReread={() => onReread(imgIndex, result.id)}
                                  >
                                    <span className="text-[10px] font-bold text-indigo-700 bg-white/80 px-1 rounded pointer-events-none">원문 영역</span>
                                  </BoxEditor>
                                )}
                                {tag && tagPosBox && (isEditingBoxes ? (
                                  <BoxEditor
                                    initialBox={tagPosBox}
                                    onChange={(newBox: Box2d) => {
                                      const widthRatio = (newBox[3] - newBox[1]) / initTagWidth;
                                      const heightRatio = (newBox[2] - newBox[0]) / initTagHeight;
                                      // 코너를 끌어 크기가 뚜렷이 바뀌었으면 배율로 반영 (2% 미만 오차는 이동으로만 취급)
                                      if (Math.abs(widthRatio - 1) > 0.02 || Math.abs(heightRatio - 1) > 0.02) {
                                        onSetTagScale(imgIndex, result.id, tag.scale * Math.max(widthRatio, heightRatio));
                                      }
                                      onSetTagPosition(imgIndex, result.id, [newBox[0], newBox[1]]);
                                    }}
                                    onResetPosition={(result.tag_pos || result.tag_scale) ? () => onResetTag(imgIndex, result.id) : undefined}
                                  >
                                    <div
                                      className="bg-white text-gray-900 flex flex-col items-center justify-center w-full h-full pointer-events-none"
                                      style={tagStyle}
                                    >
                                      {tagInner}
                                    </div>
                                  </BoxEditor>
                                ) : (
                                  <div
                                    className="absolute bg-white text-gray-900 flex flex-col items-center justify-center pointer-events-none"
                                    style={{
                                      left: tag.rect.x,
                                      top: tag.rect.y,
                                      width: tag.rect.width,
                                      height: tag.rect.height,
                                      zIndex: 25,
                                      ...tagStyle,
                                    }}
                                  >
                                    {tagInner}
                                  </div>
                                ))}
                              </Fragment>
                            );
                          }

                          // 원본 말풍선 모양(또는 테두리를 못 딴 말풍선은 원문 글자만 지우고 타원)에 맞춰 넣기 — 가로 → 홀쭉하면 세로 → 안 되면 넘침 표시
                          const detection = detectionOf(img.src, result);
                          const fitWanted = wantsBubbleFit(result);
                          const plan = planFor(result, detection, pageWidth, pageHeight, maxFontOf(result));
                          const bubbleLayout = plan.kind === 'fit' ? plan.fit : null;
                          const area = plan.kind === 'fit' ? plan.area : detection?.shape ?? null;
                          // 최소 글자로도 안 들어가 말풍선 밖으로 넘침 → 표시만 하고 "짧게 다시 번역"은 사용자가 직접 (자동 재요청 없음)
                          const shorten = area ? () => onShorten(
                            imgIndex,
                            result.id,
                            bubbleCapacity(result.translated_text, area, pageWidth, pageHeight, measureText, BUBBLE_FIT.minFontPx * scale),
                          ) : undefined;
                          const extraFits = plan.kind === 'fit' ? plan.more ?? [] : [];
                          const overflowNote = bubbleLayout && [bubbleLayout, ...extraFits.map(m => m.fit)].some(f => f.layout.overflow)
                            ? '번역문이 길어 말풍선 밖으로 넘침'
                            : null;
                          const bubbleEditProps = area ? {
                            bubbleFit: fitWanted,
                            onToggleBubbleFit: () => onSetBubbleFit(imgIndex, result.id, !fitWanted),
                            warning: overflowNote ?? undefined,
                            onShorten: overflowNote ? shorten : undefined,
                          } : {};

                          if (bubbleLayout) {
                            const fitted = (
                              <>
                                {plan.kind === 'fit' && plan.mask && <GlyphMaskOverlay mask={plan.mask} />}
                                <BubbleFitText fit={bubbleLayout} pageWidth={pageWidth} pageHeight={pageHeight} />
                                {extraFits.map((m, k) => <BubbleFitText key={k} fit={m.fit} pageWidth={pageWidth} pageHeight={pageHeight} />)}
                                {overflowNote && !isEditingBoxes && (
                                  <button
                                    type="button"
                                    onClick={shorten}
                                    className="absolute -translate-y-1/2 px-1 rounded bg-amber-400/90 text-[10px] font-bold text-amber-950 shadow hover:bg-amber-500"
                                    style={{ ...overflowBadgePosition(plan.kind === 'fit' ? plan.area : null, right0, top0), zIndex: 25 }}
                                    title={`${overflowNote} — 누르면 말풍선에 맞게 짧게 다시 번역합니다 (요청 1번)`}
                                  >
                                    넘침
                                  </button>
                                )}
                              </>
                            );
                            if (!isEditingBoxes) return <Fragment key={result.id}>{fitted}</Fragment>;
                            return (
                              <Fragment key={result.id}>
                                {fitted}
                                <BoxEditor
                                  initialBox={[top0, left0, bottom0, right0]}
                                  onChange={(newBox: Box2d) => onBoxChange(imgIndex, result.id, newBox)}
                                  displayMode="cover"
                                  onToggleDisplayMode={() => onToggleDisplayMode(imgIndex, result.id, displayMode)}
                                  onDelete={() => onDelete(imgIndex, result.id)}
                                  onReread={() => onReread(imgIndex, result.id)}
                                  {...bubbleEditProps}
                                  {...(plan.kind === 'fit' && plan.panel ? {
                                    cornerRadiusPx: cornerRadiusPx(result, (boxWidth / 1000) * pageWidth, (boxHeight / 1000) * pageHeight, OVERLAY_STYLE.radiusPx * scale),
                                    onCornerRadiusChange: (ratio: number, wholePage: boolean) => onSetCornerRadius(imgIndex, result.id, ratio, wholePage),
                                  } : {})}
                                >
                                  {null}
                                </BoxEditor>
                              </Fragment>
                            );
                          }

                          // 글자 규칙은 이미지 저장(lib/overlayLayout.ts)과 공유 — 한쪽만 바꾸면 저장본이 화면과 달라짐
                          // 영역 수정 중이든 아니든 같은 범위·같은 규칙 (수정을 끄면 폭·글자 크기·방향이 바뀌었음)
                          const { maxCqi, maxCqh } = estimateFontRatios(result, [top0, left0, bottom0, right0]);
                          const boxStyle = boxStyleFor(result);

                          // 홀쭉한 영역(말풍선 없는 세로 한 줄 글자)은 가로로 쓰면 흰 영역을 넘치므로 세로쓰기
                          const boxPixelWidth = (boxWidth / 1000) * pageWidth;
                          const boxPixelHeight = (boxHeight / 1000) * pageHeight;
                          // 상자 크기와 상관없이 페이지 기준 글자 크기 이하로 (직접 그린·옮긴 영역도 상자를 꽉 채우도록 키우지 않음),
                          // 상자에 안 들어가도 기준 크기의 80%까지만 줄이고 그다음은 상자를 넘침
                          const maxFont = Math.max(OVERLAY_STYLE.minFontPx * scale, maxFontOf(result));
                          const minFont = fontFloor(OVERLAY_STYLE.minFontPx * scale, maxFont);
                          // 방향 판단은 절대 하한(10px)으로 — 줄이는 하한(기준의 80%)으로 보면 조금 좁은 상자도 세로쓰기로 바뀌었음
                          const textDirection = resolveTextDirection(result, boxPixelWidth, boxPixelHeight, OVERLAY_STYLE.minFontPx * scale, 1);
                          const verticalLayout = textDirection === 'vertical'
                            ? layoutVerticalText(result.translated_text, boxPixelWidth, boxPixelHeight, minFont, maxFont, 1)
                            : null;

                          // 모서리 둥글기: 말풍선마다 고른 값(노란 손잡이), 없으면 기본
                          const radius = cornerRadiusPx(result, boxPixelWidth, boxPixelHeight, OVERLAY_STYLE.radiusPx);
                          const textContent = verticalLayout ? (
                            <VerticalBubbleText layout={verticalLayout} radius={cornerRadiusPx(result, verticalLayout.width, verticalLayout.height, OVERLAY_STYLE.radiusPx)} />
                          ) : (
                            <span
                              className="bg-white text-gray-900 flex flex-col items-center justify-center"
                              style={{
                                fontSize: `clamp(${minFont}px, min(${maxCqi}cqi, ${maxCqh}cqh), ${maxFont}px)`,
                                fontWeight: OVERLAY_STYLE.fontWeight,
                                lineHeight: OVERLAY_STYLE.lineHeight,
                                // 어절 단위로 줄바꿈하고, 한 어절이 줄보다 길 때만 overflowWrap이 글자 단위로 자동으로 끊음
                                wordBreak: 'keep-all',
                                whiteSpace: 'pre-wrap',
                                overflowWrap: 'break-word',
                                // 줄 길이를 고르게 (이미지 저장은 koreanLineBreak.balancedWrap)
                                textWrap: 'balance',
                                textAlign: 'center',
                                letterSpacing: `${OVERLAY_STYLE.letterSpacingEm}em`,
                                minWidth: '100%',
                                maxWidth: `${boxStyle.maxWidthRatio * 100}%`,
                                minHeight: '100%',
                                padding: `${OVERLAY_STYLE.paddingYPx}px ${boxStyle.paddingXPx}px`,
                                borderRadius: `${radius}px`,
                              }}
                            >
                              {result.translated_text}
                            </span>
                          );

                          if (isEditingBoxes) {
                            return (
                              <BoxEditor
                                key={result.id}
                                initialBox={[top0, left0, bottom0, right0]}
                                onChange={(newBox: Box2d) => onBoxChange(imgIndex, result.id, newBox)}
                                displayMode="cover"
                                onToggleDisplayMode={() => onToggleDisplayMode(imgIndex, result.id, displayMode)}
                                textDirection={textDirection}
                                onToggleTextDirection={() => onSetTextDirection(imgIndex, result.id, textDirection === 'vertical' ? 'horizontal' : 'vertical')}
                                cornerRadiusPx={radius}
                                onCornerRadiusChange={(ratio, wholePage) => onSetCornerRadius(imgIndex, result.id, ratio, wholePage)}
                                onDelete={() => onDelete(imgIndex, result.id)}
                                onReread={() => onReread(imgIndex, result.id)}
                                {...bubbleEditProps}
                              >
                                {textContent}
                              </BoxEditor>
                            );
                          }

                          return (
                            <div
                              key={result.id}
                              className="absolute flex flex-col items-center justify-center pointer-events-auto"
                              style={{ top, left, height, width, containerType: 'size', zIndex: 20 }}
                            >
                              {textContent}
                            </div>
                          );
                        }

                        return (
                          <div
                            key={result.id}
                            onMouseEnter={() => onHoverBubble({ imageIndex: imgIndex, bubbleIndex })}
                            onMouseLeave={() => onHoverBubble(null)}
                            className={`absolute border-2 cursor-crosshair transition-all duration-200 rounded-sm pointer-events-auto ${
                              isHovered
                                ? 'border-yellow-400 bg-yellow-400/30 z-30 shadow-[0_0_20px_rgba(250,204,21,0.8)]'
                                : 'border-transparent bg-white/1 hover:border-blue-300 hover:bg-blue-300/20 z-20'
                            }`}
                            style={{ top, left, height, width }}
                          />
                        );
                      })}
                    </div>

                    <button
                      onClick={(e) => { e.stopPropagation(); onDownloadPage(imgIndex); }}
                      onMouseDown={(e) => e.stopPropagation()}
                      className="absolute top-4 right-4 bg-black bg-opacity-60 hover:bg-blue-600 text-white p-2 rounded-full shadow-lg opacity-0 group-hover:opacity-100 transition-opacity z-50 flex items-center gap-2"
                      title="이 페이지를 번역이 입혀진 이미지로 다운로드"
                    >
                      <Download size={20} />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="flex-1 min-w-[3rem]"></div>
          </div>
          <div className="flex-1 min-h-[3rem]"></div>
        </div>
      </div>

      {footer}
    </div>
  );
}

/**
 * [배치 통계] 페이지마다 번역문을 어떻게 놓았는지 콘솔에 요약 (말풍선 안착률을 보고 다음 개선 순서를 정하려고).
 * 말풍선 모양 계산이 끝난 페이지만, 내용이 바뀌었을 때만 한 번 찍음
 */
function logPlacement(
  src: string,
  imgIndex: number,
  results: TranslationResult[],
  detectionOf: (result: TranslationResult) => BubbleDetection | undefined,
  modeOf: (result: TranslationResult) => DisplayMode,
  planOf: (result: TranslationResult) => BubblePlan,
) {
  if (results.length === 0 || results.some(r => !detectionOf(r))) return;
  const counts = { 말풍선가로: 0, 말풍선세로: 0, 원문만지움: 0, 연리지나눔: 0, 넘침: 0, 네모상자: 0, 말풍선없음옆에: 0, 효과음등작게: 0 };
  const failures: Record<string, number> = {};
  for (const result of results) {
    const detection = detectionOf(result)!;
    if (!detection.shape) failures[detection.failure] = (failures[detection.failure] ?? 0) + 1;
    if (modeOf(result) === 'tag') {
      if (!result.display_mode && !detection.shape && NO_BUBBLE_FAILURES.has(detection.failure)) counts.말풍선없음옆에++;
      else counts.효과음등작게++;
      continue;
    }
    const plan = planOf(result);
    if (plan.kind === 'box') {
      counts.네모상자++;
      continue;
    }
    if ([plan.fit, ...(plan.more ?? []).map(m => m.fit)].some(f => f.layout.overflow)) counts.넘침++;
    if (plan.more?.length) counts.연리지나눔++;
    if (plan.source === 'erase') counts.원문만지움++;
    else if (plan.fit.direction === 'vertical') counts.말풍선세로++;
    else counts.말풍선가로++;
  }
  const summary = Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`).join(' · ');
  const failureText = Object.entries(failures).map(([k, n]) => `${k} ${n}`).join(', ');
  const line = `${summary}${failureText ? ` (모양 못 찾은 이유: ${failureText})` : ''}`;
  if (loggedPlacement.get(src) === line) return;
  loggedPlacement.set(src, line);
  console.info(`[배치] ${imgIndex + 1}쪽 ${results.length}개 — ${line}`);
}
