import { ArrowLeftRight, ArrowUpDown, Diamond, MessageCircle, ScanText, Scissors, Square, Tag, Trash2, Undo2 } from 'lucide-react';
import { useState, useRef, useEffect } from 'react';

interface BoxEditorProps {
  initialBox: [number, number, number, number];
  onChange: (newBox: [number, number, number, number]) => void;
  displayMode?: 'cover' | 'tag';
  onToggleDisplayMode?: () => void;
  textDirection?: 'horizontal' | 'vertical';
  onToggleTextDirection?: () => void;
  onDelete?: () => void;
  /** false면 크기 조절 손잡이 없이 이동만 가능 (지금은 항상 true — 딱지도 크기 조절을 지원) */
  resizable?: boolean;
  /** 있으면 툴바에 자동 배치로 되돌리는 버튼을 보여줌 */
  onResetPosition?: () => void;
  /** 원본 말풍선 모양에 맞춰 넣는 중인지 (말풍선을 찾은 항목에만 토글 표시) */
  bubbleFit?: boolean;
  onToggleBubbleFit?: () => void;
  /** 번역문이 넘친 항목: 박스 모서리에 주황 점 + 툴바에 "짧게 다시 번역" */
  warning?: string;
  onShorten?: () => void;
  /** 원문을 잘못 읽었을 때 이미지에서 고해상도로 다시 읽기 */
  onReread?: () => void;
  /**
   * 덮는 흰 상자의 지금 모서리 둥글기(화면 px). onCornerRadiusChange와 함께 주면 아래쪽 가장자리에 노란 손잡이(PPT 모서리 조절)를 보여 줌.
   * 끌면 짧은 변 대비 비율(0~0.5)로 알려 줌. Shift를 누른 채 놓으면 wholePage = true (그 페이지 전체에 적용)
   */
  cornerRadiusPx?: number;
  onCornerRadiusChange?: (ratio: number, wholePage: boolean) => void;
  /** 흰색 덧칠: 지금 모양과 네모 ↔ 마름모 전환 버튼 */
  paintShape?: 'rect' | 'diamond';
  onTogglePaintShape?: () => void;
  /** 삭제 버튼 설명 (기본: 이 번역 삭제하기) */
  deleteTitle?: string;
  children: React.ReactNode;
}

