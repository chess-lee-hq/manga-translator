import { lazy, type ComponentType } from 'react';
import { loadZipLibrary } from '../lib/zipLibrary';

/**
 * 열 때만 필요한 창들. 첫 화면 파일에서 떼어 내 첫 로딩을 줄이고, 화면이 뜬 뒤 한가할 때 미리 받아 둡니다.
 * (미리 받아 두지 않으면 창을 처음 열 때 멈칫하고, 오래 열어 둔 탭은 새 배포 뒤에 옛 파일이 없어져 창을 못 엶)
 */
type AnyLoader = () => Promise<unknown>;
const loaders: AnyLoader[] = [loadZipLibrary];

/** 창 파일을 못 받았을 때 앱 전체가 오류 화면이 되지 않도록, 그 자리에 안내만 띄움 */
function LoadFailed({ onClose, onCancel }: { onClose?: () => void; onCancel?: () => void }) {
  const close = onClose ?? onCancel;
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={close}>
      <div className="bg-white rounded-xl shadow-2xl max-w-sm w-full p-6 text-sm text-gray-700" onClick={e => e.stopPropagation()}>
        <p className="mb-4">창을 불러오지 못했습니다. 인터넷 연결을 확인하거나, 새 버전이 배포됐을 수 있으니 새로고침해 주세요. (번역 기록은 그대로입니다)</p>
        <div className="flex justify-end gap-2">
          {close && <button onClick={close} className="px-3 py-1.5 rounded border border-gray-300">닫기</button>}
          <button onClick={() => location.reload()} className="px-3 py-1.5 rounded bg-blue-600 text-white">새로고침</button>
        </div>
      </div>
    </div>
  );
}

function deferred<P extends object>(load: () => Promise<ComponentType<P>>) {
  loaders.push(load);
  return lazy(async () => {
    try {
      return { default: await load() };
    } catch (error) {
      console.error('창을 불러오지 못했습니다:', error);
      return { default: LoadFailed as ComponentType<P> };
    }
  });
}

export const DriveModal = deferred(() => import('./DriveModal').then(m => m.DriveModal));
export const ExportCheckModal = deferred(() => import('./ExportCheckModal').then(m => m.ExportCheckModal));
export const GlossaryModal = deferred(() => import('./GlossaryModal').then(m => m.GlossaryModal));
export const ImportChoiceModal = deferred(() => import('./ImportChoiceModal').then(m => m.ImportChoiceModal));
export const ReviewHubModal = deferred(() => import('./ReviewHubModal').then(m => m.ReviewHubModal));
export const StorageModal = deferred(() => import('./StorageModal').then(m => m.StorageModal));
export const TranslationOptionsModal = deferred(() => import('./TranslationOptionsModal').then(m => m.TranslationOptionsModal));
export const UsageModal = deferred(() => import('./UsageModal').then(m => m.UsageModal));
export const WorkNotesModal = deferred(() => import('./WorkNotesModal').then(m => m.WorkNotesModal));

/** 첫 화면이 뜬 뒤 나머지를 미리 받아 둠. 실패해도 창을 열 때 다시 시도하므로 무시 */
export function preloadDeferred(delayMs = 1500): () => void {
  const timer = setTimeout(() => loaders.forEach(load => load().catch(() => {})), delayMs);
  return () => clearTimeout(timer);
}
