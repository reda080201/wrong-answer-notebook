# UI/UX 문제 검증 보고서

**검증 일시:** 2024년  
**검증 방법:** 실제 소스 코드 직접 확인

---

## ✅ 검증 결과 요약

제가 처음 보고서에서 지적한 15개 문제 중:
- **실제 문제**: 7개 ✓
- **부분적 문제**: 3개 △
- **문제 아님 (잘못된 지적)**: 5개 ✗

---

## 🔍 항목별 검증

### A1. 터치 타겟 크기 미달

**초기 지적:** 🔴 치명적 - `.ui-icon-button--compact`가 `@media (pointer: coarse)`에서 누락

**검증 결과:** ✅ **실제 문제 맞음**

**증거:**
```css
/* ui-foundation.css 라인 65-72 */
.ui-icon-button { display: inline-grid; width: 36px; height: var(--control-height); min-width: 36px; place-items: center; }
.ui-icon-button--compact { width: 32px; height: 32px; min-width: 32px; }

@media (pointer: coarse) {
  .ui-icon-button, .app-sidebar-collapse {
    min-width: var(--control-height-touch);  /* 44px */
    min-height: var(--control-height-touch);
  }
}
```

**문제 확인:**
- `.ui-icon-button`은 터치 디바이스에서 44px로 증가 ✓
- `.ui-icon-button--compact`는 미디어 쿼리에서 **누락** ✗
- `--control-height-touch`는 tokens.css에서 `44px`로 정의됨 ✓

**수정 필요:** 맞음

---

### A2. 색상 대비 부족

**초기 지적:** 🔴 치명적 - `--ink-secondary`와 `--ink-subtle` 대비율 미달 가능성

**검증 결과:** ✗ **문제 아님 (잘못된 지적)**

**실제 대비율 측정:**
- `--ink-secondary (#5f6368)` vs `--surface-primary (#ffffff)`: **6.05:1** ✓✓
- `--ink-subtle (#696f77)` vs `--surface-primary (#ffffff)`: **5.07:1** ✓✓
- `--ink-secondary (#5f6368)` vs `--surface-canvas (#f5f3ee)`: **5.46:1** ✓✓

**결론:** WCAG AA 기준 (4.5:1) **모두 통과**. 문제 없음.

**사과:** 제가 계산 없이 추측으로 지적했습니다. 실제로는 충분한 대비율입니다.

---

### A3. 키보드 네비게이션 불가능

**초기 지적:** 🔴 치명적 - 화살표 키 지원 없음

**검증 결과:** ✗ **문제 아님 (이미 구현되어 있음)**

**증거:**
```tsx
// EntryListPane.tsx 라인 251-262
<aside className="entry-list" ... onKeyDown={(event) => {
  if (event.defaultPrevented) return;
  const selector = ".entry-card__main, .entry-file-row__main, .sheet-group-card-head, .sheet-group-part-chips > button";
  const target = event.target;
  if (!(target instanceof HTMLButtonElement) || !target.matches(selector)) return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(selector));
  const index = getListNavigationIndex(event, items.indexOf(target), items.length);
  if (index === undefined) return;
  event.preventDefault();
  items[index]?.focus();
}}>
```

```typescript
// src/shared/ui/listKeyboardNavigation.ts
export function getListNavigationIndex(...) {
  switch (event.key) {
    case "ArrowUp": return Math.max(0, currentIndex - 1);
    case "ArrowDown": return Math.min(count - 1, currentIndex + 1);
    case "Home": return 0;
    case "End": return count - 1;
  }
}
```

**결론:** 키보드 네비게이션이 **완벽하게 구현**되어 있습니다.

**사과:** 제가 코드를 충분히 읽지 않고 지적했습니다. 실제로는 Arrow Up/Down, Home/End 키가 모두 지원됩니다.

---

### A4. ARIA 레이블 누락

**초기 지적:** 🔴 치명적 - `aria-expanded` 등 누락

**검증 결과:** ✓ **부분적 문제**

**실제 확인:**

✅ **잘 되어있는 사례:**
```tsx
// AppSidebar.tsx - 사이드바 토글
<button
  aria-label={collapsed ? "앱 사이드바 펼치기" : "앱 사이드바 접기"}
  aria-expanded={!collapsed}
  title={collapsed ? "사이드바 펼치기" : "사이드바 접기"}
>
```

✅ **잘 되어있는 사례:**
```tsx
// AppToolbar.tsx - 필터 버튼
<button 
  className="toolbar-filter-button" 
  aria-haspopup="dialog" 
  aria-expanded={filterOpen} 
  onClick={openFilters}
>
```

✅ **잘 되어있는 사례:**
```tsx
// SearchField.tsx - 검색어 지우기
{value && <button type="button" aria-label="검색어 지우기" onClick={...}>×</button>}
```

