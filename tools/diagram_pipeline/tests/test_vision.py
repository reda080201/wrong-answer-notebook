import json
import zipfile
from pathlib import Path
import pytest
from PIL import Image
from tools.diagram_pipeline.security import PipelineError
from tools.diagram_pipeline.vision_schema import parse_vision
from tools.diagram_pipeline.vision_adapter import learning_candidate_id, run_vision, unpack_job
from tools.diagram_pipeline.drawing import redraw, preview_redraw
from tools.diagram_pipeline.examples.create_vision_demo import job

EXAMPLES = Path(__file__).parents[1] / "examples"
CASES = json.loads((EXAMPLES / "vision-parity.json").read_text("utf-8"))
V2_CASES = json.loads((Path(__file__).parent / "fixtures" / "vision-v2-cases.json").read_text("utf-8"))

@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_shared_contract(case):
    if case["valid"]:
        assert parse_vision(case["text"])["schemaVersion"] == "wrong-answer-notebook-vision-v1"
    else:
        with pytest.raises(PipelineError):
            parse_vision(case["text"])


@pytest.mark.parametrize("folder,content", [("sources/", b""), ("sources/", b"not empty"), ("other/", b"")])
def test_old_jszip_source_folder_marker(tmp_path, folder, content):
    path = job(tmp_path)
    with zipfile.ZipFile(path, "a") as archive:
        archive.writestr(folder, content)
    if folder == "sources/" and not content:
        assert unpack_job(path, tmp_path / "out")["sources"][0]["sourceKey"] == "upload-1"
    else:
        with pytest.raises(PipelineError):
            unpack_job(path, tmp_path / "out")


@pytest.mark.parametrize("case", V2_CASES, ids=lambda c: c["name"])
def test_shared_v2_contract(case):
    if case["valid"]:
        assert parse_vision(case["text"])["schemaVersion"] == "wrong-answer-notebook-vision-v2"
    else:
        with pytest.raises(PipelineError):
            parse_vision(case["text"])


def synthetic_v2():
    value = json.loads((EXAMPLES / "vision-v1.json").read_text("utf-8"))
    value["schemaVersion"] = "wrong-answer-notebook-vision-v2"
    value["entries"][0]["questions"][0]["studyAssessment"] = {
        "stage": "pre_package", "evaluator": "gpt", "assessmentStatus": "solved",
        "solution": {"proposedAnswer": "②", "summary": "합성 풀이", "steps": ["합성 단계"], "strategy": "대입", "selfCheck": "확인", "confidence": 88},
        "scores": {"difficulty": {"value": 72, "confidence": 80, "reasons": ["개념 적용"]}, "importance": {"value": 85, "confidence": 90, "reasons": ["핵심 개념"]}},
        "classification": {"subject": "수학", "curriculum": "공통", "unit": "함수", "subunit": "부등식", "concepts": ["범위"], "answerType": "multiple_choice"},
        "learning": {"importantPoints": ["끝점 확인"], "commonTraps": ["부등호 방향"], "reviewPoint": "끝점 재검토"},
        "sourceAnswer": {"status": "conflict", "value": "①", "explanation": "합성 답지 설명", "sourceKey": "upload-1", "page": 1}, "warnings": []
    }
    return value


def test_v2_review_survives_package_even_with_matching_answer(tmp_path):
    value = synthetic_v2()
    value["audit"].update(expectedQuestionNumbers=["1", "2"], missingQuestionNumbers=["2"], warnings=["2번 누락"])
    question = value["entries"][0]["questions"][0]
    question["studyAssessment"]["sourceAnswer"].update(status="matched", value="②")
    question["uncertainties"] = [{"severity": "error", "reason": "부등호 확인", "field": "choices"}]
    question["questionText"] = "$x+3=7$"
    question["contentSegments"][0]["text"] = "$x-3=7$"
    run_vision(job(tmp_path, value), tmp_path / "run")
    with zipfile.ZipFile(tmp_path / "run/output-import-v2.zip") as archive:
        entry = json.loads(archive.read("import.json"))["entries"][0]
    assert entry["audit"]["missingQuestionNumbers"] == ["2"]
    assert {"text": "2번 누락"} in entry["importantNotes"]
    assert "부등호 확인" in entry["questions"][0]["warning"]
    assert "수식" in entry["questions"][0]["warning"]
    assert entry["questionMeta"][0]["needsReview"]
    assert entry["answerKey"][0]["processingStatus"] == "needs_review"


