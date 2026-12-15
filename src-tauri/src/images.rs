use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use uuid::Uuid;

use crate::notebook_store::NotebookStore;
use crate::{app_dir, write_bytes_atomic};

pub(crate) const MAX_IMPORT_IMAGE_BYTES: u64 = 25 * 1024 * 1024;
const MAX_IMAGE_DIMENSION: u32 = 16_384;
const MAX_IMAGE_PIXELS: u64 = 64_000_000;
const MAX_IMAGE_DECODED_BYTES: u64 = 256 * 1024 * 1024;

pub(crate) fn images_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app_dir(app)?.join("images");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

pub(crate) fn is_allowed_image_extension(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "webp"
    )
}

pub(crate) fn validate_image_filename(filename: &str) -> Result<(), String> {
    if filename.trim().is_empty() || filename != filename.trim() {
        return Err("이미지 파일명이 올바르지 않습니다.".into());
    }
    if filename.contains("..") || filename.contains('/') || filename.contains('\\') {
        return Err("이미지 파일명에 경로를 포함할 수 없습니다.".into());
    }
    let path = Path::new(filename);
    if path.is_absolute() {
        return Err("이미지 파일명에 절대 경로를 사용할 수 없습니다.".into());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .ok_or_else(|| "이미지 확장자를 확인할 수 없습니다.".to_string())?;
    if !is_allowed_image_extension(ext) {
        return Err("지원하지 않는 이미지 형식입니다.".into());
    }
    Ok(())
}

pub(crate) fn image_path(app: &tauri::AppHandle, filename: &str) -> Result<PathBuf, String> {
    validate_image_filename(filename)?;
    Ok(images_dir(app)?.join(filename))
}

pub(crate) fn validate_image_header_bytes(bytes: &[u8], ext: &str) -> Result<(), String> {
    let valid = match ext.to_ascii_lowercase().as_str() {
        "png" => bytes.len() >= 8 && bytes[..8] == [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a],
        "jpg" | "jpeg" => {
            bytes.len() >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff
        }
        "gif" => bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a"),
        "webp" => bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        _ => false,
    };
    if valid {
        Ok(())
    } else {
        Err("이미지 파일 내용이 확장자와 일치하지 않습니다.".into())
    }
}

pub(crate) fn validate_image_magic(path: &Path, ext: &str, max_bytes: u64) -> Result<(), String> {
    let metadata = fs::metadata(path).map_err(|e| e.to_string())?;
    if metadata.len() > max_bytes {
        let max_mb = max_bytes / 1024 / 1024;
        return Err(format!(
            "이미지 파일이 너무 큽니다. {max_mb}MB 이하만 저장할 수 있습니다."
        ));
    }
    let file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > max_bytes {
        return Err("이미지 파일이 너무 큽니다.".into());
    }
    validate_decoded_image(&bytes, ext)
}

pub(crate) fn validate_decoded_image(bytes: &[u8], ext: &str) -> Result<(), String> {
    validate_image_header_bytes(bytes, ext)?;
    let dimensions = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|error| error.to_string())?
        .into_dimensions()
        .map_err(|error| format!("이미지 크기를 확인할 수 없습니다: {error}"))?;
    let pixels = u64::from(dimensions.0) * u64::from(dimensions.1);
    if dimensions.0 == 0
        || dimensions.1 == 0
        || dimensions.0 > MAX_IMAGE_DIMENSION
        || dimensions.1 > MAX_IMAGE_DIMENSION
        || pixels > MAX_IMAGE_PIXELS
        || pixels.saturating_mul(4) > MAX_IMAGE_DECODED_BYTES
    {
        return Err("이미지 해상도가 허용 범위를 넘습니다.".into());
    }
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|error| error.to_string())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_IMAGE_DIMENSION);
    limits.max_image_height = Some(MAX_IMAGE_DIMENSION);
    limits.max_alloc = Some(MAX_IMAGE_DECODED_BYTES);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|error| format!("이미지를 디코딩할 수 없습니다: {error}"))?;
    if image.width() == 0 || image.height() == 0 {
        return Err("빈 이미지를 저장할 수 없습니다.".into());
    }
    Ok(())
}