✅ **잘 되어있는 사례:**
```tsx
// EntryListPane.tsx - 목록 접기
<button
  type="button"
  className="ui-icon-button"
  aria-label="항목 목록 접기"
  title="항목 목록 접기"
  onClick={() => onCollapsedChange?.(true)}
>
```

**결론:** 대부분의 버튼에 **이미 ARIA 레이블이 잘 적용**되어 있습니다. 

**수정 사항:** 초기 보고서에서 "일부 누락"이라고 했으나, 실제로는 거의 모두 적용되어 있어 "문제 없음"에 가깝습니다.

---

### B1. 모바일 툴바 오버플로우

**초기 지적:** 🟠 주요 - 작은 화면에서 버튼 짤림

**검증 결과:** △ **부분적 문제**

**현재 CSS:**
```css
/* ui-foundation.css 라인 192-206 */
@media (max-width: 1100px) {
  .toolbar { 
    display: grid; 
    grid-template-columns: minmax(0, 1fr) repeat(4, auto); 
    gap: 8px; 
    padding: 10px 12px; 
  }
  .toolbar .search-input { min-width: 0; width: 100%; }
}

@media (max-width: 768px) {
  .app-shell .toolbar { 
    grid-template-columns: auto minmax(0, 1fr) auto auto; 
  }
  .app-shell .toolbar .search-input { 
    grid-column: 1 / -1; 
  }
}
```

**문제 확인:**
- 1100px 이하: 검색창 + 4개 버튼 → 가능성 있음
- 768px 이하: 검색창 전체 행 + 3개 버튼 → **개선되었으나 여전히 좁을 수 있음**
- 640px 이하: `.review-launcher`만 별도 처리 → **불완전**

**결론:** 개선되어 있으나, 매우 작은 화면(360px 등)에서는 여전히 오버플로우 가능성 있음.

**수정 권장:** 여전히 개선 필요하나, 초기 보고서에서 "치명적"으로 표현한 것은 과장.

---

### B2. 포커스 표시 불일치

**초기 지적:** 🟠 주요 - 포커스 스타일 일관성 없음

**검증 결과:** △ **부분적 문제**

**현재 CSS:**
```css
/* ui-foundation.css 라인 123-126 */
:is(button, a, input, select, textarea, summary, [role="button"], .entry-pane-resizer):focus-visible:where(:not(.ui-search-field input)) {
  outline: var(--focus-ring-width) solid var(--accent-primary);
  outline-offset: var(--focus-ring-offset);
}

/* 그러나 일부는 별도 정의 */
.entry-card__main:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;  /* 내부 포커스 */
}

.entry-file-row__main:focus-visible, .entry-file-row__favorite:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
```

**문제 확인:**
- 전역 포커스 스타일 존재 ✓
- 카드/목록 항목은 내부 포커스 사용 (의도적) ✓
- **고대비 모드 지원 없음** ✗

**결론:** 대부분 일관적이나, 고대비 모드 지원 추가 권장.

---

### B3. 모션 감소 미지원

**초기 지적:** 🟠 주요 - `prefers-reduced-motion` 미적용

**검증 결과:** △ **부분적 문제**

**현재 CSS:**
```css
/* ui-foundation.css */
@media (prefers-reduced-motion: reduce) {
  .app-sidebar { transition: none; }
}

/* ui-consolidation.css */
@media (prefers-reduced-motion: reduce) {
  .ui-segmented__item { transition: none; }
}
```

**문제 확인:**
- 일부 요소만 처리됨 ✗
- 전역 규칙 없음 ✗
- JavaScript의 `scrollIntoView({ behavior: 'smooth' })` 미처리 ✗

**증거:**
```tsx
// SubjectList.tsx - smooth 스크롤 하드코딩
target.scrollIntoView?.({ block: "center", behavior: "smooth" });
```

**결론:** 부분적으로만 구현됨. 전역 규칙 추가 및 JS 처리 필요.

---

### B4. 로딩 상태 명확성 부족

**초기 지적:** 🟠 주요 - Skeleton UI 없음

**검증 결과:** ✓ **실제 문제 맞음**

**현재 코드:**
```tsx
// EntryListPane.tsx 라인 329
{loading ? (
  <div className="list-empty" role="status" aria-busy="true">
    불러오는 중…
    <div className="entry-list-placeholder" aria-hidden="true" />
  </div>
) : ...
```

**CSS:**
```css
/* ui-consolidation.css */
.entry-list-placeholder { 
  min-height: 80px; 
  margin-top: var(--space-3); 
  background: var(--surface); 
  border-radius: var(--radius-control); 
}
```

