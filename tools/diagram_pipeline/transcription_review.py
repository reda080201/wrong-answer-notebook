"""Keep the offline adapter conservative about contradictory visual evidence."""
import re
import unicodedata


def number_key(number):
    return re.sub(r"^0+(?=\d)", "", re.sub(r"\s|번$", "", number or ""))


def entry_audit(vision, entry):
    audit = vision["audit"]
    numbers = [q["questionNumber"] for q in entry["questions"] if q["questionNumber"]]
    actual = {number_key(n) for n in numbers}
    # The document-wide audit has no entry key. Never assign another exam's
    # missing numbers to this entry just because its printed numbers overlap.
    expected = []
    if len(vision["entries"]) == 1:
        for field in ("expectedQuestionNumbers", "missingQuestionNumbers", "detectedQuestionNumbers"):
            expected.extend(audit.get(field, []))
    expected = list(dict.fromkeys([*expected, *numbers]))
    return {
        "expectedQuestionNumbers": expected,
        "detectedQuestionNumbers": numbers,
        "missingQuestionNumbers": [n for n in expected if number_key(n) not in actual],
        "uncertainQuestionNumbers": [n for n in audit["uncertainQuestionNumbers"] if number_key(n) in actual],
    }


def _compact(value):
    value = unicodedata.normalize("NFC", value).replace("−", "-")
    value = re.sub(r"\\(?:left|right)(?![a-z])|\\[()[\],!;:]|\$|\[FIGURE:[^\]]+\]", "", value)
    value = re.sub(r"\\(leq?(?:slant)?|geq?(?:slant)?|neq?)(?![a-zA-Z])", lambda m: {"l": "≤", "g": "≥", "n": "≠"}[m[1][0]], value)
    value = value.replace("<=", "≤").replace(">=", "≥").replace("!=", "≠")
    return re.sub(r"([_^])\{([a-zA-Z0-9])\}", r"\1\2", re.sub(r"\s+", "", value))


def _conflicting_text(q):
    original = _compact(q["questionText"])
    if not original:
        return False
    def skeleton(text):
        return re.sub(r"\d+", "#", re.sub(r"[<>≤≥=≠+\-^_]", "", text))
    for types in (("text",), ("text", "condition", "equation")):
        projected = _compact("".join(segment.get("text", segment.get("latex", ""))
                                     for segment in q["contentSegments"] if segment["type"] in types))
        if projected == original:
            return False
        if projected and skeleton(projected) == skeleton(original):
            return True
    return False


def review_reasons(q, figures, audit):
    reasons = []
    for obj in [q, *figures]:
        for flag in obj["uncertainties"]:
            if flag["severity"] in ("warning", "error"):
                reasons.append(f'{flag["field"]} · {flag["reason"]}')
    if number_key(q["questionNumber"]) in {number_key(n) for n in audit["uncertainQuestionNumbers"]}:
        reasons.append("인쇄된 문항 번호 확인 필요")
    if _conflicting_text(q):
        reasons.append("문제 본문과 표시용 조각의 수식·수치가 다릅니다.")
    fields = [q["questionText"], *q["choices"], *(s.get("latex", s.get("text", "")) for s in q["contentSegments"])]
    if any("\x0c" in text or "\x08" in text for text in fields):
        reasons.append("수식의 역슬래시와 제어 문자를 확인하세요.")
    answer = q.get("studyAssessment", {}).get("sourceAnswer", {}).get("value")
    if q["choices"] and answer:
        markers = [re.match(r"^\s*([①-⑩]|\(\d{1,2}\)|\d{1,2}[.)])", c) for c in q["choices"]]
        def numeric(text):
            return unicodedata.normalize("NFKC", text).strip(" ()번.")
        if all(markers) and numeric(answer).isdigit() and numeric(answer) not in {numeric(m[1]) for m in markers}:
            reasons.append("원문 정답이 선택지 번호에 없습니다.")
    return list(dict.fromkeys(reasons))