/** 툴바에 들어가는 작은 아이콘 버튼 (다크 배경 위에서 hover 시 밝아짐) */
function ToolbarButton({ onClick, title, danger, children }: { onClick: () => void; title: string; danger?: boolean; children: React.ReactNode }) {
  return (
    <button
      className={`p-1 rounded-full transition-colors cursor-pointer ${danger ? 'hover:bg-red-500/80' : 'hover:bg-white/25'}`}
      onPointerDown={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={title}
    >
      {children}
    </button>
  );
}

export function BoxEditor({
  initialBox, onChange, displayMode, onToggleDisplayMode,
  textDirection, onToggleTextDirection, onDelete, resizable = true, onResetPosition,
  bubbleFit, onToggleBubbleFit, warning, onShorten, onReread, cornerRadiusPx, onCornerRadiusChange, paintShape, onTogglePaintShape, deleteTitle, children,
}: BoxEditorProps) {
  /** 모서리 손잡이를 끄는 중의 둥글기 (화면 px) — 놓을 때 저장 */
  const [draggingRadius, setDraggingRadius] = useState<number | null>(null);

  const startCornerDrag = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const wrapper = wrapperRef.current;
    if (!wrapper || !onCornerRadiusChange) return;
    const rect = wrapper.getBoundingClientRect();
    const shorter = Math.max(1, Math.min(rect.width, rect.height));
    const startX = e.clientX;
    const startRadius = Math.min(shorter / 2, cornerRadiusPx ?? 0);
    let current = startRadius;
    setDraggingRadius(startRadius);
    const move = (ev: PointerEvent) => {
      current = Math.min(shorter / 2, Math.max(0, startRadius + ev.clientX - startX));
      setDraggingRadius(current);
    };
    const up = (ev: PointerEvent) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      setDraggingRadius(null);
      onCornerRadiusChange(Math.round((current / shorter) * 1000) / 1000, ev.shiftKey);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  };
  const shownRadius = draggingRadius ?? cornerRadiusPx;
  const [box, setBox] = useState<[number, number, number, number]>(initialBox);
  const boxRef = useRef(initialBox);
  useEffect(() => { boxRef.current = box; }, [box]);
  const isDragging = useRef(false);
  const isResizing = useRef(false);
  const startPos = useRef({ x: 0, y: 0 });
  const startBox = useRef([...initialBox] as [number, number, number, number]);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setBox(initialBox);
  }, [initialBox.join(',')]);

  const handlePointerDown = (e: React.PointerEvent, type: 'move' | 'resize') => {
    e.stopPropagation();
    e.preventDefault();
    if (type === 'move') isDragging.current = true;
    if (type === 'resize') isResizing.current = true;
    startPos.current = { x: e.clientX, y: e.clientY };
    startBox.current = [...box];
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
  };

  const handlePointerMove = (e: PointerEvent) => {
    if (!wrapperRef.current || !wrapperRef.current.parentElement) return;
    const rect = wrapperRef.current.parentElement.getBoundingClientRect();
    const dx = ((e.clientX - startPos.current.x) / rect.width) * 1000;
    const dy = ((e.clientY - startPos.current.y) / rect.height) * 1000;

    let newBox = [...startBox.current] as [number, number, number, number];
    if (isDragging.current) {
      newBox[0] += dy;
      newBox[1] += dx;
      newBox[2] += dy;
      newBox[3] += dx;
    } else if (isResizing.current) {
      newBox[2] = Math.max(newBox[0] + 10, newBox[2] + dy);
      newBox[3] = Math.max(newBox[1] + 10, newBox[3] + dx);
    }
    // 놓는 순간(pointerup)에 화면이 다시 그려지기 전이어도 마지막 위치가 저장되도록 바로 기억 (빠르게 끌어 놓으면 옮긴 위치가 저장되지 않았음)
    boxRef.current = newBox;
    setBox(newBox);
  };

  const handlePointerUp = () => {
    isDragging.current = false;
    isResizing.current = false;
    document.removeEventListener('pointermove', handlePointerMove);
    document.removeEventListener('pointerup', handlePointerUp);
    onChange(boxRef.current);
  };

  const top = `${(box[0] / 1000) * 100}%`;
  const left = `${(box[1] / 1000) * 100}%`;
  const height = `${((box[2] - box[0]) / 1000) * 100}%`;
  const width = `${((box[3] - box[1]) / 1000) * 100}%`;

  const hasToolbar = !!onTogglePaintShape || !!onToggleDisplayMode || !!onToggleBubbleFit || !!onToggleTextDirection || !!onShorten || !!onReread || !!onResetPosition || !!onDelete;

  return (
    <div
      ref={wrapperRef}
      className="absolute flex flex-col items-center justify-center pointer-events-auto outline outline-2 outline-indigo-500 bg-indigo-500/20 z-50 cursor-move hover:bg-indigo-500/30 transition-colors group"
      style={{ top, left, height, width, containerType: 'size' as any }}
      onPointerDown={(e) => handlePointerDown(e, 'move')}
    >
      {children}

      {/* 기능 버튼을 한 줄로 모은 작은 툴바. 코너마다 따로 흩어놓지 않아 작은 말풍선에서도 덜 어수선함 */}
      {hasToolbar && (
        <div
          className="absolute -top-3.5 left-1/2 -translate-x-1/2 flex items-center gap-0.5 bg-gray-900/90 text-white rounded-full shadow-md px-1 py-0.5 opacity-0 group-hover:opacity-100 transition-opacity z-50 whitespace-nowrap"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {onTogglePaintShape && (
            <ToolbarButton onClick={onTogglePaintShape} title={paintShape === 'diamond' ? '흰 마름모 → 누르면 흰 네모로' : '흰 네모 → 누르면 흰 마름모로'}>
              {paintShape === 'diamond' ? <Diamond size={12} /> : <Square size={12} />}
            </ToolbarButton>
          )}
          {onToggleDisplayMode && (
            <ToolbarButton onClick={onToggleDisplayMode} title="표시 방식 전환: 덮기(원문을 흰 말풍선으로 덮음) ↔ 작게(원문은 그대로 두고 바깥에 작은 딱지)">
              {displayMode === 'tag' ? <Tag size={12} /> : <Square size={12} />}
            </ToolbarButton>
          )}
          {onToggleBubbleFit && (
            <ToolbarButton
              onClick={onToggleBubbleFit}
              title={bubbleFit ? '원본 말풍선 모양에 맞춰 넣는 중 → 누르면 네모 상자로 덮기' : '네모 상자로 덮는 중 → 누르면 원본 말풍선 모양에 맞춰 넣기'}
            >
              <MessageCircle size={12} className={bubbleFit ? 'fill-white/80' : 'opacity-60'} />
            </ToolbarButton>
          )}
          {onToggleTextDirection && (
            <ToolbarButton onClick={onToggleTextDirection} title="글자 방향 전환: 가로쓰기 ↔ 세로쓰기 (홀쭉한 영역은 자동으로 세로쓰기)">
              {textDirection === 'vertical' ? <ArrowUpDown size={12} /> : <ArrowLeftRight size={12} />}
            </ToolbarButton>
          )}
          {onShorten && (
            <ToolbarButton onClick={onShorten} title="말풍선에 들어가도록 짧게 다시 번역 (뜻은 유지)">
              <Scissors size={12} className="text-amber-300" />
            </ToolbarButton>
          )}
          {onReread && (
            <ToolbarButton onClick={onReread} title="이미지에서 다시 읽기 — 원문을 잘못 읽었을 때 이 말풍선만 고해상도로 다시 읽고 번역 (다른 엔진)">
              <ScanText size={12} />
            </ToolbarButton>
          )}
          {onResetPosition && (
            <ToolbarButton onClick={onResetPosition} title="위치·크기를 자동 배치로 되돌리기">
              <Undo2 size={12} />
            </ToolbarButton>
          )}
          {onDelete && (
            <>
              {(onTogglePaintShape || onToggleDisplayMode || onToggleBubbleFit || onToggleTextDirection || onShorten || onReread || onResetPosition) && <div className="w-px h-3 bg-white/25 mx-0.5" />}
              <ToolbarButton onClick={onDelete} title={deleteTitle ?? '이 번역 삭제하기'} danger>
                <Trash2 size={12} />
              </ToolbarButton>
            </>
          )}
        </div>
      )}

      {/* PPT처럼 노란 손잡이를 좌우로 끌어 모서리 둥글기 조절 (왼쪽 끝 = 직각). 위쪽 툴바와 헷갈려 잘못 누르지 않게 아래쪽 가장자리 안쪽 */}
      {onCornerRadiusChange && shownRadius !== undefined && (
        <>
          {draggingRadius !== null && (
            <div
              className="absolute inset-0 pointer-events-none border-2 border-dashed border-amber-400 z-50"
              style={{ borderRadius: draggingRadius }}
            />
          )}
          <div
            className={`absolute bottom-2.5 w-3 h-3 rotate-45 bg-amber-400 ring-1 ring-amber-700 cursor-ew-resize shadow z-50 transition-opacity ${draggingRadius !== null ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
            style={{ left: `calc(${shownRadius}px - 6px)` }}
            onPointerDown={startCornerDrag}
            title={`모서리 둥글기 ${Math.round(shownRadius)}px — 좌우로 끌어 조절 (왼쪽 끝 = 직각). Shift를 누른 채 놓으면 이 페이지의 모든 말풍선에 적용`}
          />
        </>
      )}

      {warning && (
        <div
          className="absolute -top-1 -left-1 w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-white shadow z-50"
          title={warning}
        />
      )}

      {resizable && (
        <div
          className="absolute -bottom-1.5 -right-1.5 w-4 h-4 bg-indigo-600 rounded-full cursor-se-resize shadow-md opacity-0 group-hover:opacity-100 transition-opacity z-50 flex items-center justify-center"
          onPointerDown={(e) => handlePointerDown(e, 'resize')}
        >
          <div className="w-1.5 h-1.5 bg-white rounded-full pointer-events-none" />
        </div>
      )}
    </div>
  );
}
