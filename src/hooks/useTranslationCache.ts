import { isPaint } from '../lib/paint';
import { useEffect, useRef, useState } from 'react';
import { buildCacheKey } from '../lib/cacheKey';
import { deleteTranslations, loadTranslations, migrateLocalStorageTranslations, saveTranslation } from '../lib/translationStore';
import type { TranslationCache, TranslationResult, UploadedImage } from '../types';

export const getCacheKey = (file: File) => buildCacheKey(file.name, file.size);

interface UpdateOptions {
  /** false면 화면에만 반영 (예: "번역 중..." 임시 말풍선) */
  persist?: boolean;
  /** 캐시가 없는 페이지면 빈 배열에서 시작 */
  createIfMissing?: boolean;
  /** true면 바꾸기 전 상태를 기억해 undo()로 되돌릴 수 있게 함 (영역 수정에서 손으로 한 편집) */
  undoable?: boolean;
  /** 같은 값으로 이어서 한 편집은 undo() 한 번에 함께 되돌림 (여러 페이지를 한꺼번에 바꿀 때) */
  undoGroup?: string;
}

/** 되돌릴 수 있는 편집 횟수 */
const UNDO_LIMIT = 50;

const isQuotaError = (error: unknown) => (error as DOMException)?.name === 'QuotaExceededError';

/**
 * 번역 기록(페이지별 번역 배열). 저장은 IndexedDB(lib/translationStore), 화면에는 지금 연 페이지 것만 읽어 둡니다.
 * isCacheReady가 false인 동안에는 아직 기록을 읽는 중이므로 자동 번역을 시작하면 안 됩니다. (이미 번역한 페이지를 다시 요청하게 됨)
 */
