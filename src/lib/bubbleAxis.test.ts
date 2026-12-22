import { describe, expect, it } from 'vitest';
import { alignToAxis, layoutBubbleText } from './bubbleLayout';
import type { BubbleShape } from './bubbleShape';

describe('alignToAxis — 줄을 한 세로축에 가운데 맞춤', () => {
  it('아래쪽 말풍선 오른편이 그림에 먹혀도 줄이 계단처럼 밀리지 않는다', () => {
    // 위 세 줄은 [0, 200], 아래 두 줄은 오른쪽이 먹혀 [0, 160] — 예전엔 가운데가 100 → 80으로 계단
    const spans: [number, number][] = [[0, 200], [0, 200], [0, 200], [0, 160], [0, 160]];
    const xs = alignToAxis([120, 100, 110, 70, 80], spans, 8);
    expect(new Set(xs.map(x => Math.round(x))).size).toBe(1);
    xs.forEach((x, i) => {
      const w = [120, 100, 110, 70, 80][i];
      expect(x - w / 2).toBeGreaterThanOrEqual(spans[i][0] + 8 - 1e-6);
      expect(x + w / 2).toBeLessThanOrEqual(spans[i][1] - 8 + 1e-6);
    });
  });

  it('한 축으로 안 되면 벗어나는 줄만 안쪽으로 밀어 넣는다', () => {
    const spans: [number, number][] = [[100, 300], [0, 140]];
    const xs = alignToAxis([180, 120], spans, 5);
    expect(xs[0]).toBeCloseTo(195); // 안쪽 [195, 205] 중 축(148)에 가장 가까운 자리
    expect(xs[1]).toBeCloseTo(75);
  });

  it('대칭 말풍선에서는 예전처럼 가운데', () => {
    const xs = alignToAxis([50, 80, 50], [[20, 180], [0, 200], [20, 180]], 5);
    xs.forEach(x => expect(x).toBeCloseTo(100));
  });
});

describe('layoutBubbleText — 한쪽이 그림에 가려진 말풍선', () => {
  const measure = (t: string, f: number) => Array.from(t).reduce((a, c) => a + (c === '\u200b' ? 0 : /[ .,!?]/.test(c) ? 0.3 : 0.9), 0) * f;

  /** 위·왼쪽은 칸 테두리에 잘리고, cut 아래로는 오른쪽이 얼굴에 가려진 둥근 말풍선 */
  const hiddenBubble = (cut: number, slope: number): BubbleShape => {
    const rows: ([number, number] | null)[] = [];
    let sx = 0, sy = 0, n = 0;
    for (let y = 38; y < 186; y++) {
      const half = 72 * Math.sqrt(Math.max(0, 1 - ((y - 110) / 78) ** 2));
      const left = Math.max(436, 505 - half);
      const right = y > cut ? Math.min(505 + half, 508 - (y - cut) * slope) : 505 + half;
      if (right - left < 4) { rows.push(null); continue; }
      rows.push([left, right]);
      sx += ((left + right) / 2) * (right - left); sy += y * (right - left); n += right - left;
    }
    return { top: 38, rowHeight: 1, rows, centerX: sx / n, centerY: sy / n } as BubbleShape;
  };

  it.each([[105, 0.4, 12], [105, 0.4, 14], [115, 0.4, 14], [95, 0.3, 12], [125, 0.8, 14]])('줄이 계단처럼 밀리지 않는다 (cut %d, slope %d, font %d)', (cut, slope, font) => {
    const layout = layoutBubbleText('요즘 상식으로 보면 조금 벗어났다고 할 수도 있지만..', hiddenBubble(cut, slope), 1000, 1000, measure, 9, font)!;
    const xs = layout.lines.map(l => l.cx);
    // 줄 끝 문장부호 보정(반 글자 안쪽)만 남음 — 예전엔 35px 가까이 벌어졌음
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(layout.fontSize / 2);
    expect(layout.fontSize).toBeGreaterThanOrEqual(font * 0.75);
  });
});

describe('layoutBubbleText — 넓은 말풍선의 오른쪽 아래가 머리에 가려짐', () => {
  const measure = (t: string, f: number) => Array.from(t).reduce((a, c) => a + (c === '\u200b' ? 0 : /[ .,!?]/.test(c) ? 0.3 : 0.9), 0) * f;
  /** 위(높이 60)는 폭 220, 그 아래(높이 50)는 왼쪽 120만 남은 ㄱ자 모양 */
  const rows: [number, number][] = [];
  for (let y = 0; y < 110; y++) rows.push(y < 60 ? [100, 320] : [100, 220]);
  const area = rows.reduce((a, [l, r]) => a + r - l, 0);
  const shape: BubbleShape = {
    top: 100, rowHeight: 1, rows,
    centerX: rows.reduce((a, [l, r]) => a + ((l + r) / 2) * (r - l), 0) / area,
    centerY: 100 + rows.reduce((a, [l, r], y) => a + (y + 0.5) * (r - l), 0) / area,
  };

  it.each([11, 12, 13])('좁은 왼쪽 아래로 몰리지 않고 말풍선 가운데 가까이 놓인다 (font %d)', font => {
    const layout = layoutBubbleText('저한테 볼일 있으시면 빨리 끝내 주세요. 집에 가고 싶어요.', shape, 1000, 1000, measure, font * 0.8, font)!;
    const middle = layout.lines.reduce((a, l) => a + l.cx, 0) / layout.lines.length;
    expect(Math.abs(middle - shape.centerX)).toBeLessThan(font * 1.5);
    expect(layout.fontSize).toBeGreaterThanOrEqual(font * 0.8 - 1e-6);
    for (const l of layout.lines) {
      const half = measure(l.text, layout.fontSize) / 2;
      for (let y = Math.floor(l.top); y < Math.floor(l.top + layout.lineHeight); y++) {
        expect(l.cx - half).toBeGreaterThanOrEqual(rows[y - 100][0]);
        expect(l.cx + half).toBeLessThanOrEqual(rows[y - 100][1]);
      }
    }
  });
});