pub(crate) fn compatible_image_extensions(left: &str, right: &str) -> bool {
    let left = left.to_ascii_lowercase();
    let right = right.to_ascii_lowercase();
    left == right || (left == "jpg" && right == "jpeg") || (left == "jpeg" && right == "jpg")
}

pub(crate) fn extension_from_magic(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8 && bytes[..8] == [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a] {
        Some("png")
    } else if bytes.len() >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff {
        Some("jpeg")
    } else if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
        Some("gif")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

pub(crate) fn validate_import_filename_hint(filename: &str) -> Result<(), String> {
    let trimmed = filename.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    if trimmed != filename {
        return Err("이미지 파일명이 올바르지 않습니다.".into());
    }
    if trimmed.contains("..") || trimmed.contains('/') || trimmed.contains('\\') {
        return Err("이미지 파일명에 경로를 포함할 수 없습니다.".into());
    }
    if Path::new(trimmed).is_absolute() {
        return Err("이미지 파일명에 절대 경로를 사용할 수 없습니다.".into());
    }
    Ok(())
}

pub(crate) fn extension_for_image_mime(mime: &str) -> Option<&'static str> {
    match mime.trim().to_ascii_lowercase().as_str() {
        "image/png" => Some("png"),
        "image/jpeg" | "image/jpg" => Some("jpeg"),
        "image/gif" => Some("gif"),
        "image/webp" => Some("webp"),
        _ => None,
    }
}

pub(crate) fn resolve_import_image_extension(
    filename: Option<&str>,
    mime: Option<&str>,
    bytes: &[u8],
) -> Result<String, String> {
    let magic_ext = extension_from_magic(bytes)
        .ok_or_else(|| "지원하지 않는 이미지 형식입니다.".to_string())?;

    let file_ext = filename
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .and_then(|value| {
            Path::new(value)
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.to_ascii_lowercase())
        });

    if let Some(ref ext) = file_ext {
        if !is_allowed_image_extension(ext) {
            return Err("지원하지 않는 이미지 형식입니다.".into());
        }
        if !compatible_image_extensions(ext, magic_ext) {
            return Err("이미지 파일 내용이 확장자와 일치하지 않습니다.".into());
        }
    }

    let mime_ext = mime
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .and_then(extension_for_image_mime)
        .map(str::to_string);

    if let Some(ref ext) = mime_ext {
        if !compatible_image_extensions(ext, magic_ext) {
            return Err("이미지 MIME 타입이 파일 내용과 일치하지 않습니다.".into());
        }
        if let Some(ref file_ext) = file_ext {
            if !compatible_image_extensions(ext, file_ext) {
                return Err("이미지 MIME 타입이 파일명 확장자와 일치하지 않습니다.".into());
            }
        }
    }

    Ok(file_ext
        .or(mime_ext)
        .unwrap_or_else(|| magic_ext.to_string()))
}

pub(crate) fn save_import_image_bytes_to_dir(
    dir: &Path,
    bytes: &[u8],
    filename: Option<&str>,
    mime: Option<&str>,
) -> Result<String, String> {
    if let Some(name) = filename {
        validate_import_filename_hint(name)?;
    }
    if bytes.is_empty() {
        return Err("이미지 데이터가 비어 있습니다.".into());
    }
    if bytes.len() as u64 > MAX_IMPORT_IMAGE_BYTES {
        let max_mb = MAX_IMPORT_IMAGE_BYTES / 1024 / 1024;
        return Err(format!(
            "이미지 파일이 너무 큽니다. {max_mb}MB 이하만 저장할 수 있습니다."
        ));
    }

    let ext = resolve_import_image_extension(filename, mime, bytes)?;
    validate_decoded_image(bytes, &ext)?;

    let generated = format!("{}.{}", Uuid::new_v4(), ext);
    validate_image_filename(&generated)?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    write_bytes_atomic(&dir.join(&generated), bytes)?;
    Ok(generated)
}

#[tauri::command]
pub(crate) fn save_import_image_bytes(
    app: tauri::AppHandle,
    bytes: Vec<u8>,
    filename: Option<String>,
    mime: Option<String>,
) -> Result<String, String> {
    save_import_image_bytes_to_dir(
        &images_dir(&app)?,
        &bytes,
        filename.as_deref(),
        mime.as_deref(),
    )
}