def test_coordinate_order_is_not_a_multiple_choice_set():
    from tools.diagram_pipeline.vision_adapter import normalize_answer
    assert normalize_answer("(1,2)", False) != normalize_answer("(2,1)", False)
    assert normalize_answer("②,①", True) == normalize_answer("1,2", True)


def test_v2_semantics_reject_unreadable_answer_and_invalid_source_answer():
    value = synthetic_v2()
    q = value["entries"][0]["questions"][0]
    q["studyAssessment"]["assessmentStatus"] = "unreadable"
    q["studyAssessment"]["warnings"] = ["문항 판독 불가"]
    with pytest.raises(PipelineError, match="unreadable"):
        parse_vision(json.dumps(value))
    value = synthetic_v2()
    q = value["entries"][0]["questions"][0]
    q["studyAssessment"]["sourceAnswer"].update(status="source_only", sourceKey="missing")
    with pytest.raises(PipelineError, match="unknown source"):
        parse_vision(json.dumps(value))
    value = synthetic_v2()
    value["entries"][0]["questions"][0]["studyAssessment"]["scores"]["difficulty"].update(value=None, reasons=[""])
    with pytest.raises(PipelineError, match="assessment reason required"):
        parse_vision(json.dumps(value))


@pytest.mark.parametrize("status", ["unreadable", "not_provided"])
def test_source_answer_requires_null_value_without_readable_evidence(status):
    value = synthetic_v2()
    answer = value["entries"][0]["questions"][0]["studyAssessment"]["sourceAnswer"]
    answer.update(status=status, value="A")
    with pytest.raises(PipelineError, match="cannot have a value"):
        parse_vision(json.dumps(value))


def test_v2_mapping_preserves_assessment_and_prefers_source_answer(tmp_path):
    value = synthetic_v2()
    observed_entry = value["entries"][0]
    observed_entry["rejectedNotes"] = ["entry 학생 필기"]
    observed_entry["importantNotes"] = ["중요 참고"]
    question = observed_entry["questions"][0]
    question["rejectedNotes"] = ["question 학생 필기"]
    assessment = question["studyAssessment"]
    assessment["sourceAnswer"].update(sourceKey="upload-2", page=2, intent="정답이 원문과 다른지 확인", notes="인쇄된 문항 메모", choiceJudgements=[{"marker": "①", "text": "끝점 포함 오류"}])
    assessment["learning"]["candidates"] = [
        {"type": "concept", "title": "끝점 확인", "content": "  끝점   포함 여부를 확인한다. ", "keywords": ["끝점"], "relatedConcepts": ["부등식"]},
        {"type": "concept", "title": "끝점 확인 중복", "content": "끝점 포함 여부를 확인한다."},
        {"type": "routine", "title": "대입", "content": "후보 값을 대입해 확인한다."},
    ]
    result = run_vision(job(tmp_path, value, multi=True), tmp_path / "run")
    with zipfile.ZipFile(tmp_path / "run/output-import-v2.zip") as archive:
        entry = json.loads(archive.read("import.json"))["entries"][0]
    q = entry["questions"][0]
    answer = entry["answerKey"][0]
    meta = entry["questionMeta"][0]
    assert answer["answerProvenance"] == {"kind": "conflict", "proposedAnswer": "②", "independent": False}
    assert answer["answer"] == "①"
    assert answer["needsReview"] is True
    assert "studyAssessment" not in answer
    assert meta["studyAssessment"]["solution"]["proposedAnswer"] == "②"
    assert q.get("studyAssessment") is None
    assert answer["sourceNote"] == "원문 답안과 AI 예상 답이 다릅니다. 정답을 확인하세요. · 원본 자료 2페이지"
    assert answer["intent"] == "정답이 원문과 다른지 확인"
    assert answer["notes"] == "인쇄된 문항 메모"
    assert answer["choiceJudgements"] == [{"marker": "①", "text": "끝점 포함 오류"}]
    assert entry["rejectedNotes"] == ["entry 학생 필기", "question 학생 필기"]
    assert entry["importantNotes"][0] == "중요 참고"
    assert {"text": value["audit"]["warnings"][0]} in entry["importantNotes"]
    assert len(entry["learningBlocks"]) == 2
    candidate = entry["learningBlocks"][0]
    assert candidate == {
        "id": learning_candidate_id("synthetic-exam", "q-page1-ordinal1", "concept", "  끝점   포함 여부를 확인한다. "),
        "type": "concept", "title": "끝점 확인", "content": "끝점   포함 여부를 확인한다.",
        "sourceQuestionNumber": "1", "reviewStatus": "draft", "keywords": ["끝점"], "relatedConcepts": ["부등식"],
    }
    assert not any("entryId" in block or "sourceReferences" in block for block in entry["learningBlocks"])
    assert meta["difficultyScore"] == 72
    assert meta["rating"]["importanceScore"] == 85
    assert meta["rating"]["evaluationSource"] == "imported"
    assert meta["rating"]["lastEvaluatedAt"] == meta["updatedAt"]
    assert meta["important"] is True
    assert len(entry["sourcePageImages"]) == 2
    assert q["source"]["page"] == 1
    assert "answerSourceRef" not in q
    assert result["verification"]["mathematicalEquivalence"] == "not_proven"


