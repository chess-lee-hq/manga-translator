import { effectiveDisplayMode, layoutTags, TAG_STYLE, wantsBubbleFit } from './bubbleDisplay';
import { BUBBLE_FIT, fillOutline, fontFloor, planBubble, uniformFontTargets, type BubbleFit, type BubblePlan } from './bubbleLayout';
import { glyphMaskCanvas } from './glyphMaskImage';
import { inkCenterShiftEm } from './koreanLineBreak';
import { isPaint, paintRadiusPx, translationsOnly } from './paint';
import { detectPageBubbleShapes, type BubbleDetection } from './bubbleShape';
import type { TranslationResult } from './gemini';
import { loadImage } from './imageUtils';
import { getOverlayFontVersion } from './translationOptions';
import {
  boxStyleFor, columnUnits, cornerRadiusPx, createTextMeasurer, estimateFontRatios, getDisplayBox, layoutOverlayText, layoutVerticalText, OVERLAY_STYLE, overlayFontSize,
  resolveTextDirection, VERTICAL_CORNER_OFFSET, VERTICAL_TEXT, type VerticalCell, type VerticalLayout,
} from './overlayLayout';

/** 저장 이미지 목표 높이. 원본이 이보다 작으면 최대 MAX_EXPORT_SCALE배까지 키워 글자를 선명하게 그림 */
const EXPORT_TARGET_HEIGHT = 2400;
const MAX_EXPORT_SCALE = 3;
/** 브라우저 캔버스 한계를 넘지 않도록 출력 픽셀 수 상한 */
const MAX_EXPORT_PIXELS = 16_000_000;
const DEFAULT_FONT_FAMILY = 'ui-sans-serif, system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

/** 저장 해상도 배율: 원본 높이가 목표보다 작으면 키우되 최대 3배, 전체 픽셀 수 상한 이내 */
export function getExportScale(width: number, height: number): number {
  const byHeight = EXPORT_TARGET_HEIGHT / height;
  const byPixels = Math.sqrt(MAX_EXPORT_PIXELS / (width * height));
  return Math.max(1, Math.min(MAX_EXPORT_SCALE, byHeight, byPixels));
}

export interface RenderPageOptions {
  /** 화면에서 이 페이지가 그려진 높이 (CSS px, 뷰어 배율 포함). 글자 크기를 화면과 같은 비율로 맞추는 기준 */
  displayPageHeight: number;
  /** 뷰어 배율. 글자 최소·최대 크기와 작은 딱지는 배율에 비례, 덮기 상자의 여백·모서리는 배율과 무관 (화면 규칙과 동일) */
  viewScale: number;
  /** 화면과 같은 글꼴 */
  fontFamily?: string;
  /** 있으면 이미지 가운데에 작게 넣는 워터마크 글 (번역 옵션에서 켬) */
  watermark?: string;
}

/** 워터마크 크기: 이미지 짧은 변 대비 (크지 않게) */
export const WATERMARK_STYLE = { fontRatio: 0.035, alpha: 0.35 } as const;

/** 이미지 가운데에 반투명 회색 글씨 + 옅은 흰 테두리 (흰 바탕·그림 위 모두에서 읽히되 눈에 띄지 않게) */
function drawWatermark(ctx: CanvasRenderingContext2D, text: string, width: number, height: number, fontFamily: string) {
  const fontSize = Math.max(10, Math.min(width, height) * WATERMARK_STYLE.fontRatio);
  ctx.save();
  ctx.font = `600 ${fontSize}px ${fontFamily}`;
  ctx.letterSpacing = '0px';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = fontSize * 0.18;
  ctx.strokeStyle = `rgba(255, 255, 255, ${WATERMARK_STYLE.alpha})`;
  ctx.strokeText(text, width / 2, height / 2);
  ctx.fillStyle = `rgba(0, 0, 0, ${WATERMARK_STYLE.alpha})`;
  ctx.fillText(text, width / 2, height / 2);
  ctx.restore();
}

/** 흰 상자 + 그림자. shadow 값은 좌표 변환을 받지 않으므로 호출하는 쪽에서 출력 배율을 곱해 넘김 */
function drawBubbleBox(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number, shadowBlur: number, shadowOffsetY: number) {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.15)';
  ctx.shadowBlur = shadowBlur;
  ctx.shadowOffsetY = shadowOffsetY;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, Math.min(radius, width / 2, height / 2));
  ctx.fill();
  ctx.restore();
}

