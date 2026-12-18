# UI/UX 종합 감사 보고서

## 개요
이 보고서는 오답노트 애플리케이션의 UI/UX 문제를 종합적으로 점검한 결과입니다.

---

## 1. CSS 아키텍처 및 유지보수성 문제

### 1.1 과도한 CSS 임포트 체인
**문제점:**
- `App.css`에서 24개의 개별 CSS 파일을 임포트
- `index.css`에서 추가로 9개의 CSS 파일 임포트
- CSS 파일 간 의존성과 오버라이드 순서가 불명확

**영향:**
- CSS 로딩 성능 저하
- 스타일 우선순위 디버깅 어려움
- 중복 규칙 가능성

**권장 사항:**
```css
/* 개선안: 명확한 레이어 구조 */
@layer reset, tokens, base, components, surfaces, utilities;

@import "./styles/tokens.css" layer(tokens);
@import "./styles/base.css" layer(base);
/* ... */
```

### 1.2 CSS 변수 중복 및 불일치
**문제점:**
```css
/* tokens.css */
--text-caption: .75rem;
--text-helper: .8125rem;
--text-ui: .875rem;
--text-body: 1rem;

/* 그러나 실제 사용 시 font 단축 속성과 혼재 */
font: 600 var(--type-control);
font-size: var(--text-ui);
```

**권장 사항:**
- 타이포그래피 토큰을 일관되게 사용
- `--type-*` 변수와 `--text-*` 변수 중 하나로 통일

### 1.3 색상 시맨틱 혼란
**문제점:**
```css
:root {
  --text: var(--ink-primary);
  --text-muted: var(--ink-secondary);
  --border: var(--line-subtle);
  /* 별칭이 과도하게 많음 */
}
```

**영향:**
- 같은 색상을 여러 이름으로 참조
- 테마 커스터마이징 시 혼란

---

## 2. 접근성 (a11y) 문제

### 2.1 포커스 관리 미흡
**문제점:**
```tsx
// Dialog.tsx - 포커스 트랩 구현되어 있으나
// 일부 컴포넌트에서 포커스 복원 누락
```

**발견된 사례:**
- 모달 닫을 때 포커스 복원이 일부 경로에서 누락
- 사이드바 토글 시 포커스 위치 불명확

### 2.2 키보드 네비게이션 불완전
**문제점:**
```tsx
// EntryListPane - 목록 아이템 키보드 네비게이션 미구현
// 화살표 키로 항목 간 이동 불가
```

**권장 사항:**
- `role="listbox"` 또는 적절한 ARIA 패턴 적용
- 화살표 키 네비게이션 구현

### 2.3 ARIA 레이블 불완전
**문제점:**
```tsx
// AppSidebar.tsx
<button className="app-sidebar-collapse" aria-label={collapsed ? "앱 사이드바 펼치기" : "앱 사이드바 접기"}>
  {/* 좋은 예 */}
</button>

// 그러나 일부 버튼에서 레이블 누락
<button type="button" className="ui-icon-button">
  <ChevronRight size={17} />
  {/* aria-label 없음 */}
</button>
```

### 2.4 색상 대비 문제
**잠재적 문제:**
```css
--ink-secondary: #5f6368;  /* 밝은 배경에서 대비율 체크 필요 */
--ink-subtle: #7a7f87;     /* WCAG AA 기준 미달 가능성 */
```

**권장 사항:**
- 모든 텍스트 색상의 대비율 검증 (WCAG AA: 4.5:1 이상)
- 중요한 정보는 색상만으로 구분하지 않기

---

## 3. 반응형 디자인 문제

### 3.1 중단점 불일치
**문제점:**
```css
/* ui-foundation.css */
@media (max-width: 1100px) { /* ... */ }
@media (max-width: 768px) { /* ... */ }
@media (max-width: 640px) { /* ... */ }

/* ui-consolidation.css */
@media (max-width: 1100px) { /* ... */ }
@media (max-height: 900px) { /* ... */ }
```

**영향:**
- 중단점이 하드코딩되어 일관성 없음
- 태블릿 크기에서 레이아웃 깨짐 가능성

**권장 사항:**
```css
/* tokens.css에 추가 */
--breakpoint-mobile: 640px;
--breakpoint-tablet: 768px;
--breakpoint-desktop: 1100px;
```

### 3.2 모바일 최적화 미흡
**문제점:**
```tsx
// AppToolbar - 모바일에서 필터 버튼들이 overflow
<div className="toolbar ui-filter-fields">
  <SearchField ... />
  <button className="toolbar-filter-button">필터</button>
  {showReviewLauncher && <Menu>복습</Menu>}
  {/* 작은 화면에서 가로 스크롤 발생 */}
</div>
```

### 3.3 터치 타겟 크기 부족
**문제점:**
```css
.ui-icon-button {
  width: 36px;
  height: var(--control-height); /* 38px */
}
```

**영향:**
- 터치 타겟 최소 크기(44x44px) 미달
- 모바일에서 버튼 클릭 어려움

