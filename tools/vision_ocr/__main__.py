"""Run an offline, opt-in second read. Never fetch a missing model here."""
import argparse
from pathlib import Path
import sys
from zipfile import BadZipFile

from .models import DEFAULT_MODELS


def _offline(event, _args):
    if event in {"socket.connect", "socket.getaddrinfo", "socket.sendto"}:
        raise RuntimeError("Network use is disabled in the OCR review process.")


def main():
    parser = argparse.ArgumentParser(description="Compare a vision job with local Korean PP-OCRv5.")
    parser.add_argument("--job", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--model-dir", type=Path, default=DEFAULT_MODELS)
    args = parser.parse_args()
    sys.addaudithook(_offline)
    from .check import local_reader, run
    try:
        total, flagged = run(args.job, args.out_dir, local_reader(args.model_dir))
    except (OSError, RuntimeError, ValueError, BadZipFile) as exc:
        parser.error(str(exc))
    print(f"{total} questions, {flagged} flagged. Text unchanged. See {args.out_dir / 'ocr-report.json'}")


if __name__ == "__main__":
    main()