/** 여러 줄을 (cx, cy) 중심으로 그림. CSS 줄 높이 안에서 글꼴 ascent/descent 기준 세로 중앙 (half-leading) */
function drawTextLines(ctx: CanvasRenderingContext2D, lines: string[], cx: number, cy: number, fontSize: number, setFont: (size: number) => void) {
  setFont(fontSize);
  ctx.fillStyle = '#111827';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const metrics = ctx.measureText('가');
  const ascent = metrics.fontBoundingBoxAscent || fontSize * 0.88;
  const descent = metrics.fontBoundingBoxDescent || fontSize * 0.12;
  const lineHeight = fontSize * OVERLAY_STYLE.lineHeight;
  const textTop = cy - (lines.length * lineHeight) / 2;
  lines.forEach((line, i) => {
    const baseline = textTop + i * lineHeight + (lineHeight - (ascent + descent)) / 2 + ascent;
    ctx.fillText(line, cx, baseline);
  });
}

/**
 * 세로쓰기 한 칸을 (x, cy) 가운데에 그림. 화면 VerticalGlyph와 같은 규칙:
 * 말줄임·물결·괄호는 90도 눕히고, 마침표·쉼표는 칸의 오른쪽 위로
 */
function drawVerticalCell(ctx: CanvasRenderingContext2D, cell: VerticalCell, x: number, cy: number, fontSize: number) {
  if (cell.text === ' ') return;
  if (cell.kind === 'rotate') {
    ctx.save();
    ctx.translate(x, cy);
    ctx.rotate(Math.PI / 2);
    ctx.fillText(cell.text, 0, 0);
    ctx.restore();
    return;
  }
  if (cell.kind === 'corner') {
    ctx.fillText(cell.text, x + VERTICAL_CORNER_OFFSET.x * fontSize, cy + VERTICAL_CORNER_OFFSET.y * fontSize);
    return;
  }
  ctx.fillText(cell.text, x, cy);
}

/** 열 하나를 위에서부터 그림 (칸마다 높이가 다를 수 있음: 띄어쓰기는 반 칸) */
function drawVerticalColumn(ctx: CanvasRenderingContext2D, cells: VerticalCell[], x: number, top: number, cellHeight: number, fontSize: number) {
  let y = top;
  for (const cell of cells) {
    const height = cellHeight * cell.size;
    drawVerticalCell(ctx, cell, x, y + height / 2, fontSize);
    y += height;
  }
}

/** 원본 말풍선 모양(또는 타원)대로 흰색으로 지우고, 정해진 자리에 번역문을 그림 (화면 BubbleFitText와 같은 배치) */
function drawBubbleFit(ctx: CanvasRenderingContext2D, fit: BubbleFit, setFont: (size: number) => void, inkShiftEm = 0) {
  const outline = fillOutline(fit.layout.fill);
  // 원문 글자 획 마스크로 지운 칸은 칠할 모양이 비어 있음
  if (outline.length > 0) {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    outline.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  if (fit.direction === 'vertical') {
    const layout = fit.layout;
    setFont(layout.fontSize);
    ctx.letterSpacing = '0px'; // 한 글자씩 그리므로 자간은 쓰지 않음
    ctx.fillStyle = '#111827';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const column of layout.columns) drawVerticalColumn(ctx, column.cells, column.cx, column.top, layout.cellHeight, layout.fontSize);
    return;
  }

  const layout = fit.layout;
  setFont(layout.fontSize);
  ctx.fillStyle = '#111827';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const metrics = ctx.measureText('가');
  const ascent = metrics.fontBoundingBoxAscent || layout.fontSize * 0.88;
  const descent = metrics.fontBoundingBoxDescent || layout.fontSize * 0.12;
  // 흰색 밖으로 넘친 글자도 그림 위에서 읽히도록 흰 테두리 먼저 (화면의 text-shadow와 같은 역할)
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = layout.fontSize * 0.2;
  ctx.lineJoin = 'round';
  for (const line of layout.lines) {
    // 한글 글자(잉크)가 줄 가운데에 오도록 (화면 BubbleFitText와 같은 보정)
    const baseline = line.top + (layout.lineHeight - (ascent + descent)) / 2 + ascent + inkShiftEm * layout.fontSize;
    ctx.strokeText(line.text, line.cx, baseline);
    ctx.fillText(line.text, line.cx, baseline);
  }
}

