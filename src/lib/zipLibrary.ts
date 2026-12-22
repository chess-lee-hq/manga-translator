/** 압축 라이브러리는 ZIP을 열거나 만들 때만 필요해 첫 화면 파일에서 떼어 둠 (화면이 뜬 뒤 deferredModals.preloadDeferred가 미리 받아 둠) */
export const loadZipLibrary = async () => (await import('jszip')).default;
