import type { GridTranslationResult, RawTranslationResult } from './gemini';

/**
 * 응답 JSON의 필드 이름과, 그것을 앱 내부 타입으로 바꾸는 규칙.
 *
 * 필드 이름을 `original_text`/`translated_text` 대신 짧은 `jp`/`ko`로 받습니다.
 * 출력 토큰은 입력보다 단가가 몇 배 비싼데, 이 key가 **칸마다 반복**되기 때문입니다.
 * (칸 30개면 key만으로 300토큰 이상)
 *
 * 짧은 이름은 모델이 두 필드를 헷갈릴 위험이 있어서, 반드시 **API 스키마로 형태를 강제**한 상태에서만 씁니다.
 * (OpenAI: response_format json_schema strict / Gemini: responseSchema)
 * 뜻이 남는 이름(jp·ko)을 쓰는 것도 같은 이유입니다. o·t처럼 한 글자로 줄이지 않습니다.
 */

/** 격자 응답 한 칸 */
export interface GridCellWire {
  id: number;
  jp: string;
  ko: string;
}

/** 페이지 전체 응답 한 건 (좌표는 모델이 찍음) */
export interface FullPageWire {
  box: number[];
  jp: string;
  ko: string;
}

/** 격자 응답 전체: 칸 목록 + 원문을 확신하지 못한 칸 번호 */
export interface GridResponseWire {
  cells?: GridCellWire[];
  unsure?: number[];
}

const gridCellToResult = (cell: GridCellWire): GridTranslationResult => ({
  id: cell.id,
  original_text: cell.jp ?? '',
  translated_text: cell.ko ?? '',
});

/**
 * 격자 응답을 칸별 결과로 바꾸고, unsure에 든 칸에 표시를 붙입니다.
 * (칸마다 불확실 여부 필드를 두면 30칸이면 30번 반복되므로, 해당 번호만 담는 목록 하나로 받음)
 */
export function gridResponseToResults(response: GridResponseWire): GridTranslationResult[] {
  const unsure = new Set(Array.isArray(response.unsure) ? response.unsure : []);
  return (response.cells ?? []).map(cell => {
    const result = gridCellToResult(cell);
    return unsure.has(result.id) ? { ...result, unsure: true } : result;
  });
}

export const fullPageToResult = (item: FullPageWire): RawTranslationResult => ({
  original_text: item.jp ?? '',
  translated_text: item.ko ?? '',
  box_2d: (item.box ?? []) as RawTranslationResult['box_2d'],
});

/**
 * OpenAI structured outputs(json_schema, strict)용 스키마.
 * strict 모드는 모든 속성이 required이고 additionalProperties:false여야 하며, 최상위는 객체여야 합니다.
 */
export const OPENAI_GRID_SCHEMA = {
  name: 'manga_grid_translation',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      cells: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: '칸에 적힌 빨간 번호' },
            jp: { type: 'string', description: '일본어 원문' },
            ko: { type: 'string', description: '한국어 번역' },
          },
          required: ['id', 'jp', 'ko'],
          additionalProperties: false,
        },
      },
      unsure: {
        type: 'array',
        description: '글자가 작거나 흐리거나 잘려서 원문을 확신하지 못한 칸 번호 (없으면 빈 배열)',
        items: { type: 'integer' },
      },
    },
    required: ['cells', 'unsure'],
    additionalProperties: false,
  },
} as const;

export const OPENAI_FULL_PAGE_SCHEMA = {
  name: 'manga_full_page_translation',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      cells: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            box: {
              type: 'array',
              description: '[ymin, xmin, ymax, xmax] (0~1000 정규화 정수)',
              items: { type: 'integer' },
            },
            jp: { type: 'string', description: '일본어 원문' },
            ko: { type: 'string', description: '한국어 번역' },
          },
          required: ['box', 'jp', 'ko'],
          additionalProperties: false,
        },
      },
    },
    required: ['cells'],
    additionalProperties: false,
  },
} as const;

/** 다듬기 응답: 고친 줄만 */
export interface PolishChangeWire {
  i: number;
  ko: string;
  why: string;
}

export const OPENAI_POLISH_SCHEMA = {
  name: 'manga_polish_changes',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      changes: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            i: { type: 'integer', description: '줄 번호' },
            ko: { type: 'string', description: '고친 한국어 번역' },
            why: { type: 'string', description: '고친 이유 (짧게)' },
          },
          required: ['i', 'ko', 'why'],
          additionalProperties: false,
        },
      },
    },
    required: ['changes'],
    additionalProperties: false,
  },
} as const;

export const OPENAI_WORK_NOTES_SCHEMA = {
  name: 'manga_work_notes',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      notes: { type: 'string' },
      characters: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            speech: { type: 'string', description: '말투' },
            calls: { type: 'string', description: '누구를 뭐라고 부르는지' },
          },
          required: ['name', 'speech', 'calls'],
          additionalProperties: false,
        },
      },
      glossary: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            original: { type: 'string' },
            translated: { type: 'string' },
          },
          required: ['original', 'translated'],
          additionalProperties: false,
        },
      },
    },
    required: ['notes', 'characters', 'glossary'],
    additionalProperties: false,
  },
} as const;