/** 세로쓰기: 첫 열을 가장 오른쪽에 두고 글자를 한 칸씩 아래로 그림 */
function drawVerticalColumns(ctx: CanvasRenderingContext2D, layout: VerticalLayout, cx: number, cy: number, setFont: (size: number) => void) {
  setFont(layout.fontSize);
  ctx.letterSpacing = '0px'; // 한 글자씩 그리므로 자간은 쓰지 않음
  ctx.fillStyle = '#111827';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const cellHeight = layout.fontSize * VERTICAL_TEXT.cellHeight;
  const columnWidth = layout.fontSize * VERTICAL_TEXT.columnWidth;
  const totalWidth = layout.columns.length * columnWidth;

  layout.columns.forEach((column, columnIndex) => {
    const x = cx + totalWidth / 2 - columnWidth * (columnIndex + 0.5);
    const columnHeight = columnUnits(column) * cellHeight;
    drawVerticalColumn(ctx, column, x, cy - columnHeight / 2, cellHeight, layout.fontSize);
  });
}

/** 흰색 덧칠: 그린 자리 그대로 흰 네모, 모서리는 고른 둥글기 (화면 MangaViewer와 같은 모양) */
function drawPaints(ctx: CanvasRenderingContext2D, paints: TranslationResult[], width: number, height: number) {
  if (paints.length === 0) return;
  ctx.save();
  ctx.fillStyle = '#ffffff';
  for (const paint of paints) {
    const [ymin, xmin, ymax, xmax] = paint.box_2d;
    const x = (xmin / 1000) * width;
    const y = (ymin / 1000) * height;
    const w = ((xmax - xmin) / 1000) * width;
    const h = ((ymax - ymin) / 1000) * height;
    if (!(w > 0 && h > 0)) continue;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, paintRadiusPx(paint, w, h));
    ctx.fill();
  }
  ctx.restore();
}

/**
 * 페이지의 글을 어떻게 놓을지 계산 (그리기 없음). 이미지 저장과 저장 전 점검이 같은 결과를 쓰도록 한곳에 둠
 */
function planPageText(image: HTMLImageElement, results: TranslationResult[], width: number, height: number, options: RenderPageOptions, measure: ReturnType<typeof createTextMeasurer>['measure']) {
  // 화면 CSS 1px이 원본 이미지에서 몇 px인지
  const cssPx = height / Math.max(1, options.displayPageHeight);
  // 원본 말풍선 모양 (화면과 같은 규칙으로 찾음). 말풍선이 없는 글자를 옆에 붙이는 판단에도 쓰므로
  // 직접 표시 방식을 고르지 않은 항목이 하나라도 있으면 픽셀을 읽음
  let shapes: Record<string, BubbleDetection> = {};
  if (results.some(r => wantsBubbleFit(r) || (r.display_mode !== 'cover' && r.display_mode !== 'tag'))) {
    try {
      shapes = detectPageBubbleShapes(image, results);
    } catch (error) {
      console.warn('저장 중 말풍선 모양 찾기 실패 — 둥근 사각형으로 그립니다:', error);
    }
  }

  const modeOf = (result: TranslationResult) => effectiveDisplayMode(result, shapes[result.id]);

  // 글자 크기: 화면과 같은 규칙으로 페이지 기준 크기 하나에 통일 (원문이 확실히 큰 대사만 크게)
  const fontTargets = uniformFontTargets(
    results.filter(r => modeOf(r) === 'cover').map(r => ({ id: r.id, glyph: shapes[r.id]?.glyph, edited: r.is_edited_box })),
    height,
    BUBBLE_FIT.minFontPx * options.viewScale * cssPx,
    BUBBLE_FIT.maxEmphasisPx * options.viewScale * cssPx,
    true,
  );
  const bubbleMaxFont = (result: TranslationResult) => fontTargets.get(result.id) ?? BUBBLE_FIT.maxFontPx * options.viewScale * cssPx;

  const planOf = (result: TranslationResult): BubblePlan => {
    const fitMin = BUBBLE_FIT.minFontPx * options.viewScale * cssPx;
    return planBubble(result, shapes[result.id], width, height, measure, fitMin, bubbleMaxFont(result), fontFloor(fitMin, bubbleMaxFont(result)));
  };
  return { modeOf, bubbleMaxFont, planOf };
}

