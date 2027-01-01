"""Explicit acquisition of pinned RapidOCR PP-OCRv5 Korean ONNX models."""
import argparse
from pathlib import Path
from urllib.request import urlopen

from tools.diagram_pipeline.security import PipelineError, digest, read_bytes, write_new

DEFAULT_MODELS = Path(__file__).resolve().parents[2] / "build/vision-checks/ocr/models"
BASE = "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5"
# From rapidocr 3.10.1 default_models.yaml, ONNX Runtime PP-OCRv5 routes.
MODELS = {
    "det/ch_PP-OCRv5_det_mobile.onnx": "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae",
    "rec/korean_PP-OCRv5_rec_mobile.onnx": "cd6e2ea50f6943ca7271eb8c56a877a5a90720b7047fe9c41a2e541a25773c9b",
}
MAX_MODEL = 16 * 1024**2


def model_paths(directory, *, download=False):
    paths = {}
    for name, expected in MODELS.items():
        role, filename = name.split("/")
        path = directory / filename
        if download and not path.exists():
            with urlopen(f"{BASE}/{name}", timeout=90) as response:
                data = response.read(MAX_MODEL + 1)
            if digest(data) != expected:
                raise PipelineError(f"Model download hash mismatch: {filename}")
            write_new(path, data)
        if not path.exists():
            raise PipelineError(f"Missing {filename}. Run python -m tools.vision_ocr.models first.")
        if digest(read_bytes(path, MAX_MODEL)) != expected:
            raise PipelineError(f"Model hash mismatch: {filename}")
        paths[role] = str(path.absolute())
    return paths


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Download and verify the local Korean OCR models only.")
    parser.add_argument("--model-dir", type=Path, default=DEFAULT_MODELS)
    for model in model_paths(parser.parse_args().model_dir, download=True).values():
        print(model)