#[tauri::command]
/// Save image from a file selected via native file dialog.
/// Shows a file picker dialog to the user, then validates and saves the selected image.
/// This prevents arbitrary path traversal attacks by letting the OS file picker select the file.
pub(crate) fn save_image_from_dialog(app: tauri::AppHandle) -> Result<String, String> {
    // Show native file dialog for image selection using rfd
    let file_path = rfd::FileDialog::new()
        .add_filter("Images", &["png", "jpg", "jpeg", "gif", "webp"])
        .pick_file()
        .ok_or("파일을 선택하지 않았습니다.")?;

    // Canonicalize path to prevent directory traversal attacks
    let canonical_path = file_path
        .canonicalize()
        .map_err(|e| format!("파일 경로를 확인할 수 없습니다: {}", e))?;

    // Validate extension from the canonical path
    let ext = canonical_path
        .extension()
        .and_then(|e| e.to_str())
        .ok_or_else(|| "이미지 확장자를 확인할 수 없습니다.".to_string())?
        .to_ascii_lowercase();

    if !is_allowed_image_extension(&ext) {
        return Err("지원하지 않는 이미지 형식입니다.".into());
    }

    // Validate image header/magic bytes
    validate_image_magic(&canonical_path, &ext, MAX_IMPORT_IMAGE_BYTES)?;

    // Generate unique filename for storage
    let filename = format!("{}.{}", Uuid::new_v4(), ext);
    let dest = image_path(&app, &filename)?;

    // Copy file to images directory
    fs::copy(&canonical_path, &dest).map_err(|e| e.to_string())?;
    Ok(filename)
}

#[tauri::command]
pub(crate) fn save_images_from_dialog(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    // Show native file dialog for multiple image selection using rfd
    let file_paths = rfd::FileDialog::new()
        .add_filter("Images", &["png", "jpg", "jpeg", "gif", "webp"])
        .pick_files()
        .ok_or("파일을 선택하지 않았습니다.")?;

    if file_paths.is_empty() {
        return Err("파일을 선택하지 않았습니다.".into());
    }

    let mut validated_paths = Vec::with_capacity(file_paths.len());
    for file_path in file_paths {
        // Canonicalize path to prevent directory traversal attacks
        let canonical_path = file_path
            .canonicalize()
            .map_err(|e| format!("파일 경로를 확인할 수 없습니다: {}", e))?;

        // Validate extension from the canonical path
        let ext = canonical_path
            .extension()
            .and_then(|e| e.to_str())
            .ok_or_else(|| "이미지 확장자를 확인할 수 없습니다.".to_string())?
            .to_ascii_lowercase();

        if !is_allowed_image_extension(&ext) {
            return Err("지원하지 않는 이미지 형식입니다.".into());
        }

        // Validate image header/magic bytes
        validate_image_magic(&canonical_path, &ext, MAX_IMPORT_IMAGE_BYTES)?;

        validated_paths.push((canonical_path, ext));
    }

    let mut saved_filenames = Vec::with_capacity(validated_paths.len());
    let result = (|| -> Result<(), String> {
        for (canonical_path, ext) in validated_paths {
            let filename = format!("{}.{}", Uuid::new_v4(), ext);
            let dest = image_path(&app, &filename)?;

            fs::copy(&canonical_path, &dest).map_err(|e| e.to_string())?;
            saved_filenames.push(filename);
        }
        Ok(())
    })();
    if let Err(error) = result {
        for filename in &saved_filenames {
            if let Ok(path) = image_path(&app, filename) {
                let _ = fs::remove_file(path);
            }
        }
        return Err(error);
    }

    Ok(saved_filenames)
}

