import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { v4 as uuidv4 } from "uuid";
import type { EntryFormData } from "../../types";
import { IMPORT_LIMITS } from "../../features/import/services/importLimits";
import { mapEntryImportImageReferences, normalizeImportImageKey } from "../../utils/importImageReferences";
import { errorMessage } from "./shared";
import { getStorageBackendKind, proxyRequest } from "../storageBackend";
import { pickBrowserFiles } from "./browserFilePicker";

export const IMAGE_URL_CACHE_LIMIT = 128;
const MAX_CACHED_BLOB_BYTES = 32 * 1024 * 1024;
const FILE_URL_EXPIRY = 5 * 60_000;
const imageUrlCache = new Map<string, { url: string; bytes: number; lastUsed: number }>();
const imageRequests = new Map<string, Promise<string>>();
let cachedBlobBytes = 0;
/** Per-file cap for browser/Tauri image import (aligned with `IMPORT_LIMITS.MAX_IMAGE_BYTES`). */
export const MAX_IMPORT_IMAGE_BYTES = IMPORT_LIMITS.MAX_IMAGE_BYTES;

export async function pickImages(): Promise<string[]> {
  if (!isTauri()) {
    return pickImagesBrowser();
  }

  // Use the new dialog-based command which handles file selection internally
  // This prevents path injection attacks by using Tauri's native dialog
  try {
    const filenames = await invoke<string[]>("save_images_from_dialog");
    return filenames || [];
  } catch (error) {
    // User cancelled dialog is not an error
    if (String(error).includes("파일을 선택하지 않았습니다")) {
      return [];
    }
    throw new Error(errorMessage(error, "이미지를 저장하지 못했습니다."), {
      cause: error,
    });
  }
}

export function createBrowserImageKey(filename: string): string {
  return `img_${uuidv4()}_${filename}`;
}

export async function saveImageFiles(files: FileList | File[]): Promise<string[]> {
  const names: string[] = [];
  try {
    const { validateImportImage } = await import("../../features/import/services/validateImportImage");
    for (const file of Array.from(files)) {
      const extension = file.name.match(/\.(png|jpe?g|webp)$/i)?.[1]?.toLowerCase();
      if (!extension) throw new Error(`${file.name}은(는) 지원하지 않는 이미지 형식입니다.`);
      const expectedMime = extension === "webp" ? "image/webp" : extension.startsWith("jp") ? "image/jpeg" : "image/png";
      if (file.type && file.type !== expectedMime) throw new Error(`${file.name}의 MIME 형식이 확장자와 일치하지 않습니다.`);
      if (file.size > MAX_IMPORT_IMAGE_BYTES) {
        throw new Error(`${file.name} 파일이 너무 큽니다. 이미지는 파일당 25MB 이하만 저장할 수 있습니다.`);
      }
      await validateImportImage(file);
      const backendKind = getStorageBackendKind();
      if (backendKind === "tauri") {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const filename = await invoke<string>("save_import_image_bytes", {
          bytes,
          filename: file.name,
          mime: file.type || undefined,
        });
        names.push(filename);
        continue;
      }
      if (backendKind === "desktop-proxy") {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = "";
        for (const byte of bytes) binary += String.fromCharCode(byte);
        const result = await proxyRequest<{ filename: string }>("/v1/images", {
          method: "POST",
          body: JSON.stringify({ filename: file.name, bytesBase64: btoa(binary) }),
        });
        names.push(result.filename);
        continue;
      }
      const dataUrl = await fileToDataUrl(file);
      const key = createBrowserImageKey(file.name);
      const { putBrowserImage } = await import("./browserImageStore");
      await putBrowserImage(key, dataUrl);
      names.push(key);
    }
  } catch (error) {
    await Promise.all(names.map((filename) => deleteImage(filename).catch(() => undefined)));
    throw new Error(errorMessage(error, "이미지를 저장하지 못했습니다."), { cause: error });
  }
  return names;
}

export async function saveImportAssetFiles(files: File[]): Promise<{ savedFilenames: string[]; savedAssets: Array<{ sourceName: string; sourceKey: string; savedFilename: string }>; sourceToSaved: Record<string, string> }> {
  const normalizedKeys = files.map((file) => normalizeImportImageKey(file.name));
  const duplicate = normalizedKeys.find((key, index) => normalizedKeys.indexOf(key) !== index);
  if (duplicate) throw new Error(`중복된 이미지 파일명이 있습니다: ${duplicate}`);
  const savedFilenames: string[] = [];
  const savedAssets: Array<{ sourceName: string; sourceKey: string; savedFilename: string }> = [];
  const sourceToSaved: Record<string, string> = {};
  try {
    for (const file of files) {
      const [saved] = await saveImageFiles([file]);
      savedFilenames.push(saved);
      const sourceKey = normalizeImportImageKey(file.name);
      sourceToSaved[sourceKey] = saved;
      savedAssets.push({ sourceName: file.name, sourceKey, savedFilename: saved });
    }
  } catch (error) {
    await Promise.all(savedFilenames.map((filename) => deleteImage(filename).catch(() => undefined)));
    throw error;
  }
  return { savedFilenames, savedAssets, sourceToSaved };
}

export function rewriteImportAssetReferences<T extends Partial<EntryFormData>>(data: T, sourceToSaved: Record<string, string>): T {
  return mapEntryImportImageReferences(data, (filename) => sourceToSaved[normalizeImportImageKey(filename)] ?? filename) as T;
}

