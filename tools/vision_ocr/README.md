# 사진과 PDF 문제를 가져오고 원본과 대조하기

## 가져오기 방법

| 상황 | 순서 |
| --- | --- |
| 앱에서 바로 분석 | 문제지 사진 또는 PDF를 선택합니다. 답지는 자료 역할을 구분합니다. 전사만 필요하면 사전 풀이·평가를 끕니다. 분석 후 원본과 문항을 나란히 확인하고 저장합니다. |
| ChatGPT로 사진과 글자만 연결 | [사진용 v10](../../docs/prompts/v10-photos-import.txt)과 사진, 실제 파일명 목록을 함께 보냅니다. 받은 `import.json`과 같은 이름의 원본 사진을 파일 가져오기에서 함께 선택합니다. 이 방법으로는 문항 영역이 잘리지 않습니다. |
| ChatGPT로 영역까지 인식 | [사진·PDF용 v10](../../docs/prompts/v10-vision.txt)과 원본을 보냅니다. 받은 관측 JSON을 앱의 **PDF / 이미지 시험지 가져오기 → 외부 GPT 결과 연결**에 붙이고 같은 순서로 원본을 지정합니다. **원본과 연결해 미리보기**를 누르거나 아래 방법으로 한 번 더 확인합니다. |

풀이와 학습 카드가 필요하면 원본과 대조한 vision-v1 JSON과 문제지만 [선택형 2차 풀이·평가 지시문](../../docs/prompts/v10-assessment.txt)과 함께 새 대화에 보냅니다. 받은 vision-v2 JSON을 같은 원본과 연결합니다. 본문, 문항 수, 그림 위치가 바뀌지 않았는지 다시 확인합니다. 공식 답안과의 대조는 앱의 사전 풀이·평가에서 별도 답지를 지정해 사용할 수 있습니다.

비어 있거나 중복된 번호는 **미확인·중복 번호 수정**에서 원본과 문항 첫 부분을 보고 입력한 뒤 **번호 반영**을 누릅니다. 번호를 고쳐도 기존 경고는 남습니다.

외부 ChatGPT에서 만든 관측 JSON은 원본을 다시 연결해야 합니다. 일반 가져오기용 `import.json`과 형식이 다릅니다. 답이나 해설이 섞인 자료는 풀이가 독립적이지 않을 수 있습니다. API 분석은 선택한 제공자에게 분석용 자료를 전송합니다. 아래 OCR은 네트워크를 통한 문제 전송 없이 로컬 CPU에서 따로 실행합니다.

## 한국어 OCR로 교차 확인하기

1. 원본 연결 화면에서 관측 JSON과 원본으로 `vision-job.zip`을 저장합니다. 같은 회차의 페이지 순서와 파일 연결이 맞는지 확인합니다.
2. 프로젝트 폴더의 PowerShell에서 실행합니다. 다른 위치에 저장했다면 인수 경로를 바꿉니다. 두 환경이 없는 새 컴퓨터라면 아래 준비 과정을 먼저 실행합니다.

```powershell
py scripts/review-vision.py "$HOME/Downloads/vision-job.zip"
```

3. 실행마다 새로 생기는 `build/vision-checks/review-*/ocr/ocr-report.json`에서 문항별 전사, OCR 결과, 경고를 확인합니다. `package/output-import-v2.zip`을 앱의 파일 / ZIP / JSON 탭에서 가져옵니다. 같은 작업의 초안과 결과 ZIP을 모두 저장하면 중복될 수 있습니다.
4. 누락 번호, 부호, 부정 표현, 보기 순서, 잘린 그림과 공통 지문을 인쇄 원본에서 확인합니다. 경고는 자동 수정되지 않습니다. 답이 맞는지 확인한 경우에만 정답을 확정합니다. 잘못 읽은 경우 관측 JSON을 수정하고 원본에서 다시 실행할 수 있습니다.

문항 영역이 없고 한 페이지에 여러 문항이 있으면 해당 페이지의 OCR 대조를 건너뛰고 경고합니다. 원본에 손글씨가 남아 있거나 복잡한 수식, 도형, 이단 편집이 있으면 오경고와 미검출이 가능합니다. PDF 문자층과의 대조는 앱 내부의 PDF 분석에서 사용하며 스캔본에는 문자층이 없을 수 있습니다. 경고가 없어도 정확도를 보증하지 않습니다.

작업 ZIP과 보고서에는 원문과 사진, 필기 등 민감한 정보가 포함될 수 있습니다. 결과 파일은 공유하기 전에 확인하고 원본 백업과 구분해 보관합니다. 설치 파일에 Python이나 모델을 포함하지 않습니다.

## Windows에서 처음 준비할 때

프로젝트 루트에서 64비트 Python 3.12로 두 환경을 **따로** 준비합니다. 의존성과 모델을 내려받을 때만 네트워크가 필요합니다. 모델은 RapidOCR의 PP-OCRv5 mobile 검출기와 한국어 인식기입니다. 모델 파일의 SHA-256이 등록값과 다르면 실행을 중단합니다.

```powershell
py -3.12 -m venv build/vision-checks/venv
.\build\vision-checks\venv\Scripts\python.exe -m pip install --require-hashes --only-binary=:all: -r tools/diagram_pipeline/requirements.lock
py -3.12 -m venv build/vision-checks/ocr/venv
.\build\vision-checks\ocr\venv\Scripts\python.exe -m pip install -r tools/vision_ocr/requirements.txt
.\build\vision-checks\ocr\venv\Scripts\python.exe -m tools.vision_ocr.models
.\build\vision-checks\ocr\venv\Scripts\python.exe -m unittest tools.vision_ocr.test_check
```

OCR 결과만 확인하려면 아래에서 새 출력 폴더를 지정합니다. `reviewed-vision-job.zip`은 [그림 처리 도구](../diagram_pipeline/README.md)의 `run-vision` 입력으로 쓸 수 있습니다.

```powershell
.\build\vision-checks\ocr\venv\Scripts\python.exe -m tools.vision_ocr --job "$HOME/Downloads/vision-job.zip" --out-dir build/vision-checks/review-only-001
```
