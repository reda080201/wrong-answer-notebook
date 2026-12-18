# UI/UX 실행 가능한 수정 계획

## 즉시 적용 가능한 수정 사항

### 1. 터치 타겟 크기 개선

**파일: `src/styles/ui-foundation.css`**

```css
/* 현재 */
.ui-icon-button {
  width: 36px;
  height: var(--control-height); /* 38px */
}

/* 개선안 */
.ui-icon-button {
  width: 36px;
  height: var(--control-height);
  /* 터치 디바이스에서 최소 44x44px 보장 */
  @media (pointer: coarse) {
    min-width: 44px;
    min-height: 44px;
  }
}
```

### 2. 포커스 가시성 개선

**파일: `src/styles/base.css`**

```css
/* 추가 */
/* 모든 인터랙티브 요소에 명확한 포커스 링 */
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
```

### 3. 색상 대비 개선

**파일: `src/styles/tokens.css`**

```css
/* 현재 - 대비율 부족 가능성 */
:root {
  --ink-secondary: #5f6368;  /* 대비율 약 4.2:1 (AA 미달 가능) */
  --ink-subtle: #7a7f87;     /* 대비율 약 3.8:1 (AA 미달) */
}

/* 개선안 */
:root {
  --ink-secondary: #4a4e52;  /* 대비율 7.0:1 (AAA) */
  --ink-subtle: #5f6368;     /* 대비율 5.1:1 (AA) */
}

[data-theme="dark"] {
  --ink-secondary: #c9cbd0;  /* 대비율 충분 */
  --ink-subtle: #a8adb5;     /* 대비율 충분 */
}
```

### 4. 반응형 중단점 토큰화

**파일: `src/styles/tokens.css`**

```css
/* 추가 */
@custom-media --mobile (max-width: 640px);
@custom-media --tablet (max-width: 768px);
@custom-media --desktop (max-width: 1100px);
@custom-media --short-viewport (max-height: 900px);

/* 또는 CSS 변수로 */
:root {
  --breakpoint-sm: 640px;
  --breakpoint-md: 768px;
  --breakpoint-lg: 1100px;
  --breakpoint-xl: 1400px;
}
```

### 5. 간격 토큰 일관성

**파일: 모든 CSS 파일**

```css
/* 나쁜 예 */
padding: 14px 16px;
gap: 10px;
margin: 8px 12px;

/* 좋은 예 */
padding: var(--space-3) var(--space-4);  /* 12px 16px */
gap: var(--space-2);                      /* 8px */
margin: var(--space-2) var(--space-3);   /* 8px 12px */
```

### 6. 로딩 상태 스켈레톤

**새 파일: `src/shared/ui/Skeleton.tsx`**

```tsx
interface SkeletonProps {
  width?: string;
  height?: string;
  variant?: "text" | "rectangular" | "circular";
}

export function Skeleton({ 
  width = "100%", 
  height = "1rem", 
  variant = "text" 
}: SkeletonProps) {
  return (
    <div 
      className={`skeleton skeleton--${variant}`}
      style={{ width, height }}
      aria-busy="true"
      aria-live="polite"
    />
  );
}
```

**새 파일: `src/styles/skeleton.css`**

```css
@keyframes skeleton-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}

.skeleton {
  background: linear-gradient(
    90deg,
    var(--surface-secondary) 0%,
    var(--surface-hovered) 50%,
    var(--surface-secondary) 100%
  );
  background-size: 200% 100%;
  animation: skeleton-pulse 1.5s ease-in-out infinite;
  border-radius: var(--radius-control);
}

.skeleton--text {
  height: 1rem;
  transform: scale(1, 0.8);
  transform-origin: 0 50%;
}

.skeleton--rectangular {
  /* 기본 */
}

.skeleton--circular {
  border-radius: 50%;
}

@media (prefers-reduced-motion: reduce) {
  .skeleton {
    animation: none;
  }
}
```

### 7. 에러 상태 통일

**파일: `src/shared/ui/ErrorNotice.tsx` 개선**

```tsx
interface ErrorNoticeProps {
  title?: string;
  message: string;
  variant?: "inline" | "banner" | "dialog";
  retry?: () => void;
  onDismiss?: () => void;
}

export default function ErrorNotice({ 
  title = "오류", 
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
    >
      <div className="error-notice__icon" aria-hidden="true">⚠</div>
      <div className="error-notice__content">
        {title && <strong>{title}</strong>}
        <p>{message}</p>
      </div>
      <div className="error-notice__actions">
        {retry && (
          <button onClick={retry} className="ui-button ui-button--compact">
            재시도
          </button>
        )}
        {onDismiss && (
          <button 
            onClick={onDismiss} 
            className="ui-icon-button ui-icon-button--compact"
            aria-label="닫기"
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}
```

### 8. 키보드 네비게이션 개선

**파일: `src/components/EntryListPane.tsx` 개선**