**권장 사항:**
```css
@media (pointer: coarse) {
  .ui-icon-button {
    min-width: 44px;
    min-height: 44px;
  }
}
```

---

## 4. 타이포그래피 문제

### 4.1 폰트 로딩 최적화 부재
**문제점:**
```html
<!-- index.html에 폰트 프리로드 없음 -->
<!-- Pretendard 폰트가 렌더링 차단 가능성 -->
```

**권장 사항:**
```html
<link rel="preload" href="/fonts/pretendard-variable.woff2" as="font" type="font/woff2" crossorigin>
```

### 4.2 가독성 문제
**문제점:**
```css
/* base.css */
line-height: 1.5; /* 본문 텍스트에는 적절하나 */

/* type-question에서 */
--type-question: 1rem/1.65 var(--font-content);
/* 일관성 없음 */
```

### 4.3 긴 텍스트 처리 불일치
**문제점:**
```css
/* 일부는 line-clamp 사용 */
.entry-card-question {
  -webkit-line-clamp: 2;
}

/* 일부는 text-overflow 사용 */
.entry-resource-status {
  text-overflow: ellipsis;
  white-space: nowrap;
}
```

---

## 5. 레이아웃 및 간격 문제

### 5.1 간격 토큰 미적용
**문제점:**
```css
/* 토큰은 정의되어 있으나 */
--space-1: 4px;
--space-2: 8px;
/* ... */

/* 하드코딩된 값들이 많음 */
padding: 14px 16px; /* 토큰 사용 안 함 */
gap: 10px; /* 토큰 사용 안 함 */
```

### 5.2 그리드/플렉스 불일치
**문제점:**
```tsx
// 일부는 그리드
<div className="app-shell"> {/* display: grid */}

// 일부는 플렉스
<div className="toolbar"> {/* display: flex */}

// 혼재되어 예측 어려움
```

### 5.3 Z-index 관리 문제
**문제점:**
```css
--z-ai-launcher: 94;
--z-ai-panel: 95;
--z-original-immersive: 200;
--z-fullscreen: 1000;
--z-solution: 1800;
--z-dialog-stack: 2000;

/* 하드코딩된 z-index도 존재 */
z-index: 60; /* ui-foundation.css */
z-index: 1300; /* app-snackbar */
```

**권장 사항:**
- 모든 z-index를 CSS 변수로 통일
- 스택 컨텍스트 명확히 문서화

---

## 6. 컴포넌트 디자인 패턴 문제

### 6.1 버튼 변형 불일치
**문제점:**
```tsx
// Button.tsx - 4가지 variant
variant?: "primary" | "secondary" | "quiet" | "danger"

// 그러나 실제로는 더 많은 버튼 스타일
.btn-icon
.toolbar-filter-button
.ui-icon-button
.sidebar-create-button
// ... 등 개별 클래스로 스타일링
```

**영향:**
- 버튼 스타일 일관성 부족
- 재사용성 저하

### 6.2 모달 크기 옵션 제한적
**문제점:**
```tsx
// Dialog.tsx
export type DialogSize = "sm" | "md" | "lg" | "xl" | "fullscreen";

// 그러나 실제 CSS 구현이 불명확
// dialog-size-{size} 클래스의 정의를 찾기 어려움
```

### 6.3 메뉴 컴포넌트 접근성
**문제점:**
```tsx
// Menu.tsx - role="menu" 사용
// 그러나 모든 항목이 실제로 menu semantics를 필요로 하는지 불명확
// 일부는 단순 드롭다운으로 더 적합할 수 있음
```

---

## 7. 상호작용 및 피드백 문제

### 7.1 로딩 상태 불명확
**문제점:**
```tsx
// 로딩 중 UI가 명확하지 않음
{loading && <div>로딩 중...</div>}
// 스켈레톤 UI나 스피너 없음
```

### 7.2 에러 처리 UI 부족
**문제점:**
```tsx
// ErrorNotice 컴포넌트가 있으나
// 일관되게 사용되지 않음
// 일부는 alert, 일부는 inline 메시지
```

### 7.3 성공 피드백 미흡
**문제점:**
- 저장/삭제 등 액션 완료 후 피드백이 약함
- Snackbar가 있으나 일관되게 사용되지 않음

### 7.4 호버/포커스 상태 불일치
**문제점:**
```css
/* 일부 요소는 hover 스타일 있음 */
.ui-button:enabled:hover {
  border-color: var(--accent-primary);
}

/* 일부는 없음 */
.entry-card__main {
  /* hover 스타일 정의되지 않음 */
}
```

---

## 8. 성능 문제

### 8.1 과도한 리렌더링 가능성
**문제점:**
```tsx
// App.tsx - 거대한 단일 컴포넌트 (600+ 줄)
// 상태 변경 시 전체 리렌더링 가능성
```

### 8.2 불필요한 CSS 로드
**문제점:**
- 사용하지 않는 CSS 규칙 존재 가능성
- CSS 파일 간 중복 규칙

