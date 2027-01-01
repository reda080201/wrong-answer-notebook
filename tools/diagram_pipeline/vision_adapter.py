"""Bind model observations to inspected immutable evidence; no model trust is promoted."""
import copy
from datetime import datetime, timezone
import json
import re
import stat
import unicodedata
import uuid
import zipfile
from pathlib import Path
from urllib.parse import quote
from .security import MAX_INPUT, PipelineError, digest, json_bytes, load_json, plain_path, read_bytes, relative_path, write_new
from .vision_schema import load_vision
from .transcription_review import entry_audit, review_reasons, number_key


def question_identity(entry_key, question_key):
    return "/".join(quote(part, safe="") for part in (entry_key, question_key))


def normalize_answer(value, multiple_choice=True):
    compact = str(value or "").strip()
    if not multiple_choice:
        return compact
    for index, token in enumerate("①②③④⑤⑥⑦⑧⑨⑩", 1):
        compact = compact.replace(token, str(index))
    compact = re.sub(r"[\s()]|번", "", compact).removesuffix(".")
    if not re.fullmatch(r"[0-9,]+", compact):
        return compact
    return ",".join(str(number) for number in sorted(int(token) for token in compact.split(",") if token))


def identity(*parts):
    return "v_" + digest(json_bytes(parts))[:28]


def learning_candidate_id(entry_key, question_key, candidate_type, content):
    normalized = " ".join(unicodedata.normalize("NFKC", content).split())
    name = json.dumps([entry_key, question_key, candidate_type, normalized], ensure_ascii=False, separators=(",", ":"))
    return "vision_" + str(uuid.uuid5(uuid.NAMESPACE_URL, name))


