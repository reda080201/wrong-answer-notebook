"""Model-free regression tests for the offline review pass."""
import unittest
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image

from .check import _ocr_records, compare, reading_order


def question(number="1", text="x−3=5인 조건을 만족하지 않는 것은?"):
    return {
        "questionNumber": number, "questionKey": "q" + number, "questionText": text,
        "source": {"sourceKey": "sheet", "page": 1}, "uncertainties": [],
        "contentSegments": [], "choices": [],
    }


def line(text, score=0.99):
    return {"text": text, "score": score}


class ReviewTests(unittest.TestCase):
    def test_matching_and_signs(self):
        q = question()
        self.assertEqual(compare(q, [line("1. x-3=5인 조건을 만족하지 않는 것은?")]), [])
        self.assertIn("부호", " ".join(compare(q, [line(q["questionText"].replace("−", "+"))])))
        self.assertIn("숫자", " ".join(compare(q, [line(q["questionText"].replace("5", "6"))])))
        self.assertIn("부정", " ".join(compare(q, [line(q["questionText"].replace("않는", "는"))])))
        self.assertIn("번호", " ".join(compare(q, [line("2. " + q["questionText"])])))

    def test_empty_uncertain_and_latex(self):
        q = question(text=r"$x \leq 3$")
        self.assertTrue(compare(q, []))
        self.assertEqual(compare(q, [line("x≤3")]), [])
        self.assertIn("신뢰도", " ".join(compare(q, [line("x≤3", 0.3)])))

    def test_detached_number_stays_on_its_line(self):
        lines = [line("본문"), line("다음 줄"), line("1.")]
        boxes = [[(40, 0), (90, 26)], [(0, 31), (90, 58)], [(5, 3), (20, 25)]]
        self.assertEqual(reading_order(lines, boxes), [lines[2], lines[0], lines[1]])

    def test_multiple_questions_without_rect_dont_share_text(self):
        qs = [question(), question("2")]
        data = {"entries": [{"entryKey": "exam", "questions": qs}]}
        records = _ocr_records(data, {"sheet": Path("unused.png")}, self.fail)
        self.assertTrue(all("건너" in row["warnings"][0] for row in records))
        self.assertTrue(all(q["uncertainties"][0]["field"] == "localOcr" for q in qs))

    def test_crop_adds_only_warning_and_deduplicates(self):
        q = question()
        q["source"]["questionRect"] = {"x": 0, "y": 0, "width": 0.5, "height": 1}
        q["sourceRefs"] = [deepcopy(q["source"])]
        before = deepcopy(q)
        data = {"entries": [{"entryKey": "exam", "questions": [q]}]}
        sizes = []

        def read(image):
            sizes.append(image.size)
            return [line("오인식")]

        with TemporaryDirectory() as tmp:
            file = Path(tmp) / "sheet.png"
            with Image.new("RGB", (200, 100), "white") as image:
                image.save(file)
            for _ in range(2):
                _ocr_records(data, {"sheet": file}, read)
        self.assertEqual(sizes, [(100, 100), (100, 100)])
        self.assertEqual(len(q["uncertainties"]), 1)
        self.assertEqual({**q, "uncertainties": []}, before)


if __name__ == "__main__":
    unittest.main()
