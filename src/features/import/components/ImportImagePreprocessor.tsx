import { Button } from "../../../shared/ui/Button";
import { useMemo, useState } from "react";
import { saveImageFiles } from "../../../api";
import { useObjectUrlResources } from "../hooks/useObjectUrlResources";

export default function ImportImagePreprocessor({ onAddImage }: { onAddImage: (filename: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const previewItems = useMemo(() => (file ? [{ key: "preview", file }] : []), [file]);
  const preview = useObjectUrlResources(previewItems).preview?.url ?? "";
  const [rotation, setRotation] = useState(0);
  const [grayscale, setGrayscale] = useState(false);
  const [contrast, setContrast] = useState(110);
  const [error, setError] = useState<string | null>(null);

  const process = async () => {
    if (!file) return;
    setError(null);
    try {
      const image = await loadImage(preview);
      const rotateRight = ((rotation % 360) + 360) % 360;
      const swapped = rotateRight === 90 || rotateRight === 270;
      const canvas = document.createElement("canvas");
      canvas.width = swapped ? image.height : image.width;
      canvas.height = swapped ? image.width : image.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("이미지 보정 캔버스를 만들지 못했습니다.");
      ctx.filter = `${grayscale ? "grayscale(1)" : ""} contrast(${contrast}%)`.trim();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rotateRight * Math.PI) / 180);
      ctx.drawImage(image, -image.width / 2, -image.height / 2);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => {
          if (result) resolve(result);
          else reject(new Error("보정 이미지를 만들지 못했습니다."));
        }, "image/png");
      });
      const processed = new File([blob], `processed-${file.name.replace(/\.[^.]+$/, "")}.png`, {
        type: "image/png",
      });
      const [filename] = await saveImageFiles([processed]);
      if (filename) onAddImage(filename);
    } catch (processError) {
      setError(processError instanceof Error ? processError.message : "이미지를 보정하지 못했습니다.");
    }
  };

  return (
    <div className="image-preprocessor">
      <div className="form-field full">
        <label htmlFor="preprocess-image">GPT용 사진 보정</label>
        <input
          id="preprocess-image"
          type="file"
          accept="image/*"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </div>
      {preview && (
        <>
          <div className="image-preprocess-preview">
            <img
              src={preview}
              alt=""
              style={{
                transform: `rotate(${rotation}deg)`,
                filter: `${grayscale ? "grayscale(1)" : ""} contrast(${contrast}%)`,
              }}
            />
          </div>
          <div className="image-preprocess-controls">
            <Button type="button" size="compact" onClick={() => setRotation((value) => value + 90)}>
              90도 회전
            </Button>
            <label>
              <input
                type="checkbox"
                checked={grayscale}
                onChange={(event) => setGrayscale(event.target.checked)}
              />
              흑백
            </label>
            <label>
              명암
              <input
                type="range"
                min="80"
                max="180"
                value={contrast}
                onChange={(event) => setContrast(Number(event.target.value))}
              />
            </label>
            <Button type="button" size="compact" onClick={process}>
              보정 이미지 첨부
            </Button>
          </div>
        </>
      )}
      {error && <p className="image-field-error">{error}</p>}
    </div>
  );
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("이미지를 불러오지 못했습니다."));
    image.src = src;
  });
}