```tsx
// 추가할 훅
function useListKeyboardNavigation(
  items: WrongAnswerEntry[],
  selectedId: string | null,
  onSelect: (id: string) => void
) {
  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    
    event.preventDefault();
    const currentIndex = items.findIndex(item => item.id === selectedId);
    
    let nextIndex: number;
    switch (event.key) {
      case "ArrowDown":
        nextIndex = Math.min(currentIndex + 1, items.length - 1);
        break;
      case "ArrowUp":
        nextIndex = Math.max(currentIndex - 1, 0);
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = items.length - 1;
        break;
      default:
        return;
    }
    
    if (nextIndex >= 0 && nextIndex < items.length) {
      onSelect(items[nextIndex].id);
    }
  }, [items, selectedId, onSelect]);
  
  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);
}
```

### 9. 애니메이션 모션 감소 지원

**파일: `src/styles/base.css`**

```css
/* 추가 */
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

### 10. 버튼 시스템 통합

**파일: `src/shared/ui/Button.tsx` 확장**

```tsx
export interface ButtonProps extends ComponentPropsWithRef<"button"> {
  children: ReactNode;
  variant?: "primary" | "secondary" | "quiet" | "danger" | "ghost";
  size?: "default" | "compact" | "large";
  fullWidth?: boolean;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

export function Button({
  children,
  className = "",
  type = "button",
  variant = "secondary",
  size = "default",
  fullWidth = false,
  loading = false,
  leftIcon,
  rightIcon,
  disabled,
  ...props
}: ButtonProps) {
  const classes = [
    "ui-button",
    `ui-button--${variant}`,
    `ui-button--${size}`,
    fullWidth && "ui-button--full",
    loading && "ui-button--loading",
    className
  ].filter(Boolean).join(" ");

  return (
    <button 
      {...props} 
      type={type} 
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading}
    >
      {loading && <span className="ui-button__spinner" aria-hidden="true" />}
      {!loading && leftIcon && <span className="ui-button__icon">{leftIcon}</span>}
      <span className="ui-button__label">{children}</span>
      {!loading && rightIcon && <span className="ui-button__icon">{rightIcon}</span>}
    </button>
  );
}
```

**CSS 추가:**

```css
.ui-button {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: var(--control-height);
  padding: var(--space-2) var(--space-3);
  font: 600 var(--type-control);
  color: var(--text);
  border: 1px solid var(--control-border);
  border-radius: var(--radius-control);
  background: var(--control-bg);
  cursor: pointer;
  transition: all var(--motion-fast) ease;
}

.ui-button--full {
  width: 100%;
}

.ui-button--loading {
  color: transparent;
}

.ui-button__spinner {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
}

.ui-button__spinner::before {
  content: "";
  width: 16px;
  height: 16px;
  border: 2px solid currentColor;
  border-top-color: transparent;
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.ui-button--ghost {
  border-color: transparent;
  background: transparent;
}

.ui-button--ghost:hover:not(:disabled) {
  background: var(--surface-hovered);
}
```

---

## CSS 아키텍처 재구성 계획

### 단계 1: 레이어 도입

**파일: `src/index.css`**

```css
@layer reset, tokens, base, components, surfaces, utilities;

@import "./styles/tokens.css" layer(tokens);
@import "./styles/base.css" layer(base);
@import "./styles/ui-foundation.css" layer(components);
@import "./styles/ui-consolidation.css" layer(components);
/* surfaces는 layer(surfaces)로 */
@import "tailwindcss" layer(utilities);
```

### 단계 2: 토큰 정리

**파일: `src/styles/tokens.css` 재구성**

```css
:root {
  /* Typography Scale - 단일 시스템 */
  --text-xs: 0.75rem;      /* 12px */
  --text-sm: 0.8125rem;    /* 13px */
  --text-base: 0.875rem;   /* 14px */
  --text-md: 1rem;         /* 16px */
  --text-lg: 1.0625rem;    /* 17px */
  --text-xl: 1.125rem;     /* 18px */
  --text-2xl: 1.25rem;     /* 20px */
  --text-3xl: 1.375rem;    /* 22px */
  
  /* Line Heights */
  --leading-tight: 1.25;
  --leading-snug: 1.375;
  --leading-normal: 1.5;
  --leading-relaxed: 1.625;
  --leading-loose: 1.75;
  
  /* Spacing - 4px 베이스 */
  --space-0: 0;
  --space-1: 0.25rem;   /* 4px */
  --space-2: 0.5rem;    /* 8px */
  --space-3: 0.75rem;   /* 12px */
  --space-4: 1rem;      /* 16px */
  --space-5: 1.25rem;   /* 20px */
  --space-6: 1.5rem;    /* 24px */
  --space-8: 2rem;      /* 32px */
  --space-10: 2.5rem;   /* 40px */
  --space-12: 3rem;     /* 48px */
  --space-16: 4rem;     /* 64px */
  
  /* Radius */
  --radius-sm: 0.25rem;   /* 4px */
  --radius-md: 0.375rem;  /* 6px */
  --radius-lg: 0.5rem;    /* 8px */
  --radius-xl: 0.75rem;   /* 12px */
  --radius-2xl: 1rem;     /* 16px */
  --radius-full: 9999px;
  
  /* Shadows */
  --shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05);
  --shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1);
  --shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.1);
  --shadow-xl: 0 20px 25px -5px rgb(0 0 0 / 0.1);
  
  /* Transitions */
  --transition-fast: 120ms cubic-bezier(0.4, 0, 0.2, 1);
  --transition-base: 200ms cubic-bezier(0.4, 0, 0.2, 1);
  --transition-slow: 300ms cubic-bezier(0.4, 0, 0.2, 1);
}
```

### 단계 3: 불필요한 별칭 제거

```css
/* 제거할 것들 */
--text: var(--ink-primary);         /* 직접 --ink-primary 사용 */
--text-muted: var(--ink-secondary); /* 직접 --ink-secondary 사용 */
--border: var(--line-subtle);       /* 직접 --line-subtle 사용 */