### 8.3 이미지 최적화 부재
**문제점:**
```tsx
// ImageField - 썸네일 생성이나 lazy loading 명시적이지 않음
```

---

## 9. AI Slop UI 패턴

### 9.1 과도한 CSS 클래스명
**문제점:**
```css
.detail-panel--focus-expanded .focused-sheet-nav.focused-sheet-nav--with-gpt
/* 너무 구체적이고 긴 클래스명 */
```

### 9.2 불필요한 래퍼
**문제점:**
```tsx
<div className="ui-workspace">
  <div className="ui-workspace__main">
    <div className="ui-workspace__content">
      {/* 과도한 중첩 */}
    </div>
  </div>
</div>
```

### 9.3 일관성 없는 네이밍
**문제점:**
- BEM 스타일과 utility 스타일 혼재
- `app-sidebar`, `ui-button`, `toolbar-filter-button` 등 패턴 불일치

---

## 10. 다크 모드 문제

### 10.1 색상 변수 불완전
**문제점:**
```css
[data-theme="dark"] {
  /* 일부 변수만 오버라이드 */
  /* 모든 색상 토큰이 다크 모드에서 올바르게 작동하는지 불명확 */
}
```

### 10.2 이미지 필터링 부재
**문제점:**
- 다크 모드에서 밝은 이미지가 눈부실 수 있음
- `filter` 속성으로 조정하는 로직 없음

---

## 11. 폼 및 입력 필드 문제

### 11.1 폼 검증 피드백 불일치
**문제점:**
```tsx
// 일부는 aria-invalid 사용
<input aria-invalid="true" />

// 일부는 에러 클래스만 사용
<div className="form-error">
```

### 11.2 입력 필드 상태 표시 미흡
**문제점:**
```css
/* disabled 스타일은 있으나 */
input:disabled { cursor: not-allowed; }

/* readonly나 loading 상태는 명확하지 않음 */
```

---

## 12. 모션 및 애니메이션 문제

### 12.1 애니메이션 토큰 미사용
**문제점:**
```css
/* 토큰 정의됨 */
--motion-fast: 120ms;
--motion-standard: 160ms;
--motion-slow: 220ms;

/* 그러나 하드코딩된 값들 */
transition: width 160ms ease;
```

### 12.2 prefers-reduced-motion 부분 지원
**문제점:**
```css
/* 일부 컴포넌트만 적용 */
@media (prefers-reduced-motion: reduce) {
  .ui-segmented__item { transition: none; }
}

/* 전역적으로 적용되지 않음 */
```

---

## 13. 인쇄 스타일 문제

### 13.1 인쇄 최적화 부족
**문제점:**
- `@media print` 쿼리가 명시적이지 않음
- 시험지 인쇄 시 불필요한 UI 요소 포함 가능성

---

## 14. 국제화 (i18n) 고려사항

### 14.1 하드코딩된 한국어
**문제점:**
```tsx
<button>필터</button>
<button>복습</button>
// 모든 텍스트가 하드코딩됨
```

### 14.2 RTL 지원 없음
**문제점:**
- 오른쪽에서 왼쪽으로 쓰는 언어 지원 불가
- `dir="rtl"` 고려 없음

---

## 우선순위별 개선 권장 사항

### 🔴 긴급 (P0)
1. **접근성**: 키보드 네비게이션 완성
2. **반응형**: 모바일 터치 타겟 크기 수정
3. **색상 대비**: WCAG AA 기준 충족

### 🟡 중요 (P1)
4. **CSS 아키텍처**: 레이어 구조로 재구성
5. **타이포그래피**: 토큰 일관성 확보
6. **버튼 시스템**: variant 통합

### 🟢 개선 (P2)
7. **성능**: CSS 중복 제거
8. **모션**: prefers-reduced-motion 전역 적용
9. **다크 모드**: 색상 변수 완성

### 🔵 향후 (P3)
10. **i18n**: 다국어 지원 준비
11. **인쇄**: 인쇄 스타일 최적화
12. **문서화**: 디자인 시스템 가이드 작성

---

## 측정 가능한 개선 목표

1. **접근성 점수**: Lighthouse 접근성 90점 이상
2. **성능 점수**: LCP < 2.5초, CLS < 0.1
3. **CSS 크기**: 번들 크기 20% 감소
4. **코드 일관성**: ESLint/Stylelint 위반 0건

---

## 결론

이 애플리케이션은 기능적으로는 완성도가 높으나, UI/UX 측면에서 다음과 같은 근본적인 문제가 있습니다:

1. **CSS 아키텍처 복잡성**: 과도한 파일 분할과 불명확한 의존성
2. **디자인 토큰 불일치**: 정의된 토큰이 일관되게 사용되지 않음
3. **접근성 미흡**: 키보드 네비게이션과 스크린 리더 지원 부족
4. **반응형 최적화 부족**: 모바일 경험이 데스크톱보다 열등
5. **컴포넌트 재사용성 저하**: 일관된 패턴 부재

단계적으로 위 권장 사항을 적용하여 사용자 경험을 크게 개선할 수 있습니다.
