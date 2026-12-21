import type { Subject } from "../../../types";
import {
  isSafeImportAssetReference,
  parseAllInOneImport,
  type ImportedStudyDocument,
} from "../../../utils/importStudyText";
import {
  collectEntryImportImageReferences,
  mapEntryImportImageReferences,
  normalizeImportImageKey,
} from "../../../utils/importImageReferences";
import { IMPORT_LIMITS } from "./importLimits";
import {
  readZipImport,
  validateImportAssetReferences,
  type ZipImportAsset,
  type ZipImportResult,
} from "./zipImport";
import { validateImportImage } from "./validateImportImage";

const imageFileKey = normalizeImportImageKey;

function isSupportedImageFile(name: string): boolean {
  return /\.(png|jpe?g|webp)$/i.test(name);
}

const MAX_IMPORT_JSON_BYTES = IMPORT_LIMITS.MAX_JSON_BYTES;
const MAX_IMPORT_IMAGE_COUNT = IMPORT_LIMITS.MAX_IMAGE_COUNT;
const MAX_IMPORT_IMAGE_BYTES = IMPORT_LIMITS.MAX_IMAGE_BYTES;
const MAX_IMPORT_TOTAL_IMAGE_BYTES = IMPORT_LIMITS.MAX_UNCOMPRESSED_BYTES;

function assertImportJsonSize(name: string, size: number) {
  if (size > MAX_IMPORT_JSON_BYTES) {
    throw new Error(
      `${name} 파일이 너무 큽니다. JSON은 ${MAX_IMPORT_JSON_BYTES / 1024 / 1024}MB 이하만 가져올 수 있습니다.`,
    );
  }
}

function assertImportImages(files: File[]) {
  if (files.length > MAX_IMPORT_IMAGE_COUNT) {
    throw new Error(`이미지가 너무 많습니다. 한 번에 ${MAX_IMPORT_IMAGE_COUNT}개 이하만 가져올 수 있습니다.`);
  }
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > MAX_IMPORT_TOTAL_IMAGE_BYTES) {
    throw new Error(
      `이미지 전체 용량이 너무 큽니다. 전체 ${MAX_IMPORT_TOTAL_IMAGE_BYTES / 1024 / 1024}MB 이하만 가져올 수 있습니다.`,
    );
  }
  const oversized = files.find((file) => file.size > MAX_IMPORT_IMAGE_BYTES);
  if (oversized) {
    throw new Error(
      `${oversized.name} 파일이 너무 큽니다. 이미지는 파일당 ${MAX_IMPORT_IMAGE_BYTES / 1024 / 1024}MB 이하만 가져올 수 있습니다.`,
    );
  }
}

async function readPackageFiles(
  files: File[],
  options: Parameters<typeof readZipImport>[1],
): Promise<ZipImportResult> {
  const zipFile = files.find((file) => file.name.toLowerCase().endsWith(".zip"));
  if (zipFile) {
    const result = await readZipImport(zipFile, options);
    assertImportImages(result.imageFiles);
    assertImportJsonSize(result.jsonName, new Blob([result.jsonText]).size);
    return result;
  }

  const jsonFiles = files.filter((file) => file.name.toLowerCase().endsWith(".json"));
  if (jsonFiles.length !== 1) throw new Error("import.json 1개와 이미지 파일들을 함께 선택해 주세요.");
  assertImportJsonSize(jsonFiles[0].name, jsonFiles[0].size);
  const imageFiles = files.filter((file) => isSupportedImageFile(file.name));
  assertImportImages(imageFiles);
  await Promise.all(imageFiles.map(validateImportImage));
  return {
    jsonText: await jsonFiles[0].text(),
    jsonName: jsonFiles[0].name,
    imageFiles,
    imageAssets: imageFiles.map((file) => ({ sourcePath: file.name, file })),
  };
}

export async function readImportPackage(
  files: File[],
  fallbackSubject: Subject,
  options: Parameters<typeof readZipImport>[1] = {},
) {
  const { jsonText, jsonName, imageFiles, imageAssets } = await readPackageFiles(files, options);
  const document = linkPackageDocument(jsonText, jsonName, imageFiles, imageAssets, fallbackSubject);
  return { jsonText, jsonName, document };
}

function linkPackageDocument(
  jsonText: string,
  jsonName: string,
  imageFiles: File[],
  imageAssets: ZipImportAsset[],
  fallbackSubject: Subject,
): ImportedStudyDocument {
  const imported = parseAllInOneImport(jsonText, jsonName, fallbackSubject);
  validateImportAssetReferences(
    jsonText,
    imageAssets.map((asset) => asset.sourcePath),
  );
  const imageKeys = imageFiles.map((file) => imageFileKey(file.name));
  const duplicateKey = imageKeys.find((key, index) => imageKeys.indexOf(key) !== index);
  if (duplicateKey) throw new Error(`중복된 이미지 파일명이 있습니다: ${duplicateKey}`);
  const imageByName = new Map(imageAssets.map((asset) => [imageFileKey(asset.sourcePath), asset.file]));
  const filesToSave: File[] = [];
  const fileIndexByKey = new Map<string, number>();

  for (const entry of imported.entries) {
    const allReferenced = collectEntryImportImageReferences(entry);
    const unsafeReference = allReferenced.find((image) => !isSafeImportAssetReference(image));
    if (unsafeReference)
      throw new Error(`JSON의 이미지 참조 \`${unsafeReference}\`가 안전한 파일명이 아닙니다.`);
    const referenced = allReferenced;
    for (const image of referenced) {
      const key = imageFileKey(image);
      const file = imageByName.get(key);
      if (!file) {
        throw new Error(`JSON에서 참조한 이미지 \`${image}\`를 찾을 수 없습니다.`);
      }
      if (fileIndexByKey.has(key)) continue;
      fileIndexByKey.set(key, filesToSave.length);
      filesToSave.push(file);
    }
  }

  return {
    ...imported,
    assetFiles: filesToSave,
    warnings: imported.warnings ?? [],
    entries: imported.entries.map((entry) => ({
      ...entry,
      ...mapEntryImportImageReferences(
        entry,
        (image) => {
          if (!isSafeImportAssetReference(image)) return undefined;
          return fileIndexByKey.has(imageFileKey(image)) ? image : undefined;
        },
        { removeUnmapped: true },
      ),
    })),
  };
}