def test_source_answer_metadata_requires_a_referenced_answer():
    value = synthetic_v2()
    value["entries"][0]["questions"][0]["studyAssessment"]["sourceAnswer"].update(status="not_provided", value=None, intent="추측 금지")
    with pytest.raises(PipelineError, match="metadata requires a referenced source answer"):
        parse_vision(json.dumps(value))


@pytest.mark.parametrize("version", ["v1", "v2"])
def test_handwriting_observations_do_not_erase_print_or_answers(tmp_path, version):
    value = synthetic_v2()
    entry = value["entries"][0]
    question = entry["questions"][0]
    entry["rejectedNotes"] = ["공통 인쇄 조건"]
    question["rejectedNotes"] = ["x=123"]
    question["questionText"] = "공통 인쇄 조건 x=123"
    question["contentSegments"][0]["text"] = question["questionText"]
    if version == "v1":
        value["schemaVersion"] = "wrong-answer-notebook-vision-v1"
        del question["studyAssessment"]
        question["extractedAnswer"] = "x=123"
    else:
        question["studyAssessment"]["sourceAnswer"]["value"] = "x=123"
    run_vision(job(tmp_path, value), tmp_path / "run")
    with zipfile.ZipFile(tmp_path / "run/output-import-v2.zip") as archive:
        imported = json.loads(archive.read("import.json"))["entries"][0]
    assert imported["rejectedNotesMode"] == "observation"
    assert imported["rejectedNotes"] == ["공통 인쇄 조건", "x=123"]
    assert imported["questions"][0]["questionText"] == "공통 인쇄 조건 x=123"
    assert imported["answerKey"][0]["answer"] == "x=123"


def test_learning_candidate_identity_normalizes_nfkc_and_whitespace():
    a = learning_candidate_id("entry", "question", "concept", "  ㍿   함수  ")
    b = learning_candidate_id("entry", "question", "concept", "株式会社 함수")
    assert a == b



@pytest.mark.parametrize("multi", [False, True])
def test_automatic_real_png_zip(tmp_path, multi):
    result = run_vision(job(tmp_path, multi=multi), tmp_path / "run")
    assert result["verification"]["mathematicalEquivalence"] == "not_proven"
    with zipfile.ZipFile(tmp_path / "run/output-import-v2.zip") as archive:
        data = json.loads(archive.read("import.json"))
        assert len(data["entries"]) == (2 if multi else 1)
        for entry in data["entries"]:
            figure = entry["figures"][0]
            assert figure["preferredRepresentation"] == "original"
            assert figure["needsReview"] is True
            assert entry["questions"][0]["contentSegments"][1]["figureId"] == figure["id"]
            for representation in ("original", "cleaned"):
                with Image.open(__import__("io").BytesIO(archive.read(figure[representation]["image"]))) as image:
                    image.load()
                    assert image.width > 0
        if multi:
            assert len(data["entries"][1]["sourcePageImages"]) == 2
            assert data["entries"][0]["figures"][0]["id"] != data["entries"][1]["figures"][0]["id"]


