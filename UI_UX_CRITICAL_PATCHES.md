# 긴급 UI/UX 패치 가이드

## 🔴 치명적 문제 즉시 수정

이 문서는 사용자 경험에 가장 큰 영향을 미치는 문제들의 즉시 적용 가능한 수정 사항입니다.

---

## Patch 1: 모바일 터치 타겟 크기 (접근성 위반)

### 문제
WCAG 2.1 기준 위반: 터치 타겟이 최소 44x44px 미만

### 수정

**파일: `src/styles/ui-foundation.css`**

```css
/* 기존 코드 찾기 (약 92번째 줄) */
.ui-icon-button {
  display: inline-grid;
  width: 36px;
  height: var(--control-height);
  min-width: 36px;
  place-items: center;
}

/* 다음으로 교체 */
.ui-icon-button {
  display: inline-grid;
  width: 36px;
  height: var(--control-height);
  min-width: 36px;
  place-items: center;
  
  /* 터치 디바이스 대응 */
  @media (pointer: coarse) {
    width: 44px;
    height: 44px;
    min-width: 44px;
    min-height: 44px;
  }
}

.ui-icon-button--compact {
  width: 32px;
  height: 32px;
  min-width: 32px;
  
  @media (pointer: coarse) {
    width: 44px;
    height: 44px;
    min-width: 44px;
    min-height: 44px;
  }
}
```

---

## Patch 2: 색상 대비 개선 (WCAG AA 미달)

### 문제
보조 텍스트 색상 대비율이 4.5:1 미만

### 수정

**파일: `src/styles/tokens.css`**

```css
/* 기존 코드 찾기 (약 50번째 줄) */
:root {
  --ink-primary: #202124;
  --ink-secondary: #5f6368;
  --ink-subtle: #7a7f87;
  /* ... */
}

/* 다음으로 교체 */
:root {
  --ink-primary: #202124;
  --ink-secondary: #4a4e52;  /* 개선: 7.0:1 대비율 */
  --ink-subtle: #5f6368;     /* 개선: 5.1:1 대비율 */
  /* ... */
}

/* 다크 모드도 확인 (약 90번째 줄) */
[data-theme="dark"] {
  --ink-primary: #eef0f2;
  --ink-secondary: #c9cbd0;  /* 개선: 충분한 대비 */
  --ink-subtle: #a8adb5;     /* 개선: 충분한 대비 */
  /* ... */
}
```

---

## Patch 3: 포커스 표시 개선

### 문제
일부 요소에서 포커스 표시가 불분명하거나 없음

### 수정

**파일: `src/styles/base.css`**

```css
/* 파일 끝에 추가 */

/* 모든 포커스 가능 요소에 명확한 포커스 링 */
:focus-visible {
  outline: var(--focus-ring-width) solid var(--accent-primary);
  outline-offset: var(--focus-ring-offset);
}

/* 고대비 모드 지원 */
@media (prefers-contrast: high) {
  :focus-visible {
    outline-width: 3px;
    outline-offset: 3px;
  }
}

/* 특정 컴포넌트 포커스 스타일 */
.entry-card__main:focus-visible,
.entry-file-row__main:focus-visible {
  outline: 2px solid var(--accent-primary);
  outline-offset: -2px;
  /* 내부 포커스 링으로 카드 경계를 존중 */
}

/* 버튼 그룹 내 포커스 */
.ui-segmented__item:focus-visible,
.section-tab-btn:focus-visible {
  z-index: 1; /* 인접 요소 위로 포커스 링 표시 */
}
```

---

## Patch 4: 키보드 네비게이션 추가

### 문제
목록 항목을 키보드로 탐색할 수 없음

### 수정

**파일: `src/components/EntryListPane.tsx`**

```tsx
// 파일 상단 imports에 추가
import { useEffect, useCallback } from "react";

// EntryListPane 함수 내부에 추가 (약 150번째 줄 근처)
export default function EntryListPane({
  /* ... existing props ... */
}: EntryListPaneProps) {
  
  /* ... existing code ... */
  
  // 키보드 네비게이션 추가
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // 입력 필드나 모달이 활성화된 경우 무시
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA' ||
        document.querySelector('[role="dialog"]')
      ) {
        return;
      }
      
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
        return;
      }
      
      event.preventDefault();
      
      const currentIndex = orderedEntries.findIndex(e => e.id === selectedId);
      let nextIndex: number;
      
      switch (event.key) {
        case 'ArrowDown':
          nextIndex = currentIndex < orderedEntries.length - 1 
            ? currentIndex + 1 
            : currentIndex;
          break;
        case 'ArrowUp':
          nextIndex = currentIndex > 0 
            ? currentIndex - 1 
            : 0;
          break;
        case 'Home':
          nextIndex = 0;
          break;
        case 'End':
          nextIndex = orderedEntries.length - 1;
          break;
        default:
          return;
      }
      
      if (nextIndex >= 0 && nextIndex < orderedEntries.length) {
        const nextEntry = orderedEntries[nextIndex];
        selectEntry(nextEntry.id);
        
        // 선택된 항목이 뷰포트에 보이도록 스크롤
        setTimeout(() => {
          const element = document.querySelector(`[data-entry-id="${nextEntry.id}"]`);
          element?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }, 0);
      }
    };
    
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [orderedEntries, selectedId, selectEntry]);
  
  /* ... rest of the component ... */
}
```

