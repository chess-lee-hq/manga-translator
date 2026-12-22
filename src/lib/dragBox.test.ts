import { describe, expect, it } from 'vitest';
import { dragBox } from './dragBox';

const page = { width: 500, height: 1000 };

describe('dragBox (영역 수정에서 끌기)', () => {
  it('이동은 크기를 그대로 두고, 화면 px을 페이지 비율로 바꾼다', () => {
    expect(dragBox([100, 100, 200, 300], 'move', 50, -20, page)).toEqual([80, 200, 180, 400]);
  });

  it('크기 조절은 왼쪽 위를 두고 끈 만큼만 바꾸고, 최소 크기를 남긴다', () => {
    expect(dragBox([100, 100, 200, 300], 'resize', 5, 10, page)).toEqual([100, 100, 210, 310]);
    expect(dragBox([100, 100, 200, 300], 'resize', -900, -900, page)).toEqual([100, 100, 110, 110]);
  });

  it('페이지 크기가 0이면 망가진 좌표를 만들지 않는다', () => {
    expect(dragBox([100, 100, 200, 300], 'resize', -5, 5, { width: 0, height: 0 })).toBeNull();
  });
});
