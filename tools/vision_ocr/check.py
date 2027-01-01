"""Compare isolated printed question regions. Never substitute OCR text."""
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unicodedata
from zipfile import ZipFile

from tools.diagram_pipeline.image_io import crop_image, decode, pdf_page
from tools.diagram_pipeline.security import (
    MAX_IMAGE, MAX_INPUT, PipelineError, json_bytes, plain_path, read_bytes, relative_path, write_new,
)
from tools.diagram_pipeline.vision_adapter import unpack_job
from tools.diagram_pipeline.vision_schema import load_vision, parse_vision
from .models import model_paths


def local_reader(model_dir):
    paths = model_paths(model_dir)
    from rapidocr import ModelType, OCRVersion, RapidOCR
    engine = RapidOCR(params={
        "Global.use_cls": False, "Global.log_level": "warning",
        "Det.model_path": paths["det"], "Rec.model_path": paths["rec"],
        "Rec.lang_type": "korean",
        "Det.ocr_version": OCRVersion.PPOCRV5, "Rec.ocr_version": OCRVersion.PPOCRV5,
        "Det.model_type": ModelType.MOBILE, "Rec.model_type": ModelType.MOBILE,
        "EngineConfig.onnxruntime.intra_op_num_threads": 2,
        "EngineConfig.onnxruntime.inter_op_num_threads": 1,
    })

    def read(image):
        result = engine(image)
        lines = [{"text": text, "score": float(score)}
                 for text, score in zip(result.txts or (), result.scores or (), strict=True)]
        if result.boxes is not None and len(result.boxes) == len(lines):
            return reading_order(lines, result.boxes)
        return lines
    return read


def reading_order(lines, boxes):
    """A detached question number can be detected after its line. Sort within a row, not across rows."""
    located = []
    for line, box in zip(lines, boxes, strict=True):
        left = min(float(p[0]) for p in box)
        top = min(float(p[1]) for p in box)
        bottom = max(float(p[1]) for p in box)
        located.append((top, bottom, left, line))
    rows = []
    for top, bottom, left, line in sorted(located, key=lambda item: item[0]):
        if not rows or top > rows[-1][0]:
            rows.append(((top + bottom) / 2, []))
        rows[-1][1].append((left, line))
    return [line for _, row in rows for _, line in sorted(row, key=lambda item: item[0])]


def _printed_text(question):
    parts = []
    for segment in question["contentSegments"]:
        if segment["type"] == "table":
            parts.extend(" ".join(row) for row in segment["rows"])
        elif segment["type"] != "figure":
            parts.append(segment.get("latex", segment.get("text", "")))
    text = "\n".join(parts) or question["questionText"]
    return "\n".join([text, *question["choices"]])


def _compact(text):
    text = re.sub(r"\[FIGURE:[^\]]+\]", "", text)
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"\\leq?\b|<=", "≤", text)
    text = re.sub(r"\\geq?\b|>=", "≥", text)
    text = re.sub(r"\\neq?\b|!=", "≠", text)
    return re.sub(r"[\s{}$]", "", text).replace("−", "-")


def compare(question, lines):
    """Heuristics are prompts for inspection, never correctness scores."""
    if not lines:
        return ["문항 영역에서 글자를 읽지 못했습니다."]
    expected = _printed_text(question)
    observed = "\n".join(line["text"] for line in lines)
    reasons = []
    if any(line["score"] < 0.7 for line in lines):
        reasons.append("인식 신뢰도가 낮은 줄이 있습니다.")
    prefix = r"^\s*(\d{1,4})\s*(?:번[.)]?|[.)](?!\d))"
    number = re.match(prefix, observed)
    if number and question["questionNumber"]:
        printed = question["questionNumber"].strip().removesuffix("번")
        if printed.isdecimal() and printed.lstrip("0") != number[1].lstrip("0"):
            reasons.append("인쇄 번호와 문항 번호를 대조하세요.")
    a, b = (_compact(re.sub(prefix, "", text, count=1)) for text in (expected, observed))
    if not a:
        return [*reasons, "비교할 전사 본문이 없습니다."]
    if max(len(a), len(b)) > 4096:
        reasons.append("긴 지문은 숫자와 부호 위주로만 비교했습니다.")
    elif SequenceMatcher(None, a, b, autojunk=False).ratio() < 0.86:
        reasons.append("본문 또는 선택지의 글자 차이가 큽니다.")
    if re.findall(r"\d+", a) != re.findall(r"\d+", b):
        reasons.append("숫자 또는 선택지 순서가 다릅니다.")
    if re.findall(r"[+\-=<>≤≥≠]", a) != re.findall(r"[+\-=<>≤≥≠]", b):
        reasons.append("부호·등호·부등호가 다릅니다.")
    if any(a.count(word) != b.count(word) for word in ("않", "아닌", "옳지", "이상", "이하", "미만", "초과")):
        reasons.append("부정 표현 또는 범위 조건을 확인하세요.")
    return reasons