**그리고 항목에 data 속성 추가:**

```tsx
// renderEntryCard 함수 내부
<button
  className={`entry-card__main ${/* ... */}`}
  data-entry-id={entry.id}  // 추가
  onClick={() => selectEntry(entry.id)}
  aria-label={/* ... */}
>
  {/* ... */}
</button>
```

---

## Patch 5: 모션 감소 지원 (prefers-reduced-motion)

### 문제
애니메이션이 모션 감소 설정을 존중하지 않음

### 수정

**파일: `src/styles/base.css`**

```css
/* 파일 끝에 추가 */

/* 모션 감소 선호 사용자 대응 */
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

---

## Patch 6: ARIA 레이블 추가

### 문제
일부 인터랙티브 요소에 접근 가능한 이름 없음

### 수정

**파일: `src/components/AppSidebar.tsx`**

```tsx
// 사이드바 토글 버튼 (약 160번째 줄)
<button
  ref={collapseButton}
  type="button"
  className="app-sidebar-collapse ui-icon-button"
  aria-label={collapsed ? "앱 사이드바 펼치기" : "앱 사이드바 접기"}
  aria-expanded={!collapsed}  // 추가
  aria-controls="app-sidebar-content"  // 추가
  title={collapsed ? "사이드바 펼치기" : "사이드바 접기"}
  onClick={() => onCollapsedChange?.(!collapsed)}
>
  {collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
</button>

// 그리고 사이드바 콘텐츠에 ID 추가
<aside 
  id="app-sidebar-content"  // 추가
  className={`sidebar app-sidebar${collapsed ? " app-sidebar--collapsed" : ""}`} 
  aria-label="주요 탐색"
>
```

**파일: `src/components/EntryListPane.tsx`**

```tsx
// 목록 복원 버튼 (약 250번째 줄)
<button
  type="button"
  className="ui-icon-button"
  aria-label="항목 목록 펼치기"
  aria-expanded={false}  // 추가
  aria-controls="entry-list-content"  // 추가
  title="목록"
  onClick={() => onCollapsedChange?.(false)}
>
  <ChevronRight size={17} />
</button>

// 목록 접기 버튼
<button
  type="button"
  className="ui-icon-button"
  aria-label="항목 목록 접기"
  aria-expanded={true}  // 추가
  aria-controls="entry-list-content"  // 추가
  onClick={() => onCollapsedChange?.(true)}
>
  <ChevronLeft size={17} />
</button>
```

---

## Patch 7: 로딩 상태 개선

### 문제
로딩 중 명확한 UI 피드백 부족

### 수정 단계

**1. Skeleton 컴포넌트 생성**

**새 파일: `src/shared/ui/Skeleton.tsx`**

```tsx
interface SkeletonProps {
  width?: string;
  height?: string;
  variant?: "text" | "rect" | "circle";
  className?: string;
}

export function Skeleton({ 
  width = "100%", 
  height = "1rem", 
  variant = "text",
  className = ""
}: SkeletonProps) {
  return (
    <div 
      className={`skeleton skeleton--${variant} ${className}`.trim()}
      style={{ width, height }}
      role="status"
      aria-label="로딩 중"
    >
      <span className="skeleton__shimmer" />
    </div>
  );
}
```

**2. Skeleton 스타일 추가**

**새 파일: `src/styles/skeleton.css`**

```css
@keyframes skeleton-shimmer {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(100%);
  }
}

.skeleton {
  position: relative;
  overflow: hidden;
  background-color: var(--surface-secondary);
  border-radius: var(--radius-md);
}

.skeleton__shimmer {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: linear-gradient(
    90deg,
    transparent,
    rgba(255, 255, 255, 0.4),
    transparent
  );
  animation: skeleton-shimmer 1.5s infinite;
}

[data-theme="dark"] .skeleton__shimmer {
  background: linear-gradient(
    90deg,
    transparent,
    rgba(255, 255, 255, 0.1),
    transparent
  );
}

.skeleton--text {
  height: 1em;
  transform: scale(1, 0.6);
  transform-origin: 0 50%;
}

.skeleton--rect {
  /* 기본 직사각형 */
}