def import_vision(inspection, analysis, source_map, out, excluded=()):
    from .pipeline import validate_manifest
    manifest = load_json(inspection)
    vision = load_vision(analysis)
    mapping = load_json(source_map)
    if not isinstance(mapping, dict) or any(not isinstance(v, str) for v in mapping.values()) or set(mapping) != {s["sourceKey"] for s in vision["sources"]}:
        raise PipelineError("source-map must exactly match observed source keys")
    by_id = {s["id"]: s for s in manifest["sources"]}
    for source in vision["sources"]:
        bound = by_id.get(mapping[source["sourceKey"]])
        if not bound or source.get("pageCount", len(bound["pages"])) != len(bound["pages"]):
            raise PipelineError("Source page count/identity mismatch")
    def reference(ref):
        result = {"sourceId": mapping[ref["sourceKey"]], "page": ref["page"]}
        if ref["page"] > len(by_id[result["sourceId"]]["pages"]):
            raise PipelineError("Source physical page is out of range")
        if "questionRect" in ref:
            result["crop"] = ref["questionRect"]
        return result
    blocked = []
    prepared = copy.deepcopy(manifest)
    prepared.update(entries=[], figures=[], visionJob={"analysisState": "observed", "generationState": "not_started", "integrityState": "unchecked", "mathematicalEquivalence": "not_proven", **({"stage": "prepackage_validated"} if vision["schemaVersion"] == "wrong-answer-notebook-vision-v2" else {})})
    excluded = set(excluded)
    known = {question_identity(e["entryKey"], q["questionKey"]) for e in vision["entries"] for q in e["questions"]}
    if not excluded <= known:
        raise PipelineError("Unknown excluded question identity")
    for entry in vision["entries"]:
        target = {"id": identity(entry["entryKey"]), "title": entry["title"], "subject": entry["subject"], "questions": [], "template": {"answerKey": []}}
        rejected_notes = list(dict.fromkeys(entry.get("rejectedNotes", [])))
        for question in entry["questions"]:
            rejected_notes.extend(note for note in question.get("rejectedNotes", []) if note not in rejected_notes)
        target["template"]["rejectedNotes"] = rejected_notes
        target["template"]["rejectedNotesMode"] = "observation"
        target["template"]["importantNotes"] = copy.deepcopy(entry.get("importantNotes", []))
        audit = entry_audit(vision, entry)
        target["template"]["audit"] = audit
        notes = target["template"]["importantNotes"]
        warnings = list(dict.fromkeys(vision["audit"]["warnings"]))
        if len(vision["entries"]) > 1 and vision["audit"]["missingQuestionNumbers"]:
            warnings.append("전체 자료에서 소속 회차를 확인해야 하는 누락 번호 · " + ", ".join(vision["audit"]["missingQuestionNumbers"]))
        notes.extend({"text": text} for text in warnings if text.strip() and text not in notes)
        target["template"]["learningBlocks"] = []
        if vision["schemaVersion"] == "wrong-answer-notebook-vision-v2":
            target["template"]["questionMeta"] = []
        for q in entry["questions"]:
            key = question_identity(entry["entryKey"], q["questionKey"])
            number = q["questionNumber"]
            ambiguous = not number_key(number) or sum(number_key(other["questionNumber"]) == number_key(number) for other in entry["questions"] if question_identity(entry["entryKey"], other["questionKey"]) not in excluded) > 1
            for f in vision["figures"]:
                if f["entryKey"] != entry["entryKey"] or f["questionKey"] != q["questionKey"]:
                    continue
                qr = q["source"].get("questionRect")
                fr = f["source"]["rect"]
                if qr and f["source"]["sourceKey"] == q["source"]["sourceKey"] and f["source"]["page"] == q["source"]["page"] and not (fr["x"] >= qr["x"] and fr["y"] >= qr["y"] and fr["x"] + fr["width"] <= qr["x"] + qr["width"] and fr["y"] + fr["height"] <= qr["y"] + qr["height"]):
                    blocked.append({"question": key, "reason": "Figure extends outside observed question rectangle; review placement"})
                    ambiguous = True
            if ambiguous:
                blocked.append({"question": key, "reason": "Missing/ambiguous printed number; explicit review or exclusion required"})
            if key in excluded:
                continue
            if ambiguous:
                continue
            figures = [f for f in vision["figures"] if f["entryKey"] == entry["entryKey"] and f["questionKey"] == q["questionKey"]]
            reasons = review_reasons(q, figures, audit)
            ids = {f["figureKey"]: identity(entry["entryKey"], q["questionKey"], f["figureKey"]) for f in figures}
            segments = copy.deepcopy(q["contentSegments"])
            for segment in segments:
                if segment["type"] == "figure":
                    segment["figureId"] = ids[segment.pop("figureKey")]
            refs = [reference(q["source"])]
            for ref in q.get("sourceRefs", []):
                converted = reference(ref)
                if converted not in refs:
                    refs.append(converted)
            for f in figures:
                converted = reference(f["source"])
                if not any(r["sourceId"] == converted["sourceId"] and r["page"] == converted["page"] for r in refs):
                    refs.append(converted)
            item = {"key": identity(entry["entryKey"], q["questionKey"]), "number": number, "questionText": q["questionText"], "contentSegments": segments, "choices": [re.sub(r"\[FIGURE:([^\]]+)\]", lambda m: f"[FIGURE:{ids[m[1]]}]", c) for c in q["choices"]], "source": refs[0], "sourceRefs": refs, "needsReview": True}
            if reasons:
                item["warning"] = " · ".join(reasons)
            if vision["schemaVersion"] == "wrong-answer-notebook-vision-v2":
                assessment = copy.deepcopy(q["studyAssessment"])
                source_answer = assessment["sourceAnswer"]
                proposed = assessment["solution"]["proposedAnswer"]
                has_source = source_answer["status"] in ("matched", "conflict", "source_only")
                choice = bool(q["choices"])
                conflict = source_answer["status"] == "conflict" or bool(has_source and proposed and normalize_answer(source_answer["value"], choice) != normalize_answer(proposed, choice))
                if source_answer.get("sourceKey") is not None:
                    item["answerSourceRef"] = {"sourceId": mapping[source_answer["sourceKey"]], "page": source_answer["page"]}
                answer_value = source_answer["value"] or "" if has_source else proposed or ""
                needs_review = conflict or not has_source or assessment["assessmentStatus"] != "solved" or bool(assessment["warnings"] or reasons)
                item["needsReview"] = needs_review
                provenance = {"kind": "conflict" if conflict else "source" if has_source else "gpt_estimate", "proposedAnswer": proposed, "independent": False}
                if answer_value or q.get("explanationDraft") or assessment:
                    source_note = "원문 답안과 AI 예상 답이 다릅니다. 정답을 확인하세요." if conflict else "연결된 원문 답안" if has_source else "AI 예상 답 · 확인 전 자동 채점 제외"
                    if reasons:
                        source_note += " · " + item["warning"]
                    answer_item = {"id": identity(entry["entryKey"], q["questionKey"], "answer"), "questionNumber": number, "answer": answer_value, "explanation": source_answer.get("explanation") or assessment["solution"]["summary"], "strategy": assessment["solution"]["strategy"], "steps": assessment["solution"]["steps"], "importantPoints": assessment["learning"]["importantPoints"], "wrongPoint": "\n".join(assessment["learning"]["commonTraps"]), "reviewPoint": assessment["learning"]["reviewPoint"], "concepts": assessment["classification"]["concepts"], "needsReview": needs_review, "processingStatus": "needs_review" if needs_review else "ready", "sourceNote": source_note, "answerProvenance": provenance}
                    for field in ("intent", "notes", "choiceJudgements"):
                        if field in source_answer and (field == "choiceJudgements" or source_answer[field]):
                            answer_item[field] = copy.deepcopy(source_answer[field])
                    target["template"]["answerKey"].append(answer_item)
                seen_candidates = set()
                for candidate in assessment["learning"].get("candidates", []):
                    title = candidate["title"].strip()
                    content = candidate["content"].strip()
                    normalized_content = " ".join(unicodedata.normalize("NFKC", content).split())
                    if not title or not normalized_content:
                        continue
                    candidate_key = (candidate["type"], normalized_content)
                    if candidate_key in seen_candidates or len(seen_candidates) >= 3:
                        continue
                    seen_candidates.add(candidate_key)
                    learning_block = {
                        "id": learning_candidate_id(entry["entryKey"], q["questionKey"], candidate["type"], candidate["content"]),
                        "type": candidate["type"],
                        "title": title,
                        "content": content,
                        "sourceQuestionNumber": number,
                        "reviewStatus": "draft",
                    }
                    for field in ("keywords", "relatedConcepts"):
                        if field in candidate:
                            learning_block[field] = copy.deepcopy(candidate[field])
                    target["template"]["learningBlocks"].append(learning_block)
                difficulty = assessment["scores"]["difficulty"]["value"]
                importance = assessment["scores"]["importance"]["value"]
                classification = copy.deepcopy(assessment["classification"])
                classification["difficultySource"] = "imported"
                now = datetime.now(timezone.utc).isoformat()
                meta = {"questionNumber": number, "important": (importance or 0) >= 80, "needsReview": needs_review, "updatedAt": now, "studyAssessment": assessment, "classification": classification}
                if difficulty is not None:
                    meta["difficultyScore"] = difficulty
                meta["rating"] = {"importanceScore": importance, "evaluationSource": "imported", "lastEvaluatedAt": now}
                target["template"]["questionMeta"].append(meta)
            target["questions"].append(item)
            if vision["schemaVersion"] == "wrong-answer-notebook-vision-v1" and (q.get("extractedAnswer") or q.get("explanationDraft")):
                target["template"]["answerKey"].append({"id": identity(entry["entryKey"], q["questionKey"], "answer"), "questionNumber": number, "answer": q.get("extractedAnswer", ""), "explanation": q.get("explanationDraft", ""), "importantPoints": [], "needsReview": True, "processingStatus": "needs_review", "answerProvenance": {"kind": "gpt_estimate", "proposedAnswer": q.get("extractedAnswer") or None, "independent": False}})
            for f in figures:
                ref = reference(f["source"])
                method = "auto"
                if f["strategyHint"] == "preserve_original":
                    method = "original"
                candidate = {"id": ids[f["figureKey"]], "entryId": target["id"], "questionKey": item["key"], **ref, "crop": f["source"]["rect"], "method": method, "allowCandidateFallback": True, "analysisState": "uncertain" if f["uncertainties"] else "observed", "mathematicalEquivalence": "not_proven"}
                if q["source"]["sourceKey"] == f["source"]["sourceKey"] and q["source"]["page"] == f["source"]["page"] and q["source"].get("questionRect"):
                    candidate["questionCrop"] = q["source"]["questionRect"]
                if f["strategyHint"] == "propose_computational_redraw" and f["proposedSpec"] and not f["uncertainties"]:
                    candidate.update(method="computational_preview", spec=f["proposedSpec"])
                prepared["figures"].append(candidate)
        if target["questions"]:
            prepared["entries"].append(target)
    report = {"blocked": blocked, "excluded": sorted(excluded), "audit": vision["audit"], "mathematicalEquivalence": "not_proven"}
    write_new(out / "adapter-report.json", json_bytes(report))
    if any(b["question"] not in excluded for b in blocked):
        raise PipelineError("Review blocked questions in adapter-report.json; explicitly exclude them or correct the analysis")
    validate_manifest(prepared)
    for source in prepared["sources"]:
        data = read_bytes(relative_path(inspection.parent, source["path"]))
        if digest(data) != source["sha256"]:
            raise PipelineError("Original source hash mismatch")
        write_new(relative_path(out, source["path"]), data)
    write_new(out / "generated-manifest.json", json_bytes(prepared))
    return {"manifest": str(out / "generated-manifest.json"), **report}