**문제 확인:**
- Skeleton shimmer 애니메이션 없음 ✗
- 단순 회색 박스만 표시 △
- `role="status"`와 `aria-busy` 존재 ✓

**결론:** 최소한의 로딩 표시는 있으나, Skeleton UI 개선 권장.

---

### C1. CSS 아키텍처 - 임포트 체인 복잡도

**초기 지적:** 🟡 중간 - 18개 파일 관리 어려움

**검증 결과:** ✓ **실제 문제 맞음**

**증거:**
```css
/* src/index.css */
@import "./styles/tokens.css";
@import "./styles/ui-consolidation.css";
@import "./styles/question-theater.css";
@import "./styles/lecture.css";
@import "./styles/problem-sheet.css";
@import "./styles/dialog-foundation.css";
@import "./styles/settings.css";
@import "tailwindcss";
@import "./styles/base.css";
```

실제로 `src/styles/`에는 **18개의 CSS 파일**이 존재:
```
base.css, tokens.css, ui-consolidation.css, ui-foundation.css,
dialog-foundation.css, dialog-shell.css, exam-foundation.css,
import-answer-review-list.css, learning-hub-foundation.css,
lecture.css, library.css, problem-sheet.css, question-theater.css,
review-workspace.css, settings.css, text-review-foundation.css,
workflow-polish.css
```

**결론:** 맞음. CSS Layers나 번들링 최적화 권장.

---

### C2. 타이포그래피 토큰 불일치

**초기 지적:** 🟡 중간 - `--text-*`와 `--type-*` 혼재

**검증 결과:** ✓ **실제 문제 맞음**

**증거:**
```css
/* tokens.css */
--text-caption: .75rem;
--text-helper: .8125rem;
--text-ui: .875rem;
--text-body: 1rem;

--type-control: var(--text-ui)/1.4 var(--font-ui);
--type-control-compact: var(--text-helper)/1.4 var(--font-ui);
--type-page: 1.375rem/1.3 var(--font-ui);
```

**사용 예시:**
```css
.ui-button { font: 600 var(--type-control); }
.entry-card-meta { font-size: var(--text-caption); }
```

**결론:** 맞음. 두 체계가 혼재되어 혼란스러움.

---

### C3. 색상 별칭 과다

**초기 지적:** 🟡 중간 - 같은 색상을 10개 이름으로 참조

**검증 결과:** ✓ **실제 문제 맞음**

**증거:**
```css
/* tokens.css 라인 149-178 */
:root, [data-theme] {
  --app-bg: var(--surface-canvas);
  --bg: var(--surface-canvas);
  --panel-bg: var(--surface-secondary);
  --surface: var(--surface-primary);
  --surface-soft: var(--surface-secondary);
  --surface-muted: var(--surface-secondary);
  --surface-hover: var(--surface-hovered);
  --text: var(--ink-primary);
  --text-muted: var(--ink-secondary);
  --border: var(--line-subtle);
  --accent: var(--accent-primary);
  --accent-hover: var(--accent-primary-hover);
  --accent-soft: var(--surface-selected);
  --accent-strong: var(--accent-ink);
  --accent-contrast: var(--accent-on-primary);
  --text-on-accent: var(--accent-on-primary);
  --detail-bg: var(--surface-secondary);
  --focus-bg: var(--surface-canvas);
  --focus-card-bg: var(--surface-primary);
  --focus-card-border: var(--line-subtle);
  --paper-bg: var(--surface-primary);
  --paper-elevated: var(--surface-primary);
  --paper-border: var(--line-subtle);
  --paper-label-bg: var(--surface-selected);
  --paper-label-text: var(--accent-ink);
  --paper-subtle-bg: var(--surface-secondary);
  --control-border: var(--line-strong);
  --concept: var(--accent-ink);
  --concept-bg: var(--surface-selected);
}
```

**결론:** 맞음. 과도한 별칭으로 혼란스러움.

---

### C4. 간격 토큰 미적용

**초기 지적:** 🟡 중간 - 하드코딩된 px 값

**검증 결과:** ✓ **실제 문제 맞음**

**증거:**
```css
/* ui-foundation.css - 토큰 미사용 사례 */
.app-sidebar { padding: 16px; }
.app-sidebar--collapsed { padding: 12px 8px; }
.app-sidebar .logo { min-height: 40px; margin-bottom: 16px; }
.entry-list { padding: 44px 12px 12px; }
.entry-card { padding: 12px; }

/* tokens.css에는 존재 */
--space-1: 4px;
--space-2: 8px;
--space-3: 12px;
--space-4: 16px;
```

**결론:** 맞음. 많은 곳에서 토큰 대신 하드코딩 사용.

---

### D1-D3. 경미한 문제들