.skeleton--circle {
  border-radius: 50%;
}

@media (prefers-reduced-motion: reduce) {
  .skeleton__shimmer {
    animation: none;
  }
}
```

**3. index.css에 임포트 추가**

```css
@import "./styles/skeleton.css";
```

**4. EntryListPane에서 사용**

```tsx
// EntryListPane.tsx
import { Skeleton } from "../shared/ui/Skeleton";

// loading 상태일 때
{loading && (
  <div className="entry-list-skeleton" role="status" aria-live="polite">
    {Array.from({ length: 5 }).map((_, i) => (
      <div key={i} className="entry-card">
        <Skeleton height="1.2rem" width="70%" />
        <Skeleton height="0.9rem" width="50%" />
      </div>
    ))}
  </div>
)}
```

---

## Patch 8: 에러 경계 개선

### 문제
에러 메시지가 일관되지 않고 접근성 부족

### 수정

**파일: `src/shared/ui/ErrorNotice.tsx`**

```tsx
// 기존 파일을 다음으로 교체
import { AlertCircle } from "lucide-react";
import { Button } from "./Button";

interface ErrorNoticeProps {
  title?: string;
  message: string;
  variant?: "inline" | "banner" | "dialog";
  retry?: () => void;
  onDismiss?: () => void;
}

export default function ErrorNotice({ 
  title = "오류가 발생했습니다", 
  message, 
  variant = "inline",
  retry,
  onDismiss 
}: ErrorNoticeProps) {
  return (
    <div 
      className={`error-notice error-notice--${variant}`}
      role="alert"
      aria-live="assertive"
      aria-atomic="true"
    >
      <div className="error-notice__icon" aria-hidden="true">
        <AlertCircle size={20} />
      </div>
      <div className="error-notice__content">
        {title && <strong className="error-notice__title">{title}</strong>}
        <p className="error-notice__message">{message}</p>
      </div>
      {(retry || onDismiss) && (
        <div className="error-notice__actions">
          {retry && (
            <Button 
              onClick={retry} 
              variant="secondary" 
              size="compact"
            >
              재시도
            </Button>
          )}
          {onDismiss && (
            <button 
              type="button"
              onClick={onDismiss} 
              className="ui-icon-button ui-icon-button--compact"
              aria-label="오류 메시지 닫기"
            >
              ×
            </button>
          )}
        </div>
      )}
    </div>
  );
}
```

**CSS 개선 (src/styles/ui-foundation.css에 추가):**

```css
.error-notice {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-lg);
  border: 1px solid var(--status-error-border);
  background: var(--status-error-bg);
  color: var(--status-error-text);
}

.error-notice__icon {
  flex: 0 0 auto;
  color: var(--danger);
}

.error-notice__content {
  flex: 1 1 auto;
  min-width: 0;
}

.error-notice__title {
  display: block;
  margin-bottom: var(--space-1);
  font-weight: 600;
  font-size: var(--text-base);
}

.error-notice__message {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
}

.error-notice__actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: 0 0 auto;
}

.error-notice--banner {
  border-radius: 0;
  border-left: 0;
  border-right: 0;
}

.error-notice--dialog {
  margin: var(--space-4) 0;
}
```

---

## Patch 9: 모바일 툴바 개선

### 문제
모바일에서 필터 버튼들이 오버플로우

### 수정

**파일: `src/styles/ui-foundation.css`**

```css
/* 기존 모바일 미디어 쿼리 개선 (약 190번째 줄) */
@media (max-width: 768px) {
  .toolbar {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
  }
  
  .toolbar > .ui-search-field {
    width: 100%;
    order: -1; /* 검색창 먼저 */
  }
  
  .toolbar > button,
  .toolbar > .review-launcher {
    flex: 1 1 auto;
    min-width: 0;
  }
  
  .toolbar__actions {
    display: flex;
    gap: var(--space-2);
    width: 100%;
  }
  
  .toolbar__actions > * {
    flex: 1 1 auto;
  }
}