async function pickImagesBrowser(): Promise<string[]> {
  const files = await pickBrowserFiles("image/*", true);
  return files.length ? saveImageFiles(files) : [];
}

function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export async function getImageUrl(filename: string): Promise<string> {
  const cached = imageUrlCache.get(filename);
  if (cached) {
    const now = Date.now();
    if (cached.url.startsWith("blob:") || cached.lastUsed > now - FILE_URL_EXPIRY) {
      imageUrlCache.delete(filename);
      imageUrlCache.set(filename, { ...cached, lastUsed: now });
      return cached.url;
    }
    forgetImageUrl(filename);
  }
  const pending = imageRequests.get(filename);
  if (pending) return pending;
  const request = resolveImageUrl(filename, () => imageRequests.get(filename) === request);
  imageRequests.set(filename, request);
  try { return await request; }
  finally { if (imageRequests.get(filename) === request) imageRequests.delete(filename); }
}

async function resolveImageUrl(filename: string, isCurrent: () => boolean): Promise<string> {
  const backendKind = getStorageBackendKind();
  if (backendKind === "isolated-browser") {
    const { getBrowserImage } = await import("./browserImageStore");
    return await getBrowserImage(filename) ?? "";
  }
  if (backendKind === "desktop-proxy") {
    const response = await fetch(`${import.meta.env.VITE_DESKTOP_STORAGE_BRIDGE_URL}/v1/images/${encodeURIComponent(filename)}`, {
      headers: { Authorization: `Bearer ${import.meta.env.VITE_DESKTOP_STORAGE_BRIDGE_TOKEN}` },
    });
    if (!response.ok) throw new Error((await response.text()) || "이미지를 불러오지 못했습니다.");
    const blob = await response.blob();
    if (!isCurrent()) throw new Error("이미지 요청이 취소되었습니다.");
    if (blob.size > MAX_CACHED_BLOB_BYTES) {
      const url = await fileToDataUrl(blob);
      if (!isCurrent()) throw new Error("이미지 요청이 취소되었습니다.");
      return url;
    }
    const url = URL.createObjectURL(blob);
    cacheImageUrl(filename, url, blob.size);
    return url;
  }
  if (!isTauri()) {
    return "";
  }

  try {
    const path = await invoke<string>("get_image_file_path", { filename });
    const url = convertFileSrc(path);
    if (!isCurrent()) throw new Error("이미지 요청이 취소되었습니다.");
    cacheImageUrl(filename, url);
    return url;
  } catch (error) {
    throw new Error(errorMessage(error, "이미지를 불러오지 못했습니다."), {
      cause: error,
    });
  }
}

function forgetImageUrl(filename: string) {
  const stored = imageUrlCache.get(filename);
  if (!stored) return;
  if (stored.url.startsWith("blob:")) URL.revokeObjectURL(stored.url);
  cachedBlobBytes -= stored.bytes;
  imageUrlCache.delete(filename);
}

function cacheImageUrl(filename: string, url: string, bytes = 0): void {
  forgetImageUrl(filename);
  imageUrlCache.set(filename, { url, bytes, lastUsed: Date.now() });
  cachedBlobBytes += bytes;
  while (imageUrlCache.size > IMAGE_URL_CACHE_LIMIT || cachedBlobBytes > MAX_CACHED_BLOB_BYTES) {
    const oldest = imageUrlCache.keys().next().value;
    if (oldest === undefined) return;
    forgetImageUrl(oldest);
  }
}

export function discardExpiredFileUrls(): void {
  const cutoff = Date.now() - FILE_URL_EXPIRY;
  for (const [filename, entry] of imageUrlCache) {
    // A proxy Blob URL may still be owned by a mounted image.
    if (!entry.url.startsWith("blob:") && entry.lastUsed <= cutoff) forgetImageUrl(filename);
  }
}

export function clearImageUrlCache(filename?: string): void {
  if (filename) {
    imageRequests.delete(filename);
    forgetImageUrl(filename);
  } else {
    imageRequests.clear();
    for (const name of imageUrlCache.keys()) forgetImageUrl(name);
  }
}

export async function deleteImage(filename: string, options: { excludePendingDeletionIds?: readonly string[] } = {}): Promise<void> {
  try {
    if (getStorageBackendKind() === "isolated-browser") {
      const { getBrowserProtectedImageReferences, loadBrowserEntriesForImageReferences } = await import("./browserImageReferences");
      const references = getBrowserProtectedImageReferences(loadBrowserEntriesForImageReferences(), options);
      if (references.has(filename)) return;
      const { deleteBrowserImage } = await import("./browserImageStore");
      await deleteBrowserImage(filename);
      clearImageUrlCache(filename);
      return;
    }
    if (getStorageBackendKind() === "desktop-proxy") {
      await proxyRequest(`/v1/images/${encodeURIComponent(filename)}`, {
        method: "DELETE",
        ...(options.excludePendingDeletionIds?.length ? { body: JSON.stringify({ excludePendingDeletionIds: options.excludePendingDeletionIds }) } : {}),
      });
      clearImageUrlCache(filename);
      return;
    }
    if (!isTauri()) {
      return;
    }
    await invoke("delete_image", { filename, ...(options.excludePendingDeletionIds?.length ? { excludePendingDeletionIds: options.excludePendingDeletionIds } : {}) });
    clearImageUrlCache(filename);
  } catch (error) {
    throw new Error(errorMessage(error, "이미지를 삭제하지 못했습니다."), {
      cause: error,
    });
  }
}
