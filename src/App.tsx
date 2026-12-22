import { Suspense, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import { AppHeader } from './components/AppHeader';
import { EmptyState } from './components/EmptyState';
import type { GlossaryDraft } from './components/GlossaryModal';
import {
  DriveModal, ExportCheckModal, GlossaryModal, ImportChoiceModal, preloadDeferred, ReviewHubModal, StorageModal, TranslationOptionsModal, UsageModal, WorkNotesModal,
} from './components/deferredModals';
import { MangaViewer } from './components/MangaViewer';
import { PageNavigator } from './components/PageNavigator';
import { ScriptPanel } from './components/ScriptPanel';
import type { ReviewItem, ReviewTab, TranslationChange } from './components/ReviewHubModal';
import type { LineRef } from './lib/consistency';
import type { PolishProposal } from './lib/polish';
import { useDriveSync } from './hooks/useDriveSync';
import { usePolishPass } from './hooks/usePolishPass';
import { useOcrCrossCheck } from './hooks/useOcrCrossCheck';
import { isOcrMismatch, OCR_MISMATCH_REVIEW } from './lib/mangaOcrText';
import { isLocalOcrEnabled, setLocalOcrEnabled, isWatermarkEnabled, WATERMARK_TEXT } from './lib/translationOptions';
import { useGlossary } from './hooks/useGlossary';
import { useGlossaryCandidates } from './hooks/useGlossaryCandidates';
import { useCorrections } from './hooks/useCorrections';
import { useWorkNotes } from './hooks/useWorkNotes';
import { useSessionPersistence, type RestoredSession } from './hooks/useSessionPersistence';
import { getCacheKey, useTranslationCache } from './hooks/useTranslationCache';
import { useTranslationQueue } from './hooks/useTranslationQueue';
import { resolveDisplayMode, TAG_SCALE_MAX, TAG_SCALE_MIN } from './lib/bubbleDisplay';
import { loadZipLibrary } from './lib/zipLibrary';
import { downloadBlob } from './lib/download';
import { createMangaZip, defaultBackupFilename } from './lib/drive';
import { modelNameFor, summarizeWorkNotes } from './lib/gemini';
import { modelFor, summarizeWorkNotesOpenAI } from './lib/openai';
import { canvasToBlob, exportFormatFor, renderTranslatedPage } from './lib/exportCanvas';
import { VIEWER_CHROME_PX } from './lib/overlayLayout';
import { stripArchiveExtension } from './lib/fileImport';
import { appendImages, importBackupZip, importFiles, mergeImages, revokeImageUrls, type ImportResult } from './lib/importFiles';
import { buildTranslationQueue, getSpreadStartIndex, getVisibleIndices } from './lib/pageLayout';
import { normalizeEllipsis } from './lib/ellipsis';
import { isPaint, isTranslatedPage, translationsOnly } from './lib/paint';
import { rereadBubble, retranslateText, shortenTranslation, translateRegion } from './lib/translatePage';
import { buildCorrectionSection, loadCorrections, mergeCorrections, saveCorrections } from './lib/corrections';
import { filterCandidates } from './lib/glossaryCandidates';
import { buildContextInstruction, collectRecentPairs, collectUnsummarizedPairs, recentPairLimit } from './lib/translationContext';
import { saveWorkNotes, type WorkNotes } from './lib/workNotes';
import { mergeVoices, notesForPrompt } from './lib/characterVoices';
import { clearLegacyGlossary, loadLegacyGlossary, mergeIntoStoredGlossary } from './lib/glossaryStore';
import { isPeekKey, shortcutFor } from './lib/keyboardShortcuts';
import { setUsageWork } from './lib/usageLog';
import { allowMoreToday, formatDollars, getBudgetStatus } from './lib/budget';
import { useUsageVersion } from './hooks/useUsageVersion';
import { setPromptCacheScope } from './lib/requestTuning';
import { carryOverWorkData, listKnownWorks, loadWorkAliases, migrateLegacyWorkData, rememberWork, resolveWork, setWorkAlias } from './lib/workIdentity';
import type { Box2d, GeminiVersion, HoveredBubble, MainEngine, OpenAiVersion, ScriptStyle, TranslationResult, TranslationSettings, UploadedImage, ViewMode } from './types';

/** 보이는 페이지 뒤로 미리 번역해 둘 페이지 수 */
const PRELOAD_PAGE_COUNT = 10;
const AUTO_NOTES_STORAGE_KEY = 'manga-translator-auto-notes';
/** 작품 노트를 처음 만드는 시점(번역된 페이지 수)과 이후 갱신 주기 */
const NOTES_FIRST_PAGES = 3;
const NOTES_REFRESH_PAGES = 10;
/** 작품 노트를 만들 때 참고할 최대 대사 수 */
const NOTES_SOURCE_PAIRS = 60;
/** 단어장 후보가 "대사에 2번 이상 나왔는지" 확인할 때 훑는 대사 수 (요청에는 안 보내므로 넉넉히) */
const CANDIDATE_CHECK_PAIRS = 1000;
const GOOGLE_KEY_STORAGE = 'manga-translator-google-key';
const OPENAI_KEY_STORAGE = 'manga-translator-openai-key';
/** 고른 번역 엔진·모델을 다음 실행에도 유지 */
const GEMINI_VERSION_STORAGE_KEY = 'manga-translator-gemini-version';
/**
 * 고른 OpenAI 모델 (6.1 Terra / 6.2 Sol). 예전에 6 Luna를 골라 뒀으면 기본값(6.1 Terra)으로. Sol을 골라 뒀던 사람은 그대로 Sol.
 */
const OPENAI_VERSION_STORAGE_KEY = 'manga-translator-openai-model';
const LEGACY_OPENAI_VERSION_STORAGE_KEY = 'manga-translator-openai-version';

function loadOpenAiVersion(): OpenAiVersion {
  const saved = localStorage.getItem(OPENAI_VERSION_STORAGE_KEY);
  if (saved === 'terra' || saved === 'sol') return saved;
  if (saved === 'luna') return 'terra';
  return localStorage.getItem(LEGACY_OPENAI_VERSION_STORAGE_KEY) === 'sol' ? 'sol' : 'terra';
}
/** 1차 번역을 맡는 엔진(메인/서브 역할) — 기본은 OpenAI */
const MAIN_ENGINE_STORAGE_KEY = 'manga-translator-main-engine';

const hasDraggedFiles = (e: ReactDragEvent) => Array.from(e.dataTransfer.types).includes('Files');

function App() {
  // 메인은 기본 OpenAI(6.1 Terra), Gemini는 보조 — 헤더의 스위치 버튼으로 역할을 통째로 바꿀 수 있음
  const [googleKey, setGoogleKey] = useState(() => localStorage.getItem(GOOGLE_KEY_STORAGE) || '');
  const [openaiKey, setOpenaiKey] = useState(() => localStorage.getItem(OPENAI_KEY_STORAGE) || '');
  const [geminiVersion, setGeminiVersion] = useState<GeminiVersion>(() => {
    const saved = localStorage.getItem(GEMINI_VERSION_STORAGE_KEY);
    // 3.7 Flash는 2026-10-08 단종(요청이 3.8로 자동 전환) → 3.7을 골라 뒀던 설정은 3.8로
    return saved === '3.7' || saved === '3.8' ? '3.8' : '3.6';
  });
  const [openAiVersion, setOpenAiVersion] = useState<OpenAiVersion>(loadOpenAiVersion);
  const [mainEngine, setMainEngine] = useState<MainEngine>(() => (localStorage.getItem(MAIN_ENGINE_STORAGE_KEY) === 'gemini' ? 'gemini' : 'openai'));

  const [allImages, setAllImages] = useState<UploadedImage[]>([]);
  const [loadedFilename, setLoadedFilename] = useState<string | null>(null);
  // 드라이브에 저장(덮어쓰기)할 파일 이름. 불러온 이름·마지막으로 저장한 이름을 기억함
  const [driveFileName, setDriveFileName] = useState<string | null>(null);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [viewMode, setViewMode] = useState<ViewMode>('2page');
  const [scriptStyle, setScriptStyle] = useState<ScriptStyle>('side');
  const [isEditingBoxes, setIsEditingBoxes] = useState(false);
  const [scale, setScale] = useState(1.0);
  /** 원문 잠깐 보기: Q나 헤더 버튼을 누르고 있는 동안만 덮어쓴 번역을 숨김 */
  const [isPeeking, setIsPeeking] = useState(false);
  const [hoveredBubble, setHoveredBubble] = useState<HoveredBubble | null>(null);
  // 비동기 번역이 진행 중인 말풍선 id (여러 개 동시 진행 가능)
  const [pendingBubbleIds, setPendingBubbleIds] = useState<Set<string>>(() => new Set());
  const [glossaryDraft, setGlossaryDraft] = useState<GlossaryDraft | null>(null);
  const [isWorkNotesOpen, setIsWorkNotesOpen] = useState(false);
  const [isExportCheckOpen, setIsExportCheckOpen] = useState(false);
  const [isUsageOpen, setIsUsageOpen] = useState(false);
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const [reviewTab, setReviewTab] = useState<ReviewTab>('review');
  const [isStorageOpen, setIsStorageOpen] = useState(false);
  const [isOptionsOpen, setIsOptionsOpen] = useState(false);
  const [localOcr, setLocalOcr] = useState(isLocalOcrEnabled);
  const [isGeneratingNotes, setIsGeneratingNotes] = useState(false);
  const [autoNotes, setAutoNotes] = useState(() => localStorage.getItem(AUTO_NOTES_STORAGE_KEY) !== 'false');
  const notesBusyRef = useRef(false);
  const [exportProgress, setExportProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  // 작업 중에 다른 압축 파일을 열었을 때, 새로 열지 이어 붙일지 고르기 전까지 들고 있는 가져오기 결과
  const [pendingImport, setPendingImport] = useState<ImportResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ---------- 작품 판별 ----------
  // 단어장·작품 노트·내가 고친 번역·단어장 후보는 모두 "작품" 단위로 저장 (lib/workIdentity.ts의 규칙)
  // 파일 이름에서 권·화 번호를 떼어 같은 작품의 다른 권끼리 자동으로 이어지고, 단어장 창에서 직접 지정할 수도 있음
  const [workAliases, setWorkAliases] = useState(loadWorkAliases);
  const rawWorkName = loadedFilename ?? allImages[0]?.file.name ?? '';
  const work = useMemo(() => {
    const identity = resolveWork(rawWorkName, workAliases);
    // 작품별로 나누기 전 데이터를 옮겨 둔 뒤 아래 훅들이 읽도록, 같은 렌더에서 먼저 처리 (여러 번 불러도 안전)
    migrateLegacyWorkData(identity);
    rememberWork(identity);
    return identity;
  }, [rawWorkName, workAliases]);
  const workName = work.key;

  // 창·압축 라이브러리는 첫 화면이 뜬 뒤 미리 받아 둠
  useEffect(() => preloadDeferred(), []);

  // 화면에서 내린 페이지(작업 닫기·새로 열기·삭제)의 이미지 주소(blob:)를 해제해 메모리를 돌려줌
  const shownSrcsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const current = new Set(allImages.map(img => img.src));
    revokeImageUrls([...shownSrcsRef.current].filter(src => !current.has(src)).map(src => ({ src })));
    shownSrcsRef.current = current;
  }, [allImages]);
  const hasOpenWork = allImages.length > 0;
  // 토큰 사용량을 작품별로도 쌓도록 지금 작품을 알려 줌 (아무것도 안 열었으면 세션 합계에만)
  useEffect(() => {
    setUsageWork(hasOpenWork ? work.key : null);
    setPromptCacheScope(hasOpenWork ? work.key : null);
  }, [hasOpenWork, work.key]);

  // 작품별로 나누기 전 모든 작품이 함께 쓰던 단어장 (단어장 창에서 골라 가져올 수 있게 남겨 둠)
  const [legacyGlossary, setLegacyGlossary] = useState(loadLegacyGlossary);

  const { glossary, mergeGlossary, removeGlossaryEntries } = useGlossary(workName);
  const { notes, saveNotes } = useWorkNotes(workName);
  /** 번역 프롬프트에 넣는 노트: 자유 메모 + 인물별 말투표 */
  const notesText = notesForPrompt(notes);
  /** 노트를 정리하는 요청이 돌아왔을 때, 그사이 사용자가 고친 말투표를 덮어쓰지 않도록 */
  const notesRef = useRef(notes);
  useEffect(() => {
    notesRef.current = notes;
  });
  // 대본에서 직접 고친 번역 — 다음 번역에 교정 예시로 반영
  const { corrections, recordCorrection, removeCorrection, clearCorrections, mergeImported: mergeImportedCorrections } = useCorrections(workName);
  // 작품 노트를 정리할 때 함께 받은 단어장 후보 (단어장에 이미 들어간 건 화면에서 숨김)
  const { candidates: storedCandidates, dismissed: dismissedCandidates, addCandidates, removeCandidate, dismissCandidate } = useGlossaryCandidates(workName);
  const glossaryCandidates = storedCandidates.filter(c => !(c.original in glossary));
  const { translationCache, isCacheReady, updatePageResults, setPageResults, mergeTranslations, removePages, forgetPages, undo } = useTranslationCache(
    allImages,
    work.key,
    () => setError('저장 공간이 가득 찼습니다. [저장소] 창에서 다 읽은 작품의 번역 기록을 정리한 뒤 다시 시도해주세요.'),
  );

  // 메인 엔진의 키. 작품 노트 정리도 이 엔진으로 처리
  const activeKey = mainEngine === 'gemini' ? googleKey : openaiKey;
  const settings: TranslationSettings = { mainEngine, openaiKey, openAiVersion, googleKey, geminiVersion, glossary };

  const visibleIndices = useMemo(() => getVisibleIndices(allImages, currentPageIndex, viewMode), [allImages, currentPageIndex, viewMode]);
  const translationQueue = useMemo(
    () => buildTranslationQueue(visibleIndices, allImages.length, PRELOAD_PAGE_COUNT),
    [visibleIndices, allImages.length],
  );

  // 하루 사용 금액 한도 (사용량 창에서 설정). 요청이 끝날 때마다 다시 계산
  useUsageVersion();
  const budget = getBudgetStatus();
  /** 한도 안내를 닫았을 때의 한도. 한도가 바뀌거나 더 쓴 뒤 다시 닿으면 다시 보여 줌 */
  const [budgetNoticeClosedAt, setBudgetNoticeClosedAt] = useState<number | null>(null);

  const queue = useTranslationQueue({
    paused: budget.exceeded,
    isOverBudget: () => getBudgetStatus().exceeded,
    images: allImages,
    queue: translationQueue,
    visibleIndices,
    settings,
    translationCache,
    // 저장된 번역 기록을 다 읽기 전에 자동 번역을 시작하면 이미 번역한 페이지를 다시 요청하게 됨
    ready: isCacheReady,
    onPageTranslated: setPageResults,
    notes: notesText,
    corrections,
  });

  const applyRestoredSession = (session: RestoredSession) => {
    setAllImages(session.images);
    setLoadedFilename(session.loadedFilename);
    setDriveFileName(session.driveFileName);
    setCurrentPageIndex(session.currentPageIndex);
  };

  const { isRestoring } = useSessionPersistence({
    images: allImages,
    loadedFilename,
    driveFileName,
    currentPageIndex,
    onRestore: applyRestoredSession,
    isBusy: !!exportProgress,
  });

  // ---------- 작품 노트 (말투·호칭 기억) ----------

  const translatedPageCount = allImages.filter(img => translationsOnly(translationCache[getCacheKey(img.file)] ?? []).length).length;

  /**
   * 번역된 대사로 작품 노트를 갱신하고, 단어장 후보도 함께 받습니다. (메인 엔진에 요청 1회)
   * - 자동 갱신: 노트에 아직 반영되지 않은 페이지의 대사만 보냄 (기존 노트 + 새 대사 → 갱신)
   * - 직접 누른 "다시 정리": 최근 대사 전체로 새로 정리
   */
  const regenerateWorkNotes = async ({ silent = false, previous = notes }: { silent?: boolean; previous?: Pick<WorkNotes, 'text' | 'characters'> | null } = {}) => {
    if (notesBusyRef.current || !activeKey || allImages.length === 0) return;
    const incremental = silent && !!notes?.coveredPages;
    const { pairs: newPairs, pageKeys } = collectUnsummarizedPairs(
      allImages, translationCache, incremental ? notes!.coveredPages! : [], NOTES_SOURCE_PAIRS,
    );
    const pairs = incremental ? newPairs : collectRecentPairs(allImages, translationCache, allImages.length, NOTES_SOURCE_PAIRS);
    if (pairs.length === 0) return;

    notesBusyRef.current = true;
    setIsGeneratingNotes(true);
    try {
      const known = Object.keys(glossary);
      const correctionSection = buildCorrectionSection(corrections);
      const result = mainEngine === 'gemini'
        ? await summarizeWorkNotes(googleKey, geminiVersion, pairs, previous?.text, correctionSection, known, previous?.characters)
        : await summarizeWorkNotesOpenAI(openAiVersion, openaiKey, pairs, previous?.text, correctionSection, known, previous?.characters);
      if (result.notes || result.characters.length > 0) {
        saveNotes({
          text: result.notes || (notesRef.current?.text ?? ''),
          characters: mergeVoices(notesRef.current?.characters ?? [], result.characters),
          pageCount: translatedPageCount,
          coveredPages: pageKeys,
        });
      }

      // 보낸 대사가 새 페이지 몇 장뿐이어도 "2번 이상 나왔는지"는 이 작품의 번역 기록 전체에서 셈
      const allOriginals = collectRecentPairs(allImages, translationCache, allImages.length, CANDIDATE_CHECK_PAIRS).map(p => p.original);
      const found = filterCandidates(result.glossary, allOriginals, glossary, dismissedCandidates);
      if (found.length > 0) addCandidates(found, glossary);
      console.info(`[glossary] 모델 제안 ${result.glossary.length}개 중 후보 ${found.length}개 (대사에 2번 이상 나오고 단어장에 없는 것만)`);
    } catch (err: any) {
      console.warn('작품 노트 갱신 실패:', err);
      // 자동 갱신은 번역 품질을 돕는 부가 기능이라 실패해도 화면을 방해하지 않음
      if (!silent) setError(`작품 노트 갱신 실패: ${err?.message ?? err}`);
    } finally {
      notesBusyRef.current = false;
      setIsGeneratingNotes(false);
    }
  };

  // 번역이 쌓이면 노트를 자동으로 갱신 (처음 3장, 이후 10장마다)
  useEffect(() => {
    if (!autoNotes || !activeKey || allImages.length === 0 || budget.exceeded) return;
    const due = notes ? translatedPageCount - notes.pageCount >= NOTES_REFRESH_PAGES : translatedPageCount >= NOTES_FIRST_PAGES;
    if (due) regenerateWorkNotes({ silent: true });
  }, [translatedPageCount, autoNotes, activeKey, notes?.pageCount, budget.exceeded]);

  const updateAutoNotes = (enabled: boolean) => {
    setAutoNotes(enabled);
    try {
      localStorage.setItem(AUTO_NOTES_STORAGE_KEY, String(enabled));
    } catch (err) {
      console.warn('설정 저장 실패:', err);
    }
  };

  // ---------- 파일 가져오기 ----------

  /**
   * 가져온 결과를 상태에 반영합니다. warnings는 문제, info는 참고 안내입니다.
   * placement: merge = 낱장 이미지 추가·첫 파일 열기(파일 이름순 정렬) / replace = 새로 열기 / append = 지금 작업 뒤에 이어 붙이기
   */
  const applyImport = (result: ImportResult, placement: 'merge' | 'replace' | 'append' = 'merge') => {
    const warnings: string[] = [];
    const info: string[] = [];
    mergeTranslations(result.translations);

    if (result.mode === 'backup') {
      setAllImages(result.images);
      setLoadedFilename(result.loadedFilename ?? null);
      setCurrentPageIndex(Math.min(result.lastReadPage || 0, Math.max(0, result.images.length - 1)));
      // 드라이브에 저장할 때는 이 백업 이름을 기본값으로 써서 같은 파일을 계속 덮어쓰게 함
      if (result.archiveFileName) setDriveFileName(result.archiveFileName);
      // 복원 후의 작품으로 저장해야 함 (지금 훅들의 작품은 아직 복원 전 작품)
      const targetIdentity = resolveWork(result.loadedFilename ?? result.images[0]?.file.name);
      const targetWork = targetIdentity.key;
      // 백업의 단어장은 그 작품의 단어장에 합침 (통째로 덮어쓰면 기존 단어장이 사라짐)
      const glossaryCount = Object.keys(result.glossary ?? {}).length;
      if (result.glossary && glossaryCount > 0) {
        if (targetWork === workName) mergeGlossary(result.glossary);
        else mergeIntoStoredGlossary(targetWork, result.glossary);
        info.push(`단어장 ${glossaryCount}개 항목을 「${targetIdentity.title}」 단어장에 합쳤습니다.`);
      }
      if (result.notes?.trim() || result.characters?.length) {
        const restored = { text: result.notes?.trim() ?? '', characters: result.characters ?? [], pageCount: 0 };
        if (targetWork === workName) saveNotes(restored);
        else saveWorkNotes(targetWork, { ...restored, updatedAt: new Date().toISOString() });
        info.push('작품 노트도 함께 불러왔습니다.');
      }
      if (result.corrections?.length) {
        if (targetWork === workName) mergeImportedCorrections(result.corrections);
        else saveCorrections(targetWork, mergeCorrections(loadCorrections(targetWork), result.corrections));
        info.push(`내가 고친 번역 ${result.corrections.length}개를 불러왔습니다.`);
      }
    } else if (placement === 'replace') {
      setAllImages(result.images);
      setLoadedFilename(result.loadedFilename ?? null);
      setDriveFileName(null);
      setCurrentPageIndex(0);
      setHoveredBubble(null);
      setIsEditingBoxes(false);
    } else if (placement === 'append') {
      // 작품(단어장·노트)은 지금 작품을 그대로 쓰도록 파일 이름은 바꾸지 않음
      setAllImages(prev => appendImages(prev, result.images));
    } else {
      if (result.loadedFilename) setLoadedFilename(result.loadedFilename);
      setAllImages(prev => mergeImages(prev, result.images));
    }

    if (result.failedImages > 0) warnings.push(`이미지 ${result.failedImages}장은 읽을 수 없어 건너뛰었습니다.`);
    return { warnings, info };
  };

  const processFiles = async (fileList: FileList | File[]) => {
    setError(null);
    try {
      const result = await importFiles(fileList);
      if (!result) {
        setError('올바른 이미지 파일이나 압축 파일(.zip, .cbz)을 업로드해주세요.');
        return;
      }
      // 이미 작업 중인데 다른 압축 파일을 열면 섞지 않고 어떻게 할지 먼저 물어봄
      if (result.mode === 'append' && result.loadedFilename && allImages.length > 0) {
        setPendingImport(result);
        return;
      }
      const { warnings } = applyImport(result);
      if (warnings.length > 0) setError(warnings.join(' '));
    } catch (err: any) {
      console.error('파일 처리 에러:', err);
      setError(`파일을 불러오는 중 오류가 발생했습니다: ${err?.message ?? err}`);
    }
  };

  const resolvePendingImport = (placement: 'replace' | 'append' | null) => {
    const result = pendingImport;
    setPendingImport(null);
    if (result && !placement) revokeImageUrls(result.images);
    if (!result || !placement) return;
    const { warnings } = applyImport(result, placement);
    if (warnings.length > 0) setError(warnings.join(' '));
  };

  const drive = useDriveSync({
    buildBackupZip: () => createMangaZip(allImages, translationCache, currentPageIndex, glossary, notes?.text, corrections, notes?.characters),
    defaultFilename: () => defaultBackupFilename(driveFileName, loadedFilename),
    onSaved: filename => setDriveFileName(filename),
    restoreBackup: async (zipBlob, filename) => {
      const restored = await importBackupZip(zipBlob, stripArchiveExtension(filename));
      const { warnings, info } = applyImport({ ...restored, archiveFileName: filename });
      return [warnings.length > 0 ? '불러왔지만 일부 문제가 있습니다.' : '성공적으로 불러왔습니다!', ...warnings, ...info].join('\n');
    },
  });

  // 이미지가 로드된 뒤에도 파일을 끌어다 놓으면 추가되도록 main 전체를 드롭 영역으로 사용
  const onDragOver = (e: ReactDragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragging) setIsDragging(true);
  };

  const onDragLeave = (e: ReactDragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragging(false);
  };

  const onDrop = (e: ReactDragEvent) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files.length > 0) processFiles(e.dataTransfer.files);
  };

  // 드롭 영역 밖(헤더 등)에 파일을 떨어뜨려도 브라우저가 파일을 열며 페이지를 떠나지 않게 막음
  useEffect(() => {
    const preventFileNavigation = (e: DragEvent) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', preventFileNavigation);
    window.addEventListener('drop', preventFileNavigation);
    return () => {
      window.removeEventListener('dragover', preventFileNavigation);
      window.removeEventListener('drop', preventFileNavigation);
    };
  }, []);

  // ---------- 말풍선 편집 (모두 배열 위치가 아닌 id 기준) ----------

  const keyOf = (imgIndex: number) => getCacheKey(allImages[imgIndex].file);

  const setBubblePending = (id: string, pending: boolean) => {
    setPendingBubbleIds(prev => {
      const next = new Set(prev);
      if (pending) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleDeleteBubble = (imgIndex: number, id: string) => {
    if (!confirm('이 번역을 삭제하시겠습니까? (오버레이 화면에서도 삭제됩니다)')) return;
    updatePageResults(keyOf(imgIndex), results => results.filter(r => r.id !== id), { undoable: true });
  };

  /** 흰색 덧칠 (번역 없이 가리기). 번역 전 페이지에 그리면 그 페이지는 그대로 자동 번역 대상 */
  const handleCreatePaint = (imgIndex: number, box: Box2d) => {
    const key = keyOf(imgIndex);
    const pending = !isTranslatedPage(translationCache[key]);
    const paint: TranslationResult = {
      id: crypto.randomUUID(), box_2d: box, original_text: '', translated_text: '', is_edited_box: true, paint: 'rect',
      ...(pending ? { paint_pending: true } : {}),
    };
    updatePageResults(key, results => [...results, paint], { createIfMissing: true, undoable: true });
  };

  /** 덧칠은 묻지 않고 지움 (Ctrl·⌘+Z로 되돌릴 수 있음). 덧칠만 있던 번역 전 페이지가 비면 기록도 지움 */
  const handleDeletePaint = (imgIndex: number, id: string) => {
    updatePageResults(keyOf(imgIndex), results => {
      const next = results.filter(r => r.id !== id);
      return next.length === 0 && results.every(r => r.paint_pending) ? null : next;
    }, { undoable: true });
  };

  const handleBoxChange = (imgIndex: number, id: string, box: Box2d) => {
    updatePageResults(keyOf(imgIndex), results => results.map(r => (r.id === id ? { ...r, box_2d: box, is_edited_box: true, ocr_text: undefined, text_mask: undefined } : r)), { undoable: true });
  };

  /** 덮기 ↔ 작은 딱지 전환. 자동 판별 결과와 반대로 직접 지정해 저장합니다. */
  /** current: 화면에 보이는 방식 (말풍선이 없어 자동으로 "작게"가 된 경우도 덮기로 바꿀 수 있게 화면이 알려 줌) */
  const handleToggleDisplayMode = (imgIndex: number, id: string, current?: 'cover' | 'tag') => {
    updatePageResults(keyOf(imgIndex), results =>
      results.map(r => (r.id === id ? { ...r, display_mode: (current ?? resolveDisplayMode(r)) === 'tag' ? 'cover' : 'tag' } : r)),
    { undoable: true });
  };

  /** 가로쓰기 ↔ 세로쓰기 직접 지정 (자동 판별보다 우선) */
  const handleSetTextDirection = (imgIndex: number, id: string, direction: 'horizontal' | 'vertical') => {
    updatePageResults(keyOf(imgIndex), results => results.map(r => (r.id === id ? { ...r, text_direction: direction } : r)), { undoable: true });
  };

  /** 원본 말풍선 모양에 맞춰 넣기 켜기/끄기 (자동 판별보다 우선) */
  const handleSetBubbleFit = (imgIndex: number, id: string, enabled: boolean) => {
    updatePageResults(keyOf(imgIndex), results => results.map(r => (r.id === id ? { ...r, fit_bubble: enabled } : r)), { undoable: true });
  };

  /** 덮는 흰 상자의 모서리 둥글기를 말풍선마다 (영역 수정 중 노란 손잡이). wholePage: Shift를 누른 채 놓으면 그 페이지의 모든 말풍선에 */
  const handleSetCornerRadius = (imgIndex: number, id: string, ratio: number, wholePage = false) => {
    // Shift로 페이지 전체에 적용할 때는 같은 종류끼리만 (번역 상자 ↔ 흰색 덧칠)
    updatePageResults(keyOf(imgIndex), results => {
      const target = results.find(r => r.id === id);
      const sameKind = (r: TranslationResult) => !!target && isPaint(r) === isPaint(target);
      return results.map(r => (r.id === id || (wholePage && sameKind(r)) ? { ...r, corner_radius: ratio } : r));
    }, { undoable: true });
  };

  /** 작은 딱지 위치를 직접 옮김. null이면 자동 배치로 되돌림 */
  const handleSetTagPosition = (imgIndex: number, id: string, pos: [number, number] | null) => {
    updatePageResults(keyOf(imgIndex), results => results.map(r => (r.id === id ? { ...r, tag_pos: pos ?? undefined } : r)), { undoable: true });
  };

  /** 작은 딱지 크기를 직접 조절. null이면 기본 크기로 되돌림 */
  const handleSetTagScale = (imgIndex: number, id: string, scale: number | null) => {
    const clamped = scale === null ? undefined : Math.min(TAG_SCALE_MAX, Math.max(TAG_SCALE_MIN, scale));
    updatePageResults(keyOf(imgIndex), results => results.map(r => (r.id === id ? { ...r, tag_scale: clamped } : r)), { undoable: true });
  };

  /** 딱지 위치·크기를 모두 자동으로 되돌림 */
  const handleResetTag = (imgIndex: number, id: string) => {
    updatePageResults(keyOf(imgIndex), results => results.map(r => (r.id === id ? { ...r, tag_pos: undefined, tag_scale: undefined } : r)), { undoable: true });
  };

  const handleReorder = (imgIndex: number, fromIndex: number, toIndex: number) => {
    updatePageResults(keyOf(imgIndex), results => {
      const next = [...results];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    }, { undoable: true });
  };

  const handleSaveEdit = (key: string, id: string, rawText: string) => {
    // 직접 고친 번역도 말줄임표 규칙을 똑같이 적용 (저장했다 다시 열었을 때 모양이 바뀌지 않도록)
    const text = normalizeEllipsis(rawText);
    const edited = translationCache[key]?.find(r => r.id === id);
    if (edited) recordCorrection(edited.original_text, edited.translated_text, text);
    updatePageResults(key, results => results.map(r => (r.id === id ? { ...r, translated_text: text, review: undefined } : r)));
  };

  const handleDismissReview = (key: string, id: string) => {
    updatePageResults(key, results => results.map(r => (r.id === id ? { ...r, review: undefined } : r)));
  };

  /** 재번역·새 영역 번역에도 자동 번역과 같은 맥락(작품 노트·앞 대사·내 교정)을 넣음 */
  const settingsWithContext = (imgIndex: number): TranslationSettings => ({
    ...settings,
    ...buildContextInstruction(notesText, collectRecentPairs(allImages, translationCache, imgIndex, recentPairLimit(notesText)), corrections),
  });

  const handleCreateBox = async (imgIndex: number, box: Box2d) => {
    const img = allImages[imgIndex];
    const key = getCacheKey(img.file);
    const hadCache = !!translationCache[key];
    const id = crypto.randomUUID();

    updatePageResults(
      key,
      results => [...results, { id, box_2d: box, original_text: '...', translated_text: '번역 중...', is_edited_box: true }],
      { persist: false, createIfMissing: true },
    );
    setBubblePending(id, true);

    try {
      const { originalText, translatedText } = await translateRegion(img, box, settingsWithContext(imgIndex));
      updatePageResults(key, results =>
        results.map(r => (r.id === id ? { ...r, original_text: originalText, translated_text: translatedText, review: undefined } : r)),
      );
    } catch (err: any) {
      alert('새 영역 번역 실패: ' + err.message);
      // 원래 번역이 없던 페이지면 캐시를 지워 자동 번역 대상으로 되돌림
      updatePageResults(key, results => {
        const next = results.filter(r => r.id !== id);
        return next.length === 0 && !hadCache ? null : next;
      });
    } finally {
      setBubblePending(id, false);
    }
  };

  const handleRetranslate = async (imgIndex: number, id: string, originalText: string) => {
    const key = keyOf(imgIndex);
    setBubblePending(id, true);
    try {
      const translated = await retranslateText(originalText, settingsWithContext(imgIndex));
      updatePageResults(key, results => results.map(r => (r.id === id ? { ...r, translated_text: translated, review: undefined } : r)));
    } catch (err: any) {
      alert('재번역 실패: ' + err.message);
    } finally {
      setBubblePending(id, false);
    }
  };

  /** 원문을 잘못 읽은 말풍선: 이미지에서 고해상도로 다시 읽고 번역 (품질 검사 재요청과 같은 경로) */
  const handleReread = async (imgIndex: number, id: string) => {
    const key = keyOf(imgIndex);
    const target = translationCache[key]?.find(r => r.id === id);
    if (!target) return;
    setBubblePending(id, true);
    try {
      const { originalText, translatedText, review } = await rereadBubble(allImages[imgIndex], target.box_2d, settingsWithContext(imgIndex));
      // 다시 읽은 원문도 로컬 OCR과 크게 다르면 표시를 남김 (둘 다 확신할 수 없는 말풍선)
      const ocrReview = target.ocr_text && isOcrMismatch(originalText, target.ocr_text) ? OCR_MISMATCH_REVIEW : undefined;
      updatePageResults(key, results => results.map(r => (r.id === id ? { ...r, original_text: originalText, translated_text: translatedText, review: review ?? ocrReview } : r)));
    } catch (err: any) {
      alert('다시 읽기 실패: ' + err.message);
    } finally {
      setBubblePending(id, false);
    }
  };

  /** 원문을 직접 고친 뒤 그 원문으로 다시 번역 */
  const handleEditOriginal = async (imgIndex: number, id: string, originalText: string) => {
    const key = keyOf(imgIndex);
    updatePageResults(key, results => results.map(r => (r.id === id ? { ...r, original_text: originalText } : r)));
    await handleRetranslate(imgIndex, id, originalText);
  };

  /** 말풍선에 넘치는 번역문을 짧게 다시 번역. 결과가 오히려 길면 바꾸지 않음 */
  const handleShorten = async (imgIndex: number, id: string, maxChars: number) => {
    const key = keyOf(imgIndex);
    const target = translationCache[key]?.find(r => r.id === id);
    if (!target) return;
    setBubblePending(id, true);
    try {
      const shortened = await shortenTranslation(target.original_text, target.translated_text, maxChars, settingsWithContext(imgIndex));
      const length = (t: string) => Array.from(t.trim()).length;
      console.info(`[bubble] 짧게 다시 번역: ${length(target.translated_text)}자 → ${length(shortened)}자 (목표 ${maxChars}자)`);
      if (length(shortened) >= length(target.translated_text)) {
        alert('더 짧은 번역을 받지 못해 원래 번역을 유지합니다.');
        return;
      }
      updatePageResults(key, results => results.map(r => (r.id === id ? { ...r, translated_text: shortened } : r)));
    } catch (err: any) {
      alert('짧게 다시 번역 실패: ' + err.message);
    } finally {
      setBubblePending(id, false);
    }
  };

  const handleResumeFromEmpty = (imgIndex: number) => {
    // 현재 페이지부터 끝까지 빈 배열([])로 저장된 캐시를 지워 자동 번역을 재개
    removePages(
      allImages
        .slice(imgIndex)
        .map(img => getCacheKey(img.file))
        .filter(key => translationCache[key]?.length === 0),
    );
    queue.resumeAutoTranslate();
  };

  // ---------- 탐색 ----------

  const goToPage = (index: number) => {
    setHoveredBubble(null);
    setCurrentPageIndex(index);
  };

  /** 검토 표시가 남은 말풍선 (페이지 순서) */
  const reviewItems: ReviewItem[] = allImages.flatMap((img, imgIndex) => {
    const key = getCacheKey(img.file);
    return (translationCache[key] ?? [])
      .filter(r => r.review)
      .map(r => ({ imgIndex, key, id: r.id, review: r.review!, originalText: r.original_text, translatedText: r.translated_text, ocrText: r.ocr_text }));
  });

  /** 일관성 검사·찾기·다듬기에서 번역을 한꺼번에 바꿀 때 (되돌리기 한 번에 모두 되돌아감) */
  const handleApplyChanges = (changes: TranslationChange[]) => {
    const byKey = new Map<string, Map<string, string>>();
    changes.forEach(change => byKey.set(change.key, (byKey.get(change.key) ?? new Map()).set(change.id, change.translated)));
    const undoGroup = crypto.randomUUID();
    byKey.forEach((updates, key) => {
      updatePageResults(key, results => results.map(r => (updates.has(r.id) ? { ...r, translated_text: normalizeEllipsis(updates.get(r.id)!) } : r)), { undoable: true, undoGroup });
    });
  };

  /** 단어장 표기를 따르지 않은 줄들을 하나씩 다시 번역 (메인 엔진, 텍스트만 — 이미지 없이) */
  const handleRetranslateLines = async (refs: LineRef[]) => {
    for (const ref of refs) {
      const imgIndex = allImages.findIndex(img => getCacheKey(img.file) === ref.key);
      if (imgIndex >= 0) await handleRetranslate(imgIndex, ref.id, ref.originalText);
    }
  };

  // ---------- 로컬 OCR 교차 검증 (번역이 끝난 페이지를 뒤에서 한 장씩) ----------
  useOcrCrossCheck({ enabled: localOcr && isCacheReady, images: allImages, translationCache, order: translationQueue, updatePageResults });

  // ---------- 다듬기 (텍스트만 한 번 더 감수) ----------
  const { polish, startPolish, removeProposals } = usePolishPass(work.key);

  const handleStartPolish = (range: [number, number]) => {
    const sources = consistencyPages.filter(page => page.imgIndex + 1 >= range[0] && page.imgIndex + 1 <= range[1]);
    // 작품 노트·내 교정·단어장은 넣고, 직전 대사는 넣지 않음 (대사 전체를 보여주므로)
    startPolish(sources, { ...settings, ...buildContextInstruction(notesText, [], corrections) }, range);
  };

  /** 제안을 적용. 그사이 직접 고친 줄은 건너뜀 */
  const handleApplyPolish = (proposals: PolishProposal[]) => {
    const applicable = proposals.filter(p => translationCache[p.key]?.find(r => r.id === p.id)?.translated_text.trim() === p.before);
    handleApplyChanges(applicable.map(p => ({ key: p.key, id: p.id, translated: p.after })));
    removeProposals(proposals.map(p => p.id));
    const skipped = proposals.length - applicable.length;
    if (skipped > 0) alert(`${skipped}개는 제안을 받은 뒤 번역이 바뀌어 적용하지 않았습니다.`);
  };

  const consistencyPages = allImages
    .map((img, imgIndex) => ({ imgIndex, key: getCacheKey(img.file), results: translationCache[getCacheKey(img.file)] ?? [] }))
    .filter(page => page.results.length > 0);

  const handlePrev = () => {
    if (currentPageIndex > 0) goToPage(getSpreadStartIndex(allImages, currentPageIndex - 1, viewMode));
  };

  const handleNext = () => {
    goToPage(Math.min(currentPageIndex + visibleIndices.length, allImages.length - 1));
  };

  const zoomIn = () => setScale(s => Math.min(s + 0.1, 3.0));
  const zoomOut = () => setScale(s => Math.max(s - 0.1, 0.5));

  // 키보드 단축키 (← 다음 / → 이전 / +·- 확대·축소 / E 영역 수정 / Ctrl·⌘+Z 편집 되돌리기). 창이 떠 있거나 글자를 입력 중이면 무시
  const isAnyModalOpen = !!glossaryDraft || isWorkNotesOpen || !!pendingImport || !!drive.driveFiles || isUsageOpen || isReviewOpen || isStorageOpen || isOptionsOpen || isExportCheckOpen;
  /** 영역 수정에서 한 편집(삭제·이동·크기·표시 방식·방향·모서리 등)을 하나 되돌리고, 그 페이지가 안 보이면 그 페이지로 이동 */
  const handleUndo = () => {
    const key = undo();
    if (!key) return;
    const imgIndex = allImages.findIndex(img => getCacheKey(img.file) === key);
    if (imgIndex >= 0 && !visibleIndices.includes(imgIndex)) goToPage(getSpreadStartIndex(allImages, imgIndex, viewMode));
  };
  const toggleEditing = () => {
    if (scriptStyle === 'overlay') setIsEditingBoxes(prev => !prev);
  };
  const shortcutRef = useRef({ enabled: false, handlePrev, handleNext, zoomIn, zoomOut, handleUndo, toggleEditing });
  useEffect(() => {
    shortcutRef.current = { enabled: allImages.length > 0 && !isAnyModalOpen && !isRestoring, handlePrev, handleNext, zoomIn, zoomOut, handleUndo, toggleEditing };
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const current = shortcutRef.current;
      if (!current.enabled) return;
      if (isPeekKey(event)) {
        event.preventDefault();
        setIsPeeking(true);
        return;
      }
      const action = shortcutFor(event);
      if (!action) return;
      event.preventDefault();
      if (action === 'next') current.handleNext();
      else if (action === 'prev') current.handlePrev();
      else if (action === 'zoomIn') current.zoomIn();
      else if (action === 'zoomOut') current.zoomOut();
      else if (action === 'undo') current.handleUndo();
      else current.toggleEditing();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (isPeekKey(event, true)) setIsPeeking(false);
    };
    // 누른 채 다른 창으로 가면 keyup이 오지 않아 번역이 계속 숨겨진 채로 남음
    const endPeek = () => setIsPeeking(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', endPeek);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', endPeek);
    };
  }, []);

  const handleHoverBubble = (bubble: HoveredBubble | null) => {
    setHoveredBubble(bubble);
    if (bubble && scriptStyle === 'side') {
      document.getElementById(`script-${bubble.imageIndex}-${bubble.bubbleIndex}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  // ---------- 작품 이름 ----------

  /**
   * 이 파일을 어느 작품으로 볼지 직접 지정합니다. 빈 값이면 파일 이름으로 자동 판별.
   * 새 작품 쪽이 비어 있으면 지금까지의 단어장·노트·교정을 가져가고, 이미 있는 작품에 연결하면 그 작품 것을 씀.
   */
  /** carry: 지금 단어장·노트를 새 작품으로 가져갈지 (단어장 창에서 사용자가 고름) */
  const handleRenameWork = (title: string, carry: boolean) => {
    const trimmed = title.trim();
    if (loadedFilename) {
      const aliases = setWorkAlias(loadedFilename, trimmed || null);
      if (carry) carryOverWorkData(work.key, resolveWork(loadedFilename, aliases).key);
      setWorkAliases(aliases);
    } else {
      // 낱장 이미지는 알아볼 파일 이름이 없으므로 작품 이름을 그대로 붙여 둠 (세션 복원 때도 유지됨)
      if (carry) carryOverWorkData(work.key, resolveWork(trimmed || allImages[0]?.file.name, workAliases).key);
      setLoadedFilename(trimmed || null);
    }
  };

  const handleImportLegacyGlossary = (entries: Record<string, string>) => {
    mergeGlossary(entries);
  };

  const handleClearLegacyGlossary = () => {
    if (!confirm('작품별로 나누기 전의 공통 단어장을 지울까요?\n(이미 각 작품 단어장으로 가져온 항목은 그대로 남습니다)')) return;
    clearLegacyGlossary();
    setLegacyGlossary({});
  };

  // ---------- 헤더 동작 ----------

  /** 고른 엔진·모델은 다음 실행에도 유지 */
  const remember = (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch (err) {
      console.warn('설정 저장 실패:', err);
    }
  };

  /** 메인/서브 엔진 역할을 통째로 뒤집습니다. (예: OpenAI가 메인이었으면 Gemini가 메인으로) */
  const handleSwapEngines = () => {
    setMainEngine(prev => {
      const next = prev === 'openai' ? 'gemini' : 'openai';
      remember(MAIN_ENGINE_STORAGE_KEY, next);
      return next;
    });
  };

  const handleGeminiVersionChange = (next: GeminiVersion) => {
    setGeminiVersion(next);
    remember(GEMINI_VERSION_STORAGE_KEY, next);
  };

  const handleOpenAiVersionChange = (next: OpenAiVersion) => {
    setOpenAiVersion(next);
    remember(OPENAI_VERSION_STORAGE_KEY, next);
  };

  // 복사·붙여넣기로 앞뒤 공백·줄바꿈이 섞여 들어오는 경우가 많아 헤더 전송 전에 미리 제거
  const handleOpenaiKeyChange = (rawValue: string) => {
    const value = rawValue.trim();
    setOpenaiKey(value);
    localStorage.setItem(OPENAI_KEY_STORAGE, value);
  };

  const handleGoogleKeyChange = (rawValue: string) => {
    const value = rawValue.trim();
    setGoogleKey(value);
    localStorage.setItem(GOOGLE_KEY_STORAGE, value);
  };

  /** 지금 화면의 덮어쓰기와 같은 글자 크기로 저장하기 위한 기준 (뷰어 페이지 높이·배율·글꼴) */
  const getRenderOptions = () => ({
    displayPageHeight: Math.max(1, (window.innerHeight - VIEWER_CHROME_PX) * scale),
    viewScale: scale,
    fontFamily: getComputedStyle(document.documentElement).fontFamily,
    // 번역 옵션에서 켰을 때만 가운데에 "Personal translation"
    ...(isWatermarkEnabled() ? { watermark: WATERMARK_TEXT } : {}),
  });

  const handleDownloadPage = async (imgIndex: number) => {
    const img = allImages[imgIndex];
    try {
      const canvas = await renderTranslatedPage(img.src, translationCache[getCacheKey(img.file)] ?? [], getRenderOptions());
      const format = exportFormatFor(img.mimeType);
      downloadBlob(await canvasToBlob(canvas, format.type, format.quality), `translated_page_${imgIndex + 1}.${format.ext}`);
    } catch (err) {
      console.error('Failed to render image:', err);
      setError('이미지 다운로드에 실패했습니다.');
    }
  };

  /**
   * 전체 페이지를 원본 해상도로 합성해 ZIP으로 내보냅니다. (저장 전 점검 창에서 확인한 뒤)
   * 화면을 넘기며 캡처하지 않으므로 자동 번역(과금)을 유발하지 않고, 보기 모드와 무관하게 번역이 입혀집니다.
   */
  const handleExportAll = async () => {
    setIsExportCheckOpen(false);
    if (allImages.length === 0 || exportProgress) return;

    const images = allImages;
    const cache = translationCache;
    setExportProgress({ done: 0, total: images.length });
    const renderOptions = getRenderOptions();
    try {
      const zip = new (await loadZipLibrary())();
      const padLength = Math.max(3, String(images.length).length);
      let failed = 0;

      for (let i = 0; i < images.length; i++) {
        const img = images[i];
        try {
          const canvas = await renderTranslatedPage(img.src, cache[getCacheKey(img.file)] ?? [], renderOptions);
          const format = exportFormatFor(img.mimeType);
          const blob = await canvasToBlob(canvas, format.type, format.quality);
          canvas.width = 0; // 큰 캔버스 메모리를 바로 반환
          zip.file(`page_${String(i + 1).padStart(padLength, '0')}.${format.ext}`, blob);
        } catch (err) {
          console.error('Export page failed:', i + 1, err);
          failed++;
        }
        setExportProgress({ done: i + 1, total: images.length });
      }

      const content = await zip.generateAsync({ type: 'blob' });
      downloadBlob(content, loadedFilename ? `${loadedFilename}_translated.zip` : 'manga_translated.zip');
      if (failed > 0) setError(`${failed}장은 변환에 실패해 ZIP에서 제외되었습니다.`);
    } catch (err: any) {
      console.error(err);
      setError(`ZIP 내보내기 실패: ${err?.message ?? err}`);
    } finally {
      setExportProgress(null);
    }
  };

  /** 저장소 창에서 번역 기록을 지웠을 때 */
  const handleTranslationsDeleted = (keys: string[], includesCurrentWork: boolean) => {
    forgetPages(keys);
    if (!includesCurrentWork) return;
    // 지운 직후 보이는 페이지가 다시 번역되며 요금이 나가는 것을 막음
    queue.clearPageErrors();
    queue.setAutoTranslate(false);
    alert('번역 기록을 삭제했습니다.\n다시 번역하려면 상단의 [자동 번역] 버튼을 켜거나, 대본 패널에서 페이지별로 번역하세요.');
  };

  const handleCloseSession = () => {
    if (!confirm('현재 작업을 닫고 첫 화면으로 돌아갈까요?\n(번역 기록과 단어장은 남아 있어 같은 파일을 다시 열면 이어집니다)')) return;
    setAllImages([]);
    setLoadedFilename(null);
    setDriveFileName(null);
    setCurrentPageIndex(0);
    setHoveredBubble(null);
    setIsEditingBoxes(false);
  };

  // 하단 바 번역 상태 (덮어쓰기 모드에는 대본 패널이 없으므로 여기서도 보여줌)
  const visibleKeys = visibleIndices.map(i => getCacheKey(allImages[i].file));
  const visibleFailedIndex = visibleIndices.find((_, n) => {
    const key = visibleKeys[n];
    return !isTranslatedPage(translationCache[key]) && !!queue.pageErrors[key] && !queue.translatingKeys.has(key);
  });

  return (
    <div className="min-h-screen flex flex-col bg-gray-100 font-sans h-screen overflow-hidden">
      <AppHeader
        loadedFilename={loadedFilename}
        imageCount={allImages.length}
        viewMode={viewMode}
        onToggleViewMode={() => setViewMode(prev => (prev === '1page' ? '2page' : '1page'))}
        scriptStyle={scriptStyle}
        onScriptStyleChange={(style) => {
          setScriptStyle(style);
          if (style === 'side') setIsEditingBoxes(false);
        }}
        isEditingBoxes={isEditingBoxes}
        onToggleEditingBoxes={() => setIsEditingBoxes(prev => !prev)}
        isPeeking={isPeeking}
        onPeek={setIsPeeking}
        scale={scale}
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        onAddFiles={() => fileInputRef.current?.click()}
        exportProgress={exportProgress}
        onExportAll={() => setIsExportCheckOpen(true)}
        isDriveSyncing={drive.isDriveSyncing}
        driveTargetName={driveFileName}
        onSaveToDrive={drive.saveToDrive}
        onOpenGlossary={() => setGlossaryDraft({ original: '', translated: '' })}
        glossaryCandidateCount={glossaryCandidates.length}
        onOpenWorkNotes={() => setIsWorkNotesOpen(true)}
        onOpenStorage={() => setIsStorageOpen(true)}
        onOpenUsage={() => setIsUsageOpen(true)}
        onOpenOptions={() => setIsOptionsOpen(true)}
        reviewCount={reviewItems.length}
        onOpenReview={() => setIsReviewOpen(true)}
        onCloseSession={handleCloseSession}
        autoTranslate={queue.autoTranslate}
        isBudgetExceeded={budget.exceeded}
        onToggleAutoTranslate={() => queue.setAutoTranslate(!queue.autoTranslate)}
        mainEngine={mainEngine}
        onSwapEngines={handleSwapEngines}
        openAiVersion={openAiVersion}
        onOpenAiVersionChange={handleOpenAiVersionChange}
        openaiKey={openaiKey}
        onOpenaiKeyChange={handleOpenaiKeyChange}
        geminiVersion={geminiVersion}
        onGeminiVersionChange={handleGeminiVersionChange}
        googleKey={googleKey}
        onGoogleKeyChange={handleGoogleKeyChange}
      />

      <main className="flex-1 flex flex-col p-4 overflow-hidden relative" onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
        {isDragging && allImages.length > 0 && (
          <div className="absolute inset-4 z-[60] rounded-xl border-4 border-dashed border-blue-500 bg-blue-500/10 flex items-center justify-center pointer-events-none">
            <span className="px-4 py-2 bg-white rounded-lg shadow text-blue-700 font-medium">놓으면 이미지를 추가합니다</span>
          </div>
        )}

        <input
          type="file"
          ref={fileInputRef}
          className="hidden"
          multiple
          accept="image/*,.zip,.cbz"
          onChange={(e) => {
            if (e.target.files) processFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {error && (
          <div className="absolute top-4 left-1/2 transform -translate-x-1/2 z-50 p-3 bg-red-100 border border-red-400 text-red-700 rounded-md shadow-lg flex items-center gap-2">
            <span>{error}</span>
            <button onClick={() => setError(null)} className="ml-2 font-bold text-red-900">&times;</button>
          </div>
        )}

        {budget.exceeded && queue.autoTranslate && allImages.length > 0 && budgetNoticeClosedAt !== budget.allowance && (
          <div role="status" className="absolute top-5 left-1/2 -translate-x-1/2 z-40 w-max max-w-[calc(100%-3rem)] px-3 py-1.5 rounded-lg shadow-lg bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-center gap-3">
            <span className="break-keep">
              오늘 사용 금액이 {formatDollars(budget.spent)}로 한도 {formatDollars(budget.allowance)}에 닿아 자동 번역을 멈췄습니다.
            </span>
            <button onClick={allowMoreToday} className="shrink-0 px-2 py-0.5 rounded border border-amber-400 bg-white font-medium hover:bg-amber-100">오늘만 {formatDollars(budget.limit ?? 0)} 더 쓰기</button>
            <button onClick={() => setIsUsageOpen(true)} className="shrink-0 font-medium hover:underline">한도 바꾸기</button>
            <button onClick={() => setBudgetNoticeClosedAt(budget.allowance)} title="안내 닫기" className="shrink-0 font-bold">&times;</button>
          </div>
        )}

        {allImages.length === 0 ? (
          <EmptyState
            isDragging={isDragging}
            isRestoring={isRestoring}
            isDriveSyncing={drive.isDriveSyncing}
            onPickFiles={() => fileInputRef.current?.click()}
            onLoadFromDrive={drive.openDriveFiles}
          />
        ) : (
          <div className="flex-1 flex flex-col gap-4 h-full rounded-xl overflow-hidden">
            <div className="flex-1 flex gap-4 min-h-0">
              <MangaViewer
                images={allImages}
                visibleIndices={visibleIndices}
                viewMode={viewMode}
                scriptStyle={scriptStyle}
                scale={scale}
                onScaleChange={setScale}
                isEditingBoxes={isEditingBoxes}
                showOriginal={isPeeking}
                translationCache={translationCache}
                hoveredBubble={hoveredBubble}
                onHoverBubble={handleHoverBubble}
                onBoxChange={handleBoxChange}
                onToggleDisplayMode={handleToggleDisplayMode}
                onSetTextDirection={handleSetTextDirection}
                onSetTagPosition={handleSetTagPosition}
                onSetTagScale={handleSetTagScale}
                onResetTag={handleResetTag}
                onDelete={handleDeleteBubble}
                onSetBubbleFit={handleSetBubbleFit}
                onSetCornerRadius={handleSetCornerRadius}
                onShorten={handleShorten}
                onReread={handleReread}
                onCreateBox={handleCreateBox}
                onCreatePaint={handleCreatePaint}
                onDeletePaint={handleDeletePaint}
                onDownloadPage={handleDownloadPage}
                footer={
                  <PageNavigator
                    currentPageIndex={currentPageIndex}
                    totalPages={allImages.length}
                    visibleCount={visibleIndices.length}
                    onPrev={handlePrev}
                    onNext={handleNext}
                    onJumpToPage={(pageNumber) => goToPage(getSpreadStartIndex(allImages, pageNumber - 1, viewMode))}
                    isTranslating={visibleKeys.some(key => queue.translatingKeys.has(key))}
                    failedMessage={visibleFailedIndex !== undefined ? queue.pageErrors[keyOf(visibleFailedIndex)]?.message : undefined}
                    onRetryFailed={visibleFailedIndex !== undefined ? () => queue.retryPage(visibleFailedIndex) : undefined}
                  />
                }
              />

              {scriptStyle === 'side' && (
                <ScriptPanel
                  images={allImages}
                  visibleIndices={visibleIndices}
                  viewMode={viewMode}
                  translationCache={translationCache}
                  translatingKeys={queue.translatingKeys}
                  pageErrors={queue.pageErrors}
                  hasApiKey={queue.hasApiKey}
                  mainEngineLabel={mainEngine === 'gemini' ? 'Gemini' : 'OpenAI'}
                  autoTranslate={queue.autoTranslate && !budget.exceeded}
                  hoveredBubble={hoveredBubble}
                  onHoverBubble={setHoveredBubble}
                  pendingBubbleIds={pendingBubbleIds}
                  onSaveEdit={handleSaveEdit}
                  onDismissReview={handleDismissReview}
                  onDelete={handleDeleteBubble}
                  onRetranslate={handleRetranslate}
                  onReread={handleReread}
                  onEditOriginal={handleEditOriginal}
                  onAddToGlossary={(original, translated) => setGlossaryDraft({ original, translated })}
                  onReorder={handleReorder}
                  onToggleDisplayMode={handleToggleDisplayMode}
                  onRetryPage={queue.retryPage}
                  onTranslatePage={(imgIndex) => queue.translatePages([imgIndex])}
                  onResumeFromEmpty={handleResumeFromEmpty}
                />
              )}
            </div>
          </div>
        )}
      </main>

      <Suspense fallback={null}>
      {glossaryDraft && (
        <GlossaryModal
          glossary={glossary}
          initialDraft={glossaryDraft}
          work={work}
          knownWorks={listKnownWorks()}
          onRenameWork={handleRenameWork}
          legacyGlossary={Object.fromEntries(Object.entries(legacyGlossary).filter(([original]) => !(original in glossary)))}
          onImportLegacy={handleImportLegacyGlossary}
          onClearLegacy={handleClearLegacyGlossary}
          onMerge={mergeGlossary}
          onRemove={removeGlossaryEntries}
          bookOriginals={consistencyPages.flatMap(page => page.results.map(r => r.original_text))}
          translatedPages={translatedPageCount}
          totalPages={allImages.length}
          candidates={glossaryCandidates}
          onAcceptCandidate={(original, translated) => { mergeGlossary({ [original]: translated }); removeCandidate(original); }}
          onDismissCandidate={dismissCandidate}
          onClose={() => setGlossaryDraft(null)}
        />
      )}

      {isWorkNotesOpen && (
        <WorkNotesModal
          workName={work.title}
          notes={notes}
          recentPairCount={collectRecentPairs(allImages, translationCache, allImages.length, NOTES_SOURCE_PAIRS).length}
          isRegenerating={isGeneratingNotes}
          canRegenerate={!!activeKey && translatedPageCount > 0}
          autoUpdate={autoNotes}
          onSave={saveNotes}
          onRegenerate={draft => {
            // 저장하지 않은 수정도 먼저 저장해, 그 내용을 바탕으로 정리하고 고정한 줄이 남게 함
            saveNotes(draft);
            regenerateWorkNotes({ previous: draft });
          }}
          onToggleAutoUpdate={() => updateAutoNotes(!autoNotes)}
          corrections={corrections}
          onRemoveCorrection={removeCorrection}
          onClearCorrections={clearCorrections}
          onClose={() => setIsWorkNotesOpen(false)}
        />
      )}

      {isOptionsOpen && (
        <TranslationOptionsModal
          localOcr={localOcr}
          onLocalOcrChange={enabled => { setLocalOcrEnabled(enabled); setLocalOcr(enabled); }}
          onClose={() => setIsOptionsOpen(false)}
        />
      )}

      {isStorageOpen && (
        <StorageModal
          workTitles={Object.fromEntries(listKnownWorks().map(w => [w.key, w.title]))}
          currentWorkKey={work.key}
          onDeleted={handleTranslationsDeleted}
          onClose={() => setIsStorageOpen(false)}
        />
      )}

      {isReviewOpen && (
        <ReviewHubModal
          initialTab={reviewTab}
          onTabChange={setReviewTab}
          onUndoChanges={undo}
          reviewItems={reviewItems}
          pages={consistencyPages}
          glossary={glossary}
          workKey={work.key}
          onJump={(imgIndex) => {
            goToPage(getSpreadStartIndex(allImages, imgIndex, viewMode));
            setScriptStyle('side');
            setIsReviewOpen(false);
          }}
          onDismissReview={handleDismissReview}
          onReread={handleReread}
          onApplyChanges={handleApplyChanges}
          onRetranslateLines={handleRetranslateLines}
          onAddToGlossary={(original, translated) => {
            setIsReviewOpen(false);
            setGlossaryDraft({ original, translated });
          }}
          polish={polish}
          mainEngineLabel={mainEngine === 'gemini' ? 'Gemini' : 'OpenAI'}
          onStartPolish={handleStartPolish}
          onApplyPolish={handleApplyPolish}
          onDiscardPolish={removeProposals}
          onClose={() => setIsReviewOpen(false)}
        />
      )}

      {isExportCheckOpen && (
        <ExportCheckModal
          images={allImages}
          translationCache={translationCache}
          reviewItems={reviewItems}
          renderOptions={getRenderOptions()}
          onJump={(imgIndex, style) => {
            goToPage(getSpreadStartIndex(allImages, imgIndex, viewMode));
            setScriptStyle(style);
            if (style === 'side') setIsEditingBoxes(false);
            setIsExportCheckOpen(false);
          }}
          onExport={handleExportAll}
          onClose={() => setIsExportCheckOpen(false)}
        />
      )}

      {isUsageOpen && (
        <UsageModal workKey={work.key} workTitle={work.title} mainModel={mainEngine === 'gemini' ? modelNameFor(geminiVersion) : modelFor(openAiVersion)} onClose={() => setIsUsageOpen(false)} />
      )}

      {pendingImport && (
        <ImportChoiceModal
          currentTitle={work.title}
          currentPageCount={allImages.length}
          incomingName={pendingImport.loadedFilename ?? ''}
          incomingPageCount={pendingImport.images.length}
          sameWork={resolveWork(pendingImport.loadedFilename, workAliases).key === work.key}
          onReplace={() => resolvePendingImport('replace')}
          onAppend={() => resolvePendingImport('append')}
          onCancel={() => resolvePendingImport(null)}
        />
      )}

      {drive.driveFiles && (
        <DriveModal files={drive.driveFiles} onSelect={drive.loadDriveFile} onClose={drive.closeDriveFiles} />
      )}
      </Suspense>
    </div>
  );
}

export default App;
