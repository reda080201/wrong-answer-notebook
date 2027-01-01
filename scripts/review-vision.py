"""Run the two isolated, already installed environments. Never install on startup."""
import argparse
from pathlib import Path
import subprocess
import sys
from uuid import uuid4
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "build" / "vision-checks"


def main():
    parser = argparse.ArgumentParser(description="Offline OCR comparison and Import-v2 packaging.")
    parser.add_argument("job", type=Path, help="The vision-job.zip exported by the app")
    args = parser.parse_args()
    source = args.job.resolve(strict=True)
    if not source.is_file() or source.suffix.lower() != ".zip":
        parser.error("Select a vision-job.zip file.")
    ocr = RUNTIME / "ocr/venv/Scripts/python.exe"
    diagram = RUNTIME / "venv/Scripts/python.exe"
    if not (ocr.is_file() and diagram.is_file()):
        parser.error("See tools/vision_ocr/README.md to prepare the two Python 3.12 environments.")
    output = RUNTIME / ("review-" + uuid4().hex[:12])
    output.mkdir(exist_ok=False)
    review = output / "ocr"
    package = output / "package"
    print(f"Output folder: {output}", flush=True)
    subprocess.run([ocr, "-E", "-s", "-m", "tools.vision_ocr", "--job", source, "--out-dir", review],
                   cwd=ROOT, check=True)
    subprocess.run([diagram, "-E", "-s", "-m", "tools.diagram_pipeline", "run-vision", "--job",
                    review / "reviewed-vision-job.zip", "--out-dir", package], cwd=ROOT, check=True)
    result = package / "output-import-v2.zip"
    with ZipFile(result) as archive:
        if "import.json" not in archive.namelist() or archive.testzip() is not None:
            raise ValueError("ZIP integrity check failed.")
    print(f"Review: {review / 'ocr-report.json'}\nImport: {result}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