/** 넘침 점검 결과. 번역 배열이 그대로면(고치지 않은 페이지) 다시 계산하지 않음 */
const overflowCache = new WeakMap<TranslationResult[], { key: string; ids: string[] }>();

/** 저장했을 때 최소 글자로도 말풍선 밖으로 넘치는 번역의 id (화면의 "넘침" 표시와 같은 기준) */
export async function findOverflowingBubbles(src: string, allResults: TranslationResult[], options: RenderPageOptions): Promise<string[]> {
  const results = translationsOnly(allResults);
  if (results.length === 0) return [];
  const key = `${src}|${options.displayPageHeight}|${options.viewScale}|${options.fontFamily}|${getOverlayFontVersion()}`;
  const cached = overflowCache.get(allResults);
  if (cached?.key === key) return cached.ids;

  const image = await loadImage(src);
  const { measure } = createTextMeasurer(options.fontFamily || DEFAULT_FONT_FAMILY);
  const { modeOf, planOf } = planPageText(image, results, image.naturalWidth, image.naturalHeight, options, measure);
  const ids = results.filter(result => {
    if (modeOf(result) === 'tag') return false;
    const plan = planOf(result);
    return plan.kind === 'fit' && [plan.fit, ...(plan.more ?? []).map(m => m.fit)].some(fit => fit.layout.overflow);
  }).map(r => r.id);
  overflowCache.set(allResults, { key, ids });
  return ids;
}

/**
 * 이미지 위에 번역을 화면 덮어쓰기와 같은 규칙으로 그립니다. (덮기 말풍선 + 효과음용 작은 딱지)
 * 원본이 작으면 고해상도로 키워 그리므로 화면(레티나)보다 흐려 보이지 않습니다.
 */