/* 또는 역으로: semantic 이름만 사용 */
--text-primary: #202124;
--text-secondary: #4a4e52;
--border-subtle: #deddd8;
```

---

## 접근성 체크리스트

### 즉시 확인 가능한 항목

```bash
# Lighthouse 감사 실행
npm run build
npx serve -s dist
# Chrome DevTools > Lighthouse > Accessibility 실행
```

### 수동 테스트 항목

- [ ] 키보드만으로 모든 기능 접근 가능
- [ ] Tab 순서가 논리적
- [ ] 포커스 표시가 명확
- [ ] 스크린 리더로 콘텐츠 이해 가능
- [ ] 색상 대비율 WCAG AA 충족
- [ ] 폼 에러가 명확히 전달됨
- [ ] 동적 콘텐츠가 적절히 알림됨 (aria-live)
- [ ] 이미지에 대체 텍스트 제공
- [ ] 버튼과 링크의 목적이 명확
- [ ] 타이머나 자동 액션에 제어 옵션 제공

---

## 성능 최적화 체크리스트

### CSS 최적화

```bash
# 사용하지 않는 CSS 제거
npm install -D purgecss
# 중복 CSS 탐지
npx csscss src/styles
```

### 번들 크기 분석

```bash
# Vite 번들 분석
npm run build
npx vite-bundle-visualizer
```

### 이미지 최적화

```tsx
// ImageField 컴포넌트에 추가
<img
  loading="lazy"
  decoding="async"
  srcSet="image-320w.jpg 320w, image-640w.jpg 640w"
  sizes="(max-width: 640px) 100vw, 50vw"
/>
```

---

## 단계별 적용 로드맵

### Week 1: 긴급 수정
- [ ] 터치 타겟 크기 수정
- [ ] 색상 대비 개선
- [ ] 포커스 표시 개선

### Week 2: 접근성
- [ ] 키보드 네비게이션 구현
- [ ] ARIA 레이블 완성
- [ ] 스크린 리더 테스트

### Week 3: 컴포넌트 시스템
- [ ] Button 컴포넌트 통합
- [ ] Skeleton 로딩 상태
- [ ] ErrorNotice 통일

### Week 4: CSS 리팩토링
- [ ] 토큰 정리
- [ ] 레이어 도입
- [ ] 중복 제거

### Week 5: 반응형
- [ ] 중단점 토큰화
- [ ] 모바일 최적화
- [ ] 터치 제스처 개선

### Week 6: 성능
- [ ] CSS 번들 크기 감소
- [ ] 이미지 lazy loading
- [ ] 코드 스플리팅

---

## 측정 및 검증

### 개선 전후 비교 지표

| 지표 | 현재 | 목표 |
|------|------|------|
| Lighthouse 접근성 | ? | 90+ |
| Lighthouse 성능 | ? | 90+ |
| CSS 번들 크기 | ? | -20% |
| 터치 타겟 준수율 | ? | 100% |
| 색상 대비 준수율 | ? | 100% |
| 키보드 접근 가능 | ? | 100% |

### 테스트 도구

```json
{
  "devDependencies": {
    "axe-core": "^4.7.0",
    "@axe-core/react": "^4.7.0",
    "eslint-plugin-jsx-a11y": "^6.7.1",
    "stylelint": "^15.10.0",
    "stylelint-a11y": "^1.2.3"
  }
}
```

### 자동화된 체크

```js
// .eslintrc.js에 추가
{
  "extends": [
    "plugin:jsx-a11y/recommended"
  ]
}
```

```js
// stylelint.config.js
export default {
  extends: ["stylelint-a11y/recommended"],
  rules: {
    "a11y/content-property-no-static-value": true,
    "a11y/font-size-is-readable": true,
    "a11y/line-height-is-vertical-rhythmed": true,
    "a11y/no-display-none": true
  }
};
```