def unpack_job(path, out):
    """Extract only a bounded, exact job archive. Model data never selects paths."""
    if out.exists():
        raise PipelineError("Choose a new job output directory")
    plain_path(out)
    if len(read_bytes(path, MAX_INPUT)) > MAX_INPUT:
        raise PipelineError("Job too large")
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        if len(entries) > 105 or sum(e.file_size for e in entries) > MAX_INPUT:
            raise PipelineError("Job archive exceeds policy")
        names = set()
        for e in entries:
            # Older JSZip jobs add an empty directory marker. Never extract it.
            if e.filename == "sources/" and e.file_size == 0 and not stat.S_ISLNK(e.external_attr >> 16) and "sources/" not in names:
                names.add("sources/")
                continue
            relative_path(out, e.filename)
            if e.is_dir() or e.filename.casefold() in names or stat.S_ISLNK(e.external_attr >> 16) or e.file_size > MAX_INPUT:
                raise PipelineError("Unsafe/duplicate job entry")
            names.add(e.filename.casefold())
            with archive.open(e) as stream:
                data = stream.read(min(e.file_size, MAX_INPUT) + 1)
            if len(data) != e.file_size:
                raise PipelineError("Job size mismatch")
            write_new(relative_path(out, e.filename), data)
    job = load_json(out / "job.json")
    if not isinstance(job, dict) or set(job) != {"schemaVersion", "sources"} or job["schemaVersion"] != "vision-import-job-v1" or not isinstance(job["sources"], list) or not 1 <= len(job["sources"]) <= 100:
        raise PipelineError("Unsupported job descriptor")
    expected = {"job.json", "analysis.json"}
    keys = set()
    for source in job["sources"]:
        if not isinstance(source, dict) or set(source) not in ({"sourceKey", "filename", "sha256"}, {"sourceKey", "filename", "sha256", "originalName"}) or not isinstance(source["sourceKey"], str) or source["sourceKey"] in keys:
            raise PipelineError("Invalid job source identity")
        keys.add(source["sourceKey"])
        file = relative_path(out, source["filename"])
        if source["filename"] in expected or digest(read_bytes(file)) != source["sha256"]:
            raise PipelineError("Job source hash/identity mismatch")
        expected.add(source["filename"])
    if {e.filename for e in entries if not e.is_dir()} != expected:
        raise PipelineError("Unexpected/missing job assets")
    return job