def test_no_figure_question(tmp_path):
    value = json.loads((EXAMPLES / "vision-v1.json").read_text("utf-8"))
    value["figures"] = []
    q = value["entries"][0]["questions"][0]
    q["contentSegments"] = q["contentSegments"][:1]
    q["figureKeys"] = []
    run_vision(job(tmp_path, value), tmp_path / "run")
    assert (tmp_path / "run/output-import-v2.zip").exists()


def test_null_number_requires_explicit_review(tmp_path):
    value = json.loads((EXAMPLES / "vision-v1.json").read_text("utf-8"))
    value["entries"][0]["questions"][0]["questionNumber"] = None
    with pytest.raises(PipelineError, match="blocked questions"):
        run_vision(job(tmp_path, value), tmp_path / "run")
    assert (tmp_path / "run/prepared/adapter-report.json").exists()
    assert not (tmp_path / "run/output-import-v2.zip").exists()


def test_unconfirmed_preview_is_not_human_confirmation():
    spec = {"type": "number_line", "points": [{"id": "a", "x": -2, "y": 0, "open": True}, {"id": "b", "x": 2, "y": 0, "open": False}]}
    with pytest.raises(PipelineError):
        redraw(spec)
    content, messages = preview_redraw(spec)
    assert content.startswith(b"\x89PNG")
    assert any("not proven" in message for message in messages)
    assert "confirmed" not in spec


def test_job_rejects_traversal(tmp_path):
    path = tmp_path / "bad.zip"
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("../outside", "bad")
    with pytest.raises(PipelineError):
        unpack_job(path, tmp_path / "out")
    assert not (tmp_path / "outside").exists()


def test_preview_failure_keeps_original_and_packages(tmp_path):
    value = json.loads((EXAMPLES / "vision-v1.json").read_text("utf-8"))
    value["figures"][0].update(strategyHint="propose_computational_redraw", proposedSpec={"type": "function_graph", "curves": [{"expression": "__import__('os')", "intervals": [[-1, 1]]}]})
    run_vision(job(tmp_path, value), tmp_path / "run")
    manifest = json.loads((tmp_path / "run/rendered/manifest.json").read_text("utf-8"))
    result = manifest["figures"][0]["result"]
    assert result["status"] == "original_fallback"
    assert result["generationState"] == "failed"
    assert "cleaned" not in result["artifacts"]
    assert "original" in result["artifacts"]
    assert (tmp_path / "run/output-import-v2.zip").exists()


def test_explicit_exclusion_resolves_a_duplicate_without_dropping_the_other_question(tmp_path):
    import copy
    value = json.loads((EXAMPLES / "vision-v1.json").read_text("utf-8"))
    other = copy.deepcopy(value["entries"][0]["questions"][0])
    other.update(questionKey="other", figureKeys=[], contentSegments=[{"id": "text", "type": "text", "text": "Other printed number one"}])
    value["entries"][0]["questions"].append(other)
    run_vision(job(tmp_path, value), tmp_path / "run", ["synthetic-exam/other"])
    with zipfile.ZipFile(tmp_path / "run/output-import-v2.zip") as archive:
        data = json.loads(archive.read("import.json"))
        assert len(data["entries"][0]["questions"]) == 1
        assert data["entries"][0]["questions"][0]["questionNumber"] == "1"


def test_preview_does_not_silently_ignore_closed_endpoint_or_unknown_style():
    with pytest.raises(PipelineError, match="Unsupported preview points"):
        preview_redraw({"type": "number_line", "points": [{"id": "p", "x": 2, "closed": False}]})
    with pytest.raises(PipelineError, match="line style"):
        preview_redraw({"type": "function_graph", "curves": [{"expression": "x", "intervals": [[-1, 1]], "style": "invisible"}]})