export function useTranslationCache(images: UploadedImage[], workKey: string, onStorageFull: () => void) {
  const [translationCache, setTranslationCache] = useState<TranslationCache>({});
  /** IndexedDB에서 읽기를 마친 페이지 (기록이 없던 페이지 포함) */
  const [loadedKeys, setLoadedKeys] = useState<Set<string>>(() => new Set());
  const loadedKeysRef = useRef(loadedKeys);
  const workKeyRef = useRef(workKey);
  const onStorageFullRef = useRef(onStorageFull);
  const cacheRef = useRef(translationCache);
  /** 편집 전 페이지 상태 (최근 것이 뒤) */
  const undoStackRef = useRef<{ group?: string; pages: { key: string; results: TranslationResult[] }[] }[]>([]);
  useEffect(() => {
    cacheRef.current = translationCache;
    loadedKeysRef.current = loadedKeys;
    workKeyRef.current = workKey;
    onStorageFullRef.current = onStorageFull;
  });

  const persist = (key: string, results: TranslationResult[], workKey: string | undefined = workKeyRef.current) => {
    saveTranslation(key, results, workKey).catch(error => {
      console.error('번역 기록 저장 실패:', error);
      if (isQuotaError(error)) onStorageFullRef.current();
    });
  };

  // 새로 연 페이지의 번역 기록을 읽어 옴 (처음 한 번은 localStorage의 예전 기록을 먼저 복사)
  useEffect(() => {
    const keys = images.map(img => getCacheKey(img.file)).filter(key => !loadedKeysRef.current.has(key));
    if (keys.length === 0) return;
    let cancelled = false;
    (async () => {
      try {
        await migrateLocalStorageTranslations();
        const loaded = await loadTranslations(keys, workKeyRef.current);
        if (cancelled) return;
        // 읽는 사이 화면에서 새로 번역된 페이지가 있으면 그쪽이 최신
        setTranslationCache(prev => ({ ...loaded, ...prev }));
      } catch (error) {
        if (cancelled) return;
        // 저장소를 못 쓰는 환경(사생활 보호 모드 등)이어도 번역은 되도록, 기록 없이 진행
        console.error('번역 기록을 읽지 못했습니다:', error);
      }
      setLoadedKeys(prev => new Set([...prev, ...keys]));
    })();
    return () => {
      cancelled = true;
    };
  }, [images]);

  const isCacheReady = images.every(img => loadedKeys.has(getCacheKey(img.file)));

  /** 한 페이지의 번역 배열을 갱신합니다. updater가 null을 돌려주면 그 페이지 캐시를 지웁니다(다시 자동 번역 대상이 됨). */
  const updatePageResults = (key: string, updater: (results: TranslationResult[]) => TranslationResult[] | null, options: UpdateOptions = {}) => {
    const { persist: shouldPersist = true, createIfMissing = false, undoable = false, undoGroup } = options;
    const before = cacheRef.current[key];
    if (undoable && before) {
      const stack = undoStackRef.current;
      const last = stack[stack.length - 1];
      if (undoGroup && last?.group === undoGroup) last.pages.push({ key, results: before });
      else stack.push({ group: undoGroup, pages: [{ key, results: before }] });
      if (stack.length > UNDO_LIMIT) stack.shift();
    }
    setTranslationCache(prev => {
      const current = prev[key] ?? (createIfMissing ? [] : undefined);
      if (!current) return prev;
      const next = updater(current);
      if (next === null) {
        deleteTranslations([key]).catch(error => console.error('번역 기록 삭제 실패:', error));
        const rest = { ...prev };
        delete rest[key];
        return rest;
      }
      if (shouldPersist) persist(key, next);
      return { ...prev, [key]: next };
    });
  };

  /** 새로 번역한 결과로 페이지를 바꿈. 사용자가 그려 둔 흰색 덧칠은 남김 (덧칠만 있던 페이지를 번역해도 사라지지 않게) */
  const setPageResults = (key: string, results: TranslationResult[]) => {
    const paints = (cacheRef.current[key] ?? []).filter(isPaint).map(({ paint_pending: _pending, ...paint }) => paint);
    const next = paints.length ? [...results, ...paints] : results;
    persist(key, next);
    setTranslationCache(prev => ({ ...prev, [key]: next }));
  };

  const mergeTranslations = (entries: TranslationCache) => {
    const keys = Object.keys(entries);
    if (keys.length === 0) return;
    // 가져온 기록은 아직 어느 작품인지 확정 전(가져오기로 작품이 바뀌는 중)이라 작품 표시 없이 저장하고,
    // 새 페이지를 읽어 들일 때 그때의 작품으로 표시됨 (translationStore.loadTranslations)
    keys.forEach(key => persist(key, entries[key], undefined));
    setTranslationCache(prev => ({ ...prev, ...entries }));
  };

  const removePages = (keys: string[]) => {
    deleteTranslations(keys).catch(error => console.error('번역 기록 삭제 실패:', error));
    forgetPages(keys);
  };

  /** 저장소에서 이미 지운 페이지를 화면에서도 지움 (저장소 창에서 작품 기록을 지웠을 때) */
  const forgetPages = (keys: string[]) => {
    setTranslationCache(prev => {
      const next = { ...prev };
      keys.forEach(key => delete next[key]);
      return next;
    });
  };

  /**
   * 가장 최근의 되돌릴 수 있는 편집을 취소하고 그 페이지(여럿이면 첫 페이지)의 키를 돌려줍니다 (되돌릴 게 없으면 null).
   * 페이지 단위로 편집 전 상태로 돌리므로, 그 뒤 같은 페이지에 들어온 자동 변경(다시 번역 결과 등)도 함께 돌아갑니다.
   */
  const undo = (): string | null => {
    while (undoStackRef.current.length > 0) {
      // 그사이 닫았거나 번역 기록을 지운 페이지는 건너뜀
      const pages = undoStackRef.current.pop()!.pages.filter(page => cacheRef.current[page.key]);
      if (pages.length === 0) continue;
      pages.forEach(({ key, results }) => persist(key, results));
      setTranslationCache(prev => ({ ...prev, ...Object.fromEntries(pages.filter(p => prev[p.key]).map(p => [p.key, p.results])) }));
      return pages[0].key;
    }
    return null;
  };

  return { translationCache, isCacheReady, updatePageResults, setPageResults, mergeTranslations, removePages, forgetPages, undo };
}
