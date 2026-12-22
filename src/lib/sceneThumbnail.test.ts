import { describe, expect, it } from 'vitest';
import { placeSceneMarks } from './sceneThumbnail';

const box = (xmin: number, ymin: number, xmax: number, ymax: number) => ({ xmin, ymin, xmax, ymax });

describe('placeSceneMarks — 장면 이미지의 말풍선 번호 자리', () => {
  it('축소한 말풍선 가운데에 격자 칸 번호 그대로 놓는다 (묶음 둘째 페이지는 7번부터일 수 있음)', () => {
    expect(placeSceneMarks([{ id: 7, box: box(100, 200, 300, 400) }], 0.5, 400, 500, 10)).toEqual([{ id: 7, x: 100, y: 150 }]);
  });

  it('가까운 말풍선끼리 번호표가 겹치지 않고, 이미지 밖으로 나가지 않는다', () => {
    const marks = [1, 2, 3, 4].map(id => ({ id, box: box(0, 0, 10 + id, 10) }));
    const placed = placeSceneMarks(marks, 1, 300, 300, 10);
    placed.forEach((a, i) => {
      expect(a.x).toBeGreaterThanOrEqual(10);
      expect(a.y).toBeGreaterThanOrEqual(10);
      placed.slice(i + 1).forEach(b => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(19.9));
    });
  });
});