def run_vision(job_path, out, excluded=()):
    from .pipeline import inspect_input, render, verify, package
    if out.exists():
        raise PipelineError("Choose a new run output directory")
    job = unpack_job(job_path, out / "job")
    manifests, mapping = [], {}
    for i, source in enumerate(job["sources"]):
        result = inspect_input(relative_path(out / "job", source["filename"]), out / f"inspect-{i}")
        manifest = load_json(Path(result["manifest"]))
        bound = manifest["sources"][0]
        bound["sourceKey"] = source["sourceKey"]
        original_name = source.get("originalName", Path(source["filename"]).name)
        if not isinstance(original_name, str) or not original_name.strip() or len(original_name) > 255 or any(char in "/\\" or ord(char) < 32 for char in original_name):
            raise PipelineError("Invalid original filename")
        bound["originalName"] = original_name
        if bound["id"] in mapping.values():
            bound["id"] = f"{bound['id']}-{i}"
        mapping[source["sourceKey"]] = bound["id"]
        manifests.append(manifest)
        destination = relative_path(out / "inspection", bound["path"])
        if not destination.exists():
            write_new(destination, read_bytes(relative_path(Path(result["manifest"]).parent, bound["path"])))
    combined = copy.deepcopy(manifests[0])
    combined["sources"] = list({s["id"]: s for m in manifests for s in m["sources"]}.values())
    inspection = out / "inspection/manifest.json"
    write_new(inspection, json_bytes(combined))
    map_path = out / "source-map.json"
    write_new(map_path, json_bytes(mapping))
    result = import_vision(inspection, out / "job/analysis.json", map_path, out / "prepared", excluded)
    # V2 study assessments were schema- and semantics-validated by load_vision
    # before this point; record that boundary before any figure rendering starts.
    rendered = render(Path(result["manifest"]), out / "rendered")
    final = Path(rendered["manifest"])
    return {**package(final, out / "output-import-v2.zip"), "verification": verify(final), "adapterReport": str(out / "prepared/adapter-report.json")}