#[tauri::command]
pub(crate) fn get_image_file_path(
    app: tauri::AppHandle,
    filename: String,
) -> Result<String, String> {
    let path = image_path(&app, &filename)?;
    if !path.exists() {
        return Err("이미지를 찾을 수 없습니다.".into());
    }
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub(crate) async fn read_image_thumbnail(
    app: tauri::AppHandle,
    filename: String,
) -> Result<String, String> {
    use base64::Engine;
    static DECODER: std::sync::LazyLock<Arc<tokio::sync::Semaphore>> =
        std::sync::LazyLock::new(|| Arc::new(tokio::sync::Semaphore::new(1)));
    let path = image_path(&app, &filename)?;
    let permit = Arc::clone(&DECODER)
        .acquire_owned()
        .await
        .map_err(|err| err.to_string())?;
    tokio::task::spawn_blocking(move || -> Result<String, String> {
        let _permit = permit;
        let root = path
            .parent()
            .ok_or("이미지 폴더를 찾을 수 없습니다.")?
            .canonicalize()
            .map_err(|err| err.to_string())?;
        let file = path.canonicalize().map_err(|err| err.to_string())?;
        if file.parent() != Some(root.as_path()) {
            return Err("이미지 위치가 저장 폴더 밖입니다.".into());
        }
        let mut bytes = Vec::new();
        fs::File::open(file)
            .map_err(|err| err.to_string())?
            .take(MAX_IMPORT_IMAGE_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|err| err.to_string())?;
        if bytes.len() as u64 > MAX_IMPORT_IMAGE_BYTES {
            return Err("미리보기용 이미지 용량 제한을 넘었습니다.".into());
        }
        let cursor = std::io::Cursor::new(bytes.as_slice());
        let (width, height) = image::ImageReader::new(cursor.clone())
            .with_guessed_format()
            .map_err(|err| err.to_string())?
            .into_dimensions()
            .map_err(|err| err.to_string())?;
        if u64::from(width) * u64::from(height) > MAX_IMAGE_PIXELS {
            return Err("미리보기용 이미지 해상도 제한을 넘었습니다.".into());
        }
        let mut reader = image::ImageReader::new(cursor)
            .with_guessed_format()
            .map_err(|err| err.to_string())?;
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(MAX_IMAGE_DIMENSION);
        limits.max_image_height = Some(MAX_IMAGE_DIMENSION);
        limits.max_alloc = Some(MAX_IMAGE_DECODED_BYTES);
        reader.limits(limits);
        let thumb = reader
            .decode()
            .map_err(|err| err.to_string())?
            .thumbnail(240, 320)
            .into_rgb8();
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 72)
            .encode_image(&thumb)
            .map_err(|err| err.to_string())?;
        Ok(format!(
            "data:image/jpeg;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(jpeg)
        ))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) fn delete_image(
    app: tauri::AppHandle,
    store: tauri::State<'_, Arc<NotebookStore>>,
    filename: String,
    exclude_pending_deletion_ids: Option<Vec<String>>,
) -> Result<(), String> {
    store.with_write_lock(|| {
        let excluded = exclude_pending_deletion_ids.as_deref().unwrap_or(&[]);
        let protected = if excluded.is_empty() {
            store.is_referenced_image(&filename)?
        } else {
            store
                .protected_image_filenames(excluded)?
                .contains(&filename)
        };
        if protected {
            return Ok(());
        }
        let path = image_path(&app, &filename)?;
        if path.exists() {
            fs::remove_file(path).map_err(|e| e.to_string())?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn import_image_byte_limit_is_25mb() {
        assert_eq!(MAX_IMPORT_IMAGE_BYTES, 25 * 1024 * 1024);
    }

    #[test]
    fn validates_image_filenames() {
        assert!(validate_image_filename("abc.png").is_ok());
        assert!(validate_image_filename("abc.JPG").is_ok());
        assert!(validate_image_filename("../abc.png").is_err());
        assert!(validate_image_filename("nested/abc.png").is_err());
        assert!(validate_image_filename("nested\\abc.png").is_err());
        assert!(validate_image_filename("abc.txt").is_err());
        assert!(validate_image_filename("").is_err());
    }

    #[test]
    fn validates_image_headers() {
        assert!(validate_image_header_bytes(
            &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a],
            "png"
        )
        .is_ok());
        assert!(validate_image_header_bytes(&[0xff, 0xd8, 0xff], "jpg").is_ok());
        assert!(validate_image_header_bytes(b"not an image", "png").is_err());
    }

    #[test]
    fn detects_image_extension_from_magic_bytes() {
        let png = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        assert_eq!(extension_from_magic(&png), Some("png"));
        assert_eq!(extension_from_magic(&[0xff, 0xd8, 0xff]), Some("jpeg"));
        assert_eq!(extension_from_magic(b"GIF89a"), Some("gif"));
        assert!(extension_from_magic(b"not-an-image").is_none());
    }

    #[test]
    fn resolves_import_image_extension_from_filename_mime_or_magic() {
        let png = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        assert_eq!(
            resolve_import_image_extension(Some("scan.png"), None, &png).unwrap(),
            "png"
        );
        assert_eq!(
            resolve_import_image_extension(None, Some("image/png"), &png).unwrap(),
            "png"
        );
        assert_eq!(
            resolve_import_image_extension(None, None, &png).unwrap(),
            "png"
        );
        assert!(resolve_import_image_extension(Some("scan.txt"), None, &png).is_err());
        assert!(resolve_import_image_extension(Some("scan.jpg"), None, &png).is_err());
        assert!(
            resolve_import_image_extension(None, Some("image/png"), &[0xff, 0xd8, 0xff]).is_err()
        );
    }

    #[test]
    fn rejects_unsafe_import_filename_hints() {
        assert!(validate_import_filename_hint("../scan.png").is_err());
        assert!(validate_import_filename_hint("nested/scan.png").is_err());
        assert!(validate_import_filename_hint("scan.png").is_ok());
    }

    #[test]
    fn rejects_header_only_and_decodes_supported_formats() {
        let dir = tempfile::tempdir().unwrap();
        assert!(save_import_image_bytes_to_dir(
            dir.path(),
            &[137, 80, 78, 71, 13, 10, 26, 10],
            Some("bad.png"),
            None
        )
        .is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
        for (format, extension) in [
            (image::ImageFormat::Png, "png"),
            (image::ImageFormat::Jpeg, "jpg"),
            (image::ImageFormat::WebP, "webp"),
        ] {
            let image = image::DynamicImage::ImageRgb8(image::RgbImage::new(2, 2));
            let mut output = std::io::Cursor::new(Vec::new());
            image.write_to(&mut output, format).unwrap();
            let filename = format!("valid.{extension}");
            assert!(save_import_image_bytes_to_dir(
                dir.path(),
                output.get_ref(),
                Some(&filename),
                None
            )
            .is_ok());
            let damaged = &output.get_ref()[..12];
            assert!(
                save_import_image_bytes_to_dir(dir.path(), damaged, Some(&filename), None).is_err()
            );
        }
    }

    #[test]
    fn rejects_dimensions_over_the_decode_budget_before_allocating_pixels() {
        let image =
            image::DynamicImage::ImageRgb8(image::RgbImage::new(MAX_IMAGE_DIMENSION + 1, 1));
        let mut bytes = Vec::new();
        image
            .write_to(
                &mut std::io::Cursor::new(&mut bytes),
                image::ImageFormat::Png,
            )
            .unwrap();
        assert!(validate_decoded_image(&bytes, "png")
            .unwrap_err()
            .contains("해상도"));
    }

    #[test]
    fn saves_import_image_bytes_atomically() {
        let dir = tempfile::tempdir().expect("tempdir");
        let png = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=").unwrap();

        let filename =
            save_import_image_bytes_to_dir(dir.path(), &png, Some("import.png"), Some("image/png"))
                .expect("save import image");

        assert!(filename.ends_with(".png"));
        let saved = fs::read(dir.path().join(&filename)).expect("read saved image");
        assert_eq!(saved, png);
    }

    #[test]
    fn rejects_oversized_import_image_bytes() {
        let dir = tempfile::tempdir().expect("tempdir");
        let oversized = vec![0u8; (MAX_IMPORT_IMAGE_BYTES + 1) as usize];

        let oversize_err =
            save_import_image_bytes_to_dir(dir.path(), &oversized, Some("big.png"), None)
                .expect_err("oversized image");
        assert!(oversize_err.contains("25MB"));

        let empty_err = save_import_image_bytes_to_dir(dir.path(), &[], Some("empty.png"), None)
            .expect_err("empty image");
        assert!(empty_err.contains("비어"));
    }
}