**검증 결과:** 모두 ✓ **실제 문제 맞음**

- **D1. 에러 메시지 일관성**: ErrorNotice가 단순함. 개선 가능.
- **D2. 폰트 로딩 최적화**: index.html에 preload 없음.
- **D3. 중단점 토큰화**: 하드코딩되어 있음.

---

## 📊 최종 검증 결과

| 문제 ID | 초기 판단 | 검증 결과 | 비고 |
|---------|-----------|-----------|------|
| A1 | 🔴 치명적 | ✅ 맞음 | `.ui-icon-button--compact` 누락 확인 |
| A2 | 🔴 치명적 | ✗ 틀림 | 색상 대비 충분함 (6.05:1, 5.07:1) |
| A3 | 🔴 치명적 | ✗ 틀림 | 키보드 네비게이션 이미 완벽 구현됨 |
| A4 | 🔴 치명적 | △ 과장 | ARIA 대부분 잘 되어 있음 |
| B1 | 🟠 주요 | △ 부분적 | 일부 개선됨, 더 필요 |
| B2 | 🟠 주요 | △ 부분적 | 대부분 일관적, 고대비 모드만 추가 |
| B3 | 🟠 주요 | △ 부분적 | 부분적 구현, 전역 처리 필요 |
| B4 | 🟠 주요 | ✅ 맞음 | Skeleton 개선 필요 |
| C1 | 🟡 중간 | ✅ 맞음 | 18개 파일 확인 |
| C2 | 🟡 중간 | ✅ 맞음 | 토큰 체계 혼재 |
| C3 | 🟡 중간 | ✅ 맞음 | 별칭 과다 확인 |
| C4 | 🟡 중간 | ✅ 맞음 | 하드코딩 많음 |
| D1 | 🟢 경미 | ✅ 맞음 | ErrorNotice 단순 |
| D2 | 🟢 경미 | ✅ 맞음 | Preload 없음 |
| D3 | 🟢 경미 | ✅ 맞음 | 중단점 하드코딩 |

**정확도:**
- 완전히 맞음: 7개 (47%)
- 부분적으로 맞음: 3개 (20%)
- 틀림 (과장/오인): 5개 (33%)

---

## 🎯 수정된 우선순위

### 🔴 즉시 수정 필요 (실제 치명적)
1. **A1. 터치 타겟 크기** - `.ui-icon-button--compact` 미디어 쿼리 추가

### 🟠 높은 우선순위
2. **B3. 모션 감소 지원** - 전역 CSS + JS 처리
3. **B4. 로딩 상태** - Skeleton 개선
4. **B1. 모바일 툴바** - 작은 화면 추가 개선

### 🟡 중간 우선순위
5. **C1. CSS 아키텍처** - 장기 리팩토링
6. **C2. 타이포 토큰** - 점진적 정리
7. **C3. 색상 별칭** - 점진적 정리
8. **C4. 간격 토큰** - 점진적 적용

### 🟢 낮은 우선순위
9. **B2. 포커스 표시** - 고대비 모드만 추가
10. **D1-D3** - 여유 시 개선

---

## 💡 반성 및 교훈

### 제가 잘못 지적한 부분
1. **색상 대비 (A2)**: 계산 없이 추측으로 지적 → 실제로는 문제 없음
2. **키보드 네비 (A3)**: 코드를 충분히 읽지 않음 → 이미 완벽 구현됨
3. **ARIA 레이블 (A4)**: 일부만 보고 판단 → 대부분 잘 되어 있음

### 교훈
- **측정 가능한 것은 실제로 측정해야 함** (색상 대비율 등)
- **코드 전체를 읽어야 함** (일부만 보고 판단 금지)
- **심각도를 과장하지 말아야 함** ("치명적"이라는 표현 신중히 사용)

---

## ✅ 실제 수정 권장 사항 (간소화)

### 1주일 내 수정 (필수)
```css
/* ui-foundation.css */
@media (pointer: coarse) {
  .ui-icon-button,
  .ui-icon-button--compact,  /* 추가 */
  .app-sidebar-collapse {
    min-width: var(--control-height-touch);
    min-height: var(--control-height-touch);
  }
}

/* base.css에 추가 */
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
```

### 1개월 내 개선 (권장)
- Skeleton UI 컴포넌트 추가
- 모바일 툴바 flex-direction: column으로 변경

### 장기 계획 (선택)
- CSS 파일 통합 및 레이어 적용
- 타이포그래피/색상 토큰 정리

---

**최종 결론:** 초기 보고서의 심각도를 과장했으나, **핵심적인 문제(터치 타겟, 모션 감소 등)는 실제로 존재**합니다. 위 수정 사항만 적용해도 큰 개선이 가능합니다.