export async function renderTranslatedPage(src: string, allResults: TranslationResult[], options: RenderPageOptions): Promise<HTMLCanvasElement> {
  // 흰색 덧칠은 원본 바로 위에 먼저 칠하고(화면처럼 번역문 아래), 번역 배치에서는 뺌
  const paints = allResults.filter(isPaint);
  const results = translationsOnly(allResults);
  const image = await loadImage(src);
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const outputScale = getExportScale(width, height);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * outputScale);
  canvas.height = Math.round(height * outputScale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('캔버스를 만들 수 없습니다.');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // 이후 모든 좌표는 원본 이미지 기준으로 그리고, 캔버스가 출력 배율만큼 키움
  ctx.scale(canvas.width / width, canvas.height / height);
  ctx.drawImage(image, 0, 0, width, height);
  drawPaints(ctx, paints, width, height);

  // 화면 CSS 1px이 원본 이미지에서 몇 px인지
  const cssPx = height / Math.max(1, options.displayPageHeight);
  const minFont = OVERLAY_STYLE.minFontPx * options.viewScale * cssPx;
  const { measure, setFont } = createTextMeasurer(options.fontFamily || DEFAULT_FONT_FAMILY, ctx);
  const inkShift = inkCenterShiftEm(options.fontFamily || DEFAULT_FONT_FAMILY, OVERLAY_STYLE.fontWeight);

  const { modeOf, bubbleMaxFont, planOf } = planPageText(image, results, width, height, options, measure);

  // 1) 원문을 덮는 말풍선
  for (const result of results) {
    if (modeOf(result) === 'tag') continue;

    const plan = planOf(result);
    if (plan.kind === 'fit') {
      // 원문 글자 획만 종이 색으로 지움 (원본 해상도 좌표 그대로)
      const maskCanvas = plan.mask ? glyphMaskCanvas(plan.mask) : null;
      if (plan.mask && maskCanvas) ctx.drawImage(maskCanvas, plan.mask.x, plan.mask.y);
      drawBubbleFit(ctx, plan.fit, setFont, inkShift);
      for (const extra of plan.more ?? []) drawBubbleFit(ctx, extra.fit, setFont, inkShift);
      continue;
    }

    const displayBox = getDisplayBox(result);
    const boxStyle = boxStyleFor(result);
    const [ymin, xmin, ymax, xmax] = displayBox;
    const boxWidth = ((xmax - xmin) / 1000) * width;
    const boxHeight = ((ymax - ymin) / 1000) * height;
    if (!(boxWidth > 0 && boxHeight > 0)) continue;

    const text = result.translated_text ?? '';
    // 상자 크기와 상관없이 페이지 기준 글자 크기 이하로 (화면과 같은 규칙)
    const boxMaxFont = Math.max(minFont, bubbleMaxFont(result));
    // 상자에 안 들어가도 기준 크기의 80%까지만 줄임 (화면과 같은 규칙)
    const boxMinFont = fontFloor(minFont, boxMaxFont);
    const cx = ((xmin + xmax) / 2 / 1000) * width;
    const cy = ((ymin + ymax) / 2 / 1000) * height;
    // 원문을 덮는 상자는 그림자 없이 (사용자 요청 — 말풍선 밖 작은 딱지만 그림자)
    const shadowBlur = 0;
    const shadowOffsetY = 0;

    // 홀쭉한 박스(말풍선 없는 세로 한 줄 글자)는 세로쓰기로
    if (resolveTextDirection(result, boxWidth, boxHeight, minFont, cssPx) === 'vertical') {
      const layout = layoutVerticalText(text, boxWidth, boxHeight, boxMinFont, boxMaxFont, cssPx);
      drawBubbleBox(ctx, cx - layout.width / 2, cy - layout.height / 2, layout.width, layout.height, cornerRadiusPx(result, layout.width, layout.height, OVERLAY_STYLE.radiusPx * cssPx), shadowBlur, shadowOffsetY);
      drawVerticalColumns(ctx, layout, cx, cy, setFont);
      continue;
    }

    const fontSize = overlayFontSize(estimateFontRatios({ translated_text: text }, displayBox), boxWidth, boxHeight, boxMinFont, boxMaxFont);
    const layout = layoutOverlayText(text, boxWidth, boxHeight, fontSize, true, t => measure(t, fontSize), cssPx, boxStyle);
    // 둥글기는 화면처럼 영역 크기 기준 (흰 상자가 영역보다 커져도 같은 모서리)
    drawBubbleBox(ctx, cx - layout.width / 2, cy - layout.height / 2, layout.width, layout.height, cornerRadiusPx(result, boxWidth, boxHeight, OVERLAY_STYLE.radiusPx * cssPx), shadowBlur, shadowOffsetY);
    drawTextLines(ctx, layout.lines, cx, cy, fontSize, setFont);
  }

  // 2) 효과음 등 원문은 두고 바깥에 붙이는 작은 딱지
  const tagUnit = cssPx * options.viewScale;
  const tags = layoutTags(results, width, height, tagUnit, measure, modeOf);
  for (const result of results) {
    const tag = tags[result.id];
    if (!tag) continue;
    const { x, y, width: w, height: h } = tag.rect;
    drawBubbleBox(
      ctx, x, y, w, h,
      TAG_STYLE.radiusPx * tagUnit * tag.scale,
      OVERLAY_STYLE.shadowBlurPx * tagUnit * tag.scale * outputScale,
      OVERLAY_STYLE.shadowOffsetYPx * tagUnit * tag.scale * outputScale,
    );
    drawTextLines(ctx, tag.lines, x + w / 2, y + h / 2, tag.fontSize, setFont);
  }

  // 3) 워터마크 (맨 위)
  if (options.watermark) drawWatermark(ctx, options.watermark, width, height, options.fontFamily || DEFAULT_FONT_FAMILY);

  return canvas;
}

export function exportFormatFor(mimeType: string): { type: string; ext: string; quality?: number } {
  return mimeType === 'image/png'
    ? { type: 'image/png', ext: 'png' }
    : { type: 'image/jpeg', ext: 'jpg', quality: 0.95 };
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('이미지 변환에 실패했습니다.'))), type, quality);
  });
}
