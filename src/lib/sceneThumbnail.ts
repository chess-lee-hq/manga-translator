import type { GridEngine } from './gridLayout';
import type { BoundingBox } from './yolo';

/**
 * [실험] 격자와 함께 보내는 "장면 이미지": 페이지 전체를 아주 작게 줄인 것.
 * 글자를 읽으라는 게 아니라 표정·상황·누가 누구에게 말하는지 파악하라는 용도라 작아도 됩니다.
 * 말풍선 자리마다 격자 칸 번호를 찍어, 몇 번 대사가 어느 인물 것인지 바로 이어 볼 수 있게 합니다.
 *
 * 크기는 엔진이 가장 싸게 계산하는 한도에 맞춤 (공개된 계산식 기준 추정):
 * - OpenAI: detail "low"는 크기와 관계없이 이미지당 85토큰 → 긴 변 512px
 * - Gemini: 양변 384px 이하면 이미지당 258토큰 → 긴 변 384px
 */
export const SCENE_MAX_SIDE: Record<GridEngine, number> = { openai: 512, gemini: 384 };
const SCENE_JPEG_QUALITY = 0.7;

/** 장면 이미지를 쓴 요청을 사용량 창에서 따로 집계할 때 붙는 이름 */
export const SCENE_USAGE_VARIANT = '장면';

/** 번호표 반지름 (축소된 이미지 px). 이보다 작으면 두 자리 숫자를 읽기 어려움 */
export const SCENE_MARK_RADIUS: Record<GridEngine, number> = { openai: 10, gemini: 8 };

export interface SceneMark {
  /** 격자 칸 번호 */
  id: number;
  box: Pick<BoundingBox, 'xmin' | 'ymin' | 'xmax' | 'ymax'>;
}

/** 번호표 놓을 자리: 말풍선 글자 영역 가운데. 앞 번호표와 겹치면 겹치지 않는 가장 가까운 자리로, 이미지 밖으로는 안 나감 */
export function placeSceneMarks(marks: SceneMark[], scale: number, width: number, height: number, radius: number): { id: number; x: number; y: number }[] {
  const placed: { id: number; x: number; y: number }[] = [];
  const clamp = (v: number, max: number) => Math.min(Math.max(v, radius), Math.max(radius, max - radius));
  for (const { id, box } of marks) {
    const cx = clamp(((box.xmin + box.xmax) / 2) * scale, width);
    const cy = clamp(((box.ymin + box.ymax) / 2) * scale, height);
    let spot = { x: cx, y: cy };
    const free = (x: number, y: number) => placed.every(p => Math.hypot(p.x - x, p.y - y) >= radius * 2 - 0.01);
    search: for (let distance = 0; distance <= radius * 4; distance += radius / 2) {
      for (let step = 0; step < 12; step++) {
        const angle = (step / 12) * Math.PI * 2;
        const x = clamp(cx + Math.cos(angle) * distance, width);
        const y = clamp(cy + Math.sin(angle) * distance, height);
        if (free(x, y)) { spot = { x, y }; break search; }
      }
    }
    placed.push({ id, ...spot });
  }
  return placed;
}

export function makeSceneThumbnail(image: HTMLImageElement, engine: GridEngine, marks: SceneMark[] = []): string | null {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!(width > 0 && height > 0)) return null;
  const scale = Math.min(1, SCENE_MAX_SIDE[engine] / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

  const radius = SCENE_MARK_RADIUS[engine];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { id, x, y } of placeSceneMarks(marks, scale, canvas.width, canvas.height, radius)) {
    ctx.beginPath();
    ctx.arc(x, y, radius - 0.5, 0, Math.PI * 2);
    ctx.fillStyle = '#d00000';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.round(radius * (id >= 10 ? 1.25 : 1.5))}px Arial, sans-serif`;
    ctx.fillText(String(id), x, y + 0.5);
  }
  return canvas.toDataURL('image/jpeg', SCENE_JPEG_QUALITY);
}