def _refs(question):
    refs = []
    for ref in [question["source"], *question.get("sourceRefs", [])]:
        if ref not in refs:
            refs.append(ref)
    return refs


def _ocr_records(analysis, sources, read):
    items = [(entry["entryKey"], q) for entry in analysis["entries"] for q in entry["questions"]]
    ownership = Counter((ref["sourceKey"], ref["page"]) for _, q in items for ref in _refs(q))
    if not items or sum(ownership.values()) > 1000:
        raise PipelineError("Use a job with 1..1000 question regions.")
    records = []
    for key, question in items:
        regions, lines, reasons = [], [], []
        for ref in _refs(question):
            source_key, page = ref["sourceKey"], ref["page"]
            path = sources[source_key]
            rect = ref.get("questionRect")
            region = {**ref, "lines": []}
            regions.append(region)
            if not rect and ownership[source_key, page] != 1:
                reasons.append("여러 문항 중 영역 좌표가 없어 이 페이지 대조를 건너뛰었습니다.")
                continue
            if not rect:
                reasons.append("문항 영역 좌표가 없어 전체 페이지로 대조했습니다.")
            if path.suffix.lower() == ".pdf":
                image = pdf_page(path, page, crop=rect)
            else:
                if page != 1:
                    raise PipelineError("An image can only reference physical page 1.")
                image = decode(read_bytes(path, MAX_IMAGE), path.suffix)
                if rect:
                    with image as full:
                        image = crop_image(full, rect)
            with image:
                region["lines"] = read(image)
            lines.extend(region["lines"])
        if lines or not reasons:
            reasons.extend(compare(question, lines))
        reasons = list(dict.fromkeys(reasons))
        if reasons:
            warning = {"field": "localOcr", "severity": "warning", "reason": " ".join(reasons)}
            if warning not in question["uncertainties"]:
                question["uncertainties"].append(warning)
        records.append({"entryKey": key, "questionKey": question["questionKey"], "questionNumber": question["questionNumber"],
                        "transcription": _printed_text(question), "regions": regions, "warnings": reasons})
    return records


def run(job_path: Path, output: Path, read):
    """Return a fresh review package. Check the extracted evidence before and after writing."""
    if plain_path(output).exists():
        raise PipelineError("Choose a new OCR output directory.")
    with TemporaryDirectory(prefix="vision-ocr-") as scratch:
        work = Path(scratch) / "job"
        job = unpack_job(job_path, work)
        analysis = load_vision(work / "analysis.json")
        sources = {s["sourceKey"]: relative_path(work, s["filename"]) for s in job["sources"]}
        if set(sources) != {s["sourceKey"] for s in analysis["sources"]}:
            raise PipelineError("OCR job and analysis have different sources.")
        records = _ocr_records(analysis, sources, read)
        data = json_bytes(analysis)
        parse_vision(data.decode("utf-8"))
        updated = Path(scratch) / "reviewed-vision-job.zip"
        with ZipFile(updated, "x") as archive:
            archive.writestr("analysis.json", data)
            archive.write(work / "job.json", "job.json")
            for source in job["sources"]:
                archive.write(sources[source["sourceKey"]], source["filename"])
        verified = Path(scratch) / "verified"
        unpack_job(updated, verified)
        if load_vision(verified / "analysis.json") != analysis:
            raise PipelineError("OCR review copy mismatch.")
        count = sum(bool(record["warnings"]) for record in records)
        output.mkdir(parents=True, exist_ok=False)
        write_new(output / "ocr-report.json", json_bytes({
            "engine": "RapidOCR / PP-OCRv5 Korean mobile / ONNX Runtime CPU",
            "questionCount": len(records), "withWarnings": count, "questions": records,
        }))
        write_new(output / "analysis.json", data)
        write_new(output / updated.name, read_bytes(updated, MAX_INPUT))
        return len(records), count
