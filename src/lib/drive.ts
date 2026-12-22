import { buildCacheKey } from "./cacheKey";
import { sanitizeResults } from "./results";
import { loadZipLibrary } from './zipLibrary';
import { sanitizeVoices, type CharacterVoice } from './characterVoices';
import type { Correction } from './corrections';
import type { TranslationResult } from './gemini';

export interface MangaSaveData {
  version: string;
  timestamp: string;
  lastReadPage?: number;
  glossary?: Record<string, string>;
  /** 작품 노트 (인물·말투 요약) */
  notes?: string;
  /** 인물별 말투표 */
  characters?: CharacterVoice[];
  /** 사용자가 직접 고친 번역 기록 */
  corrections?: Correction[];
  images: {
    filename: string;
    mimeType: string;
    translations: TranslationResult[];
  }[];
}

/**
 * 드라이브에 저장할 기본 파일 이름.
 * 드라이브에서 불러온·마지막으로 저장한 이름이 있으면 그 이름을 유지해 같은 파일을 덮어쓰게 합니다.
 */
export function defaultBackupFilename(driveFileName: string | null | undefined, workName: string | null | undefined, now: Date = new Date()): string {
  if (driveFileName?.trim()) return driveFileName.trim();
  if (workName?.trim()) return `${workName.trim()}.zip`;
  return `Manga_${now.toISOString().replace(/[:.]/g, '-')}.zip`;
}

export async function uploadToGoogleDrive(
  accessToken: string,
  zipBlob: Blob,
  fileName: string
): Promise<string> {
  const metadata = {
    name: fileName,
    mimeType: 'application/zip',
  };

  const boundary = '-------314159265358979323846';
  const delimiter = `\r\n--${boundary}\r\n`;
  const closeDelimiter = `\r\n--${boundary}--`;

  const bodyPrefix = delimiter +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(metadata) +
    delimiter +
    'Content-Type: application/zip\r\n\r\n';
  // ZIP을 메모리에 한 번 더 복사하지 않고 Blob 그대로 이어 붙임 (권수가 큰 작품은 수백 MB)
  const multipartBlob = new Blob([bodyPrefix, zipBlob, closeDelimiter], { type: `multipart/related; boundary=${boundary}` });

  // 1. 같은 이름의 파일이 이미 있으면 덮어씀
  const query = `name='${fileName.replace(/'/g, "\\'")}' and trashed=false`;
  const searchRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id)`, {
    headers: { 'Authorization': `Bearer ${accessToken}` }
  });
  if (searchRes.status === 401) throw new Error('AUTH_EXPIRED');
  let existingFileId: string | null = null;
  if (searchRes.ok) {
    const searchData = await searchRes.json();
    if (searchData.files && searchData.files.length > 0) existingFileId = searchData.files[0].id;
  }

  // 2. 있으면 갱신(PATCH), 없으면 새로 만듦(POST)
  const url = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=multipart`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
  const response = await fetch(url, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: { 'Authorization': `Bearer ${accessToken}` },
    body: multipartBlob,
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('AUTH_EXPIRED');
    const err = await response.json();
    throw new Error(err.error?.message || 'Drive upload failed');
  }
  const data = await response.json();
  return data.id;
}

export async function listMangaSaves(accessToken: string): Promise<any[]> {
  const query = "mimeType='application/zip' and trashed=false";
  const response = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name,createdTime,size)&orderBy=createdTime desc`, {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
    }
  });
  
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('AUTH_EXPIRED');
    }
    throw new Error('Failed to fetch file list');
  }
  const data = await response.json();
  return data.files || [];
}

export async function downloadFromGoogleDrive(accessToken: string, fileId: string): Promise<Blob> {
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
    }
  });
  
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('AUTH_EXPIRED');
    }
    throw new Error('Failed to download file');
  }
  return await response.blob();
}

export async function createMangaZip(
  images: { file: File; mimeType: string }[],
  translations: Record<string, TranslationResult[]>,
  lastReadPage: number = 0,
  glossary?: Record<string, string>,
  notes?: string,
  corrections?: Correction[],
  characters?: CharacterVoice[],
): Promise<Blob> {
  const zip = new (await loadZipLibrary())();
  const manifest: MangaSaveData = {
    version: '1.0',
    timestamp: new Date().toISOString(),
    lastReadPage,
    glossary,
    notes,
    corrections: corrections?.length ? corrections : undefined,
    characters: characters?.length ? characters : undefined,
    images: []
  };

  const imagesFolder = zip.folder("images");
  if (!imagesFolder) throw new Error("Failed to create folder in zip");

  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    const ext = img.file.name.split('.').pop() || 'jpg';
    const filename = `page_${String(i).padStart(3, '0')}.${ext}`;
    
    imagesFolder.file(filename, await img.file.arrayBuffer());

    const key = buildCacheKey(img.file.name, img.file.size);
    const result = translations[key]; // Do not default to [] if undefined

    manifest.images.push({
      filename,
      mimeType: img.mimeType,
      translations: result
    });
  }

  zip.file("manga_data.json", JSON.stringify(manifest, null, 2));

  return await zip.generateAsync({ type: "blob" });
}

export async function extractMangaZip(zipBlob: Blob): Promise<{
  images: { file: File; mimeType: string }[],
  translations: Record<string, TranslationResult[]>,
  lastReadPage: number,
  glossary?: Record<string, string>,
  notes?: string,
  corrections?: Correction[],
  characters?: CharacterVoice[],
}> {
  const zip = await (await loadZipLibrary()).loadAsync(await zipBlob.arrayBuffer());
  const dataFile = zip.file("manga_data.json");
  if (!dataFile) throw new Error("Invalid manga save file: missing manga_data.json");
  
  const manifestStr = await dataFile.async("string");
  const manifest: MangaSaveData = JSON.parse(manifestStr);
  
  const loadedImages: { file: File; mimeType: string }[] = [];
  const loadedTranslations: Record<string, TranslationResult[]> = {};
  
  for (const imgData of manifest.images) {
    const imgFile = zip.file(`images/${imgData.filename}`);
    if (!imgFile) continue;

    const bytes = await imgFile.async("uint8array");
    const blob = new Blob([bytes as BlobPart], { type: imgData.mimeType });
    const file = new File([blob], imgData.filename, { type: imgData.mimeType, lastModified: Date.now() });

    loadedImages.push({
      file,
      mimeType: imgData.mimeType
    });

    const key = buildCacheKey(imgData.filename, blob.size);
    const translations = sanitizeResults(imgData.translations);
    if (translations) {
      loadedTranslations[key] = translations;
    }
  }

  return { images: loadedImages, translations: loadedTranslations, lastReadPage: manifest.lastReadPage || 0, glossary: manifest.glossary, notes: manifest.notes, corrections: Array.isArray(manifest.corrections) ? manifest.corrections : undefined, characters: sanitizeVoices(manifest.characters) };
}
