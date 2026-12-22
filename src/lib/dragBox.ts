import type { Box2d } from '../types';

/** 크기를 줄일 때 남기는 최소 너비·높이 (0~1000 좌표) */
const MIN_SIZE = 10;

/**
 * 영역 상자를 화면에서 (dxPx, dyPx)만큼 끌었을 때의 새 좌표(0~1000). page는 페이지가 화면에 그려진 크기.
 * 페이지 크기를 알 수 없으면(0) null — 0으로 나눠 망가진 좌표가 저장되지 않게 함
 */
export function dragBox(start: Box2d, type: 'move' | 'resize', dxPx: number, dyPx: number, page: { width: number; height: number }): Box2d | null {
  if (!(page.width > 0 && page.height > 0)) return null;
  const dx = (dxPx / page.width) * 1000;
  const dy = (dyPx / page.height) * 1000;
  const [top, left, bottom, right] = start;
  return type === 'move'
    ? [top + dy, left + dx, bottom + dy, right + dx]
    : [top, left, Math.max(top + MIN_SIZE, bottom + dy), Math.max(left + MIN_SIZE, right + dx)];
}