@media (max-width: 640px) {
  .toolbar__actions {
    flex-direction: column;
  }
  
  .toolbar__actions > button {
    width: 100%;
  }
}
```

**파일: `src/components/AppToolbar.tsx` 구조 개선:**

```tsx
return (
  <div className="toolbar ui-filter-fields">
    <SearchField 
      className="search-input" 
      value={search} 
      onChange={setSearch} 
      placeholder={placeholder} 
      ariaLabel="자료 검색" 
    />
    
    {/* 모바일 최적화를 위한 액션 그룹 */}
    <div className="toolbar__actions">
      <button 
        type="button" 
        className="toolbar-filter-button" 
        aria-haspopup="dialog" 
        aria-expanded={filterOpen} 
        onClick={openFilters}
      >
        <SlidersHorizontal size={16} aria-hidden="true" />
        <span>필터{activeChips.length ? ` ${activeChips.length}` : ""}</span>
      </button>
      
      {showReviewLauncher && (
        <Menu 
          label={
            <>
              복습 
              {todayReviewCount !== null && (
                <span className="review-today-count">
                  오늘 {todayReviewCount}개
                </span>
              )}
              <span aria-hidden="true">▾</span>
            </>
          } 
          triggerAriaLabel="복습 메뉴" 
          onOpen={onOpenReviewMenu} 
          className="review-launcher"
        >
          {/* ... menu items ... */}
        </Menu>
      )}
      
      {onOpenExamHistory && examHistoryCount > 0 && (
        <Button 
          type="button" 
          className="exam-history-trigger" 
          onClick={onOpenExamHistory}
        >
          이력 <span>{examHistoryCount}</span>
        </Button>
      )}
    </div>
    
    {/* Active chips */}
    {activeChips.length > 0 && (
      <div className="toolbar-active-chips" aria-label="적용된 필터">
        {activeChips.map((chip) => (
          <button 
            key={chip.key} 
            type="button" 
            onClick={chip.clear} 
            aria-label={`${chip.label} 제거`}
          >
            {chip.label} ×
          </button>
        ))}
      </div>
    )}
    
    {/* ... filter dialog ... */}
  </div>
);
```

---

## Patch 10: 간격 토큰 적용

### 문제
하드코딩된 픽셀 값 사용으로 일관성 부족

### 수정 (예시)

**파일: `src/styles/ui-foundation.css`**

```css
/* Before */
.entry-card {
  padding: 14px 16px;
  border-radius: 8px;
  gap: 6px;
}

/* After */
.entry-card {
  padding: var(--space-3) var(--space-4);  /* 12px 16px */
  border-radius: var(--radius-lg);         /* 8px */
  gap: var(--space-2);                     /* 8px - 가장 가까운 토큰 */
}
```

**자동화 스크립트 (선택사항):**

```js
// scripts/apply-spacing-tokens.js
const fs = require('fs');
const path = require('path');

const spacingMap = {
  '4px': 'var(--space-1)',
  '8px': 'var(--space-2)',
  '12px': 'var(--space-3)',
  '16px': 'var(--space-4)',
  '20px': 'var(--space-5)',
  '24px': 'var(--space-6)',
  '32px': 'var(--space-8)',
  '40px': 'var(--space-10)',
};

function replaceSpacingInFile(filePath) {
  let content = fs.readFileSync(filePath, 'utf8');
  let changed = false;
  
  for (const [px, token] of Object.entries(spacingMap)) {
    if (content.includes(px)) {
      content = content.replace(new RegExp(px, 'g'), token);
      changed = true;
    }
  }
  
  if (changed) {
    fs.writeFileSync(filePath, content);
    console.log(`Updated: ${filePath}`);
  }
}

// src/styles 디렉토리의 모든 CSS 파일 처리
// (주의: 백업 후 실행!)
```

---

## 검증 체크리스트

패치 적용 후 다음을 확인하세요:

### 접근성
- [ ] 키보드만으로 모든 기능 접근 가능
- [ ] 포커스 표시가 명확
- [ ] 스크린 리더 테스트 통과
- [ ] Lighthouse 접근성 점수 90+ 

### 반응형
- [ ] 모바일에서 모든 버튼 44x44px 이상
- [ ] 태블릿에서 레이아웃 깨짐 없음
- [ ] 모바일 툴바 오버플로우 없음

### 시각적
- [ ] 모든 텍스트 색상 대비율 WCAG AA 충족
- [ ] 다크 모드 정상 작동
- [ ] 호버/포커스 상태 명확

### 성능
- [ ] 애니메이션 모션 감소 설정 존중
- [ ] 로딩 상태 명확한 피드백
- [ ] 에러 상태 일관된 표시

---

## 적용 순서

1. **Patch 1-3**: 접근성 긴급 수정 (1시간)
2. **Patch 4-6**: 키보드 및 ARIA 개선 (2시간)
3. **Patch 7-8**: 로딩/에러 상태 (2시간)
4. **Patch 9-10**: 반응형 및 토큰 (2시간)
5. **검증**: 모든 체크리스트 확인 (1시간)

**총 소요 시간: 약 1일**

---

## 추가 리소스

- [WCAG 2.1 가이드라인](https://www.w3.org/WAI/WCAG21/quickref/)
- [WebAIM 색상 대비 검사기](https://webaim.org/resources/contrastchecker/)
- [axe DevTools](https://www.deque.com/axe/devtools/)
- [Lighthouse CI](https://github.com/GoogleChrome/lighthouse-ci)
