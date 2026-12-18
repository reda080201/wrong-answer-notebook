import { Button } from "../shared/ui/Button";
import { cloneElement, isValidElement, memo, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { typesetMathExpression } from "../utils/mathTypesetting";
import "./MathText.css";

export type MathDisplaySegment =
  | { type: "text"; value: string }
  | { type: "math"; raw: string; expression: string; displayMode: boolean }
  | { type: "invalid-math"; raw: string; reason: string };

const COMMANDS = new Set(["times", "cdot", "div", "pm", "mp", "ge", "geq", "le", "leq", "neq", "approx", "to", "rightarrow", "leftarrow", "leftrightarrow", "in", "notin", "subset", "supset", "cup", "cap", "parallel", "perp", "angle", "triangle", "circ", "infty", "sum", "prod", "frac", "dfrac", "tfrac", "sqrt", "int", "lim", "sin", "cos", "tan", "log", "ln", "left", "right", "prime", "alpha", "beta", "gamma", "delta", "theta", "pi", "sigma", "omega"]);
const ENVIRONMENTS = new Set(["cases", "aligned", "array"]);
const OPENERS = ["$$", "\\[", "\\(", "$"] as const;

function isBoundary(value: string, index: number): boolean {
  if (index === 0) return true;
  return /[\s([{,:;=+\-*]/.test(value[index - 1]);
}

function findClosingDelimiter(value: string, start: number, opener: string): number {
  const closer = opener === "$$" ? "$$" : opener === "\\[" ? "\\]" : opener === "\\(" ? "\\)" : "$";
  for (let index = start + opener.length; index < value.length; index += 1) {
    // TeX closers are real delimiters, not escaped literals. Check them before
    // the generic backslash rule so \\) and \\] terminate their opener.
    if (value.startsWith(closer, index) && (closer !== "$" || countBackslashes(value, index) % 2 === 0)) return index;
    if (value[index] === "\\" && value[index + 1] === "\\") { index += 1; continue; }
  }
  return -1;
}

function countBackslashes(value: string, index: number): number {
  let count = 0;
  for (let cursor = index - 1; cursor >= 0 && value[cursor] === "\\"; cursor -= 1) count += 1;
  return count;
}

function invalidEnd(value: string, start: number, opener: string): number {
  const newline = value.indexOf("\n", start + opener.length);
  if (newline >= 0) return newline;
  const whitespace = value.slice(start + opener.length).search(/[\s.,!?]/);
  return whitespace >= 0 ? start + opener.length + whitespace : Math.min(value.length, start + opener.length + 24);
}

function readBalanced(value: string, start: number): number {
  let depth = 0;
  for (let index = start; index < value.length; index += 1) {
    if (value[index] === "{") depth += 1;
    if (value[index] === "}") { depth -= 1; if (depth === 0) return index + 1; }
  }
  return -1;
}

const MATH_WORDS = new Set(["sin", "cos", "tan", "log", "ln", "lim", "dx", "dy", "dt", "Area"]);

/** Read an unmarked formula without treating English prose, URLs or paths as TeX. */
function readMathRun(value: string, start: number): number {
  let cursor = start;
  const brackets: string[] = [];
  while (cursor < value.length) {
    const char = value[cursor];
    if (/\r|\n/.test(char)) break;
    if (char === "\\") {
      const command = value.slice(cursor + 1).match(/^(?:[A-Za-z]+|[,;! ])/);
      if (!command) break;
      cursor += command[0].length + 1;
      continue;
    }
    if (/[A-Za-z]/.test(char)) {
      const word = value.slice(cursor).match(/^[A-Za-z]+/)![0];
      if (word.length > 1 && !brackets.length && !MATH_WORDS.has(word)) break;
      cursor += word.length;
      continue;
    }
    if (/[ \t]/.test(char)) { cursor += 1; continue; }
    if ("({[".includes(char)) { brackets.push(char); cursor += 1; continue; }
    if (")}]".includes(char)) {
      if (!brackets.length || "({[".indexOf(brackets[brackets.length - 1]) !== ")}]".indexOf(char)) break;
      brackets.pop(); cursor += 1; continue;
    }
    if (char === "," && brackets.length) { cursor += 1; continue; }
    if (char === "." && /\d/.test(value[cursor - 1] ?? "") && /\d/.test(value[cursor + 1] ?? "")) { cursor += 1; continue; }
    if (/[0-9_^=+\-*/'′’″‴<>|!√∑∏∫Σ∞≤≥≠±×÷·→α-ωΑ-Ω⁰¹²³⁴⁵⁶⁷⁸⁹ⁿⁱ⁺⁻₀₁₂₃₄₅₆₇₈₉ₐₑₒₓₕₖₗₘₙₚₛₜᵢ₊₋]/u.test(char)) { cursor += 1; continue; }
    break;
  }
  return start + value.slice(start, cursor).trimEnd().length;
}

function readUnmarkedMath(value: string, start: number): { end: number; raw: string } | null {
  if (!/[A-Za-z0-9√∑∏∫Σα-ωΑ-Ω(]/u.test(value[start])) return null;
  const previous = value[start - 1];
  if (previous && /[A-Za-z0-9_\\/:.'′]/.test(previous)) return null;
  const end = readMathRun(value, start);
  const raw = value.slice(start, end);
  // Only mathematical signals or a single simple quotient qualify. Dates,
  // chained divisions, ordinary words and paths stay untouched.
  if (!/[_^′’″‴'√∑∏∫⁰¹²³⁴⁵⁶⁷⁸⁹ⁿⁱ₀₁₂₃₄₅₆₇₈₉ₐₑₒₓₕₖₗₘₙₚₛₜᵢ]|\\[A-Za-z]+|[A-Za-z]\s*\([^)]*\)|[A-Za-z0-9]\s*[=<>≤≥≠]/.test(raw) && !/^(?:\d+(?:\.\d+)?|[A-Za-z])\s*\/\s*(?:\d+(?:\.\d+)?|[A-Za-z])$/.test(raw)) return null;
  return { end, raw };
}

function readRawCommand(value: string, start: number): { end: number; raw: string } | null {
  const previous = value[start - 1];
  const isBackslashCommand = value[start] === "\\" && previous !== "\\" && previous !== "/" && !(previous === ":" && /[A-Za-z]:$/.test(value.slice(Math.max(0, start - 2), start)));
  const isSlashCommand = value[start] === "/" && (isBoundary(value, start) || /[0-9)\]}]/.test(previous ?? ""));
  if (!isBackslashCommand && !isSlashCommand) return null;
  const match = value.slice(start + 1).match(/^(begin\{([A-Za-z]+)\}|[A-Za-z]+)/);
  if (!match) return null;
  const command = match[1];
  const environment = match[2];
  if (environment && ENVIRONMENTS.has(environment)) {
    const endMarker = `\\end{${environment}}`;
    const end = value.indexOf(endMarker, start + 1 + command.length);
    return end < 0 ? null : { end: end + endMarker.length, raw: value.slice(start, end + endMarker.length) };
  }
  if (!COMMANDS.has(command)) return null;
  let end = start + command.length + 1;
  if (command === "left") {
    const right = value.indexOf("\\right", end);
    if (right >= 0) {
      const rightEnd = Math.min(value.length, right + "\\right".length + 1);
      return { end: rightEnd, raw: value.slice(start, rightEnd) };
    }
  }
  for (let count = 0; count < 3 && value[end] === "{"; count += 1) {
    const next = readBalanced(value, end);
    if (next < 0) return null;
    end = next;
  }
  // A raw command is commonly followed by scripts, delimiters, variables and
  // further commands (for example `\\int_1^3\\left(x\\right)\\,dx=2`).
  // Keeping that expression together lets KaTeX validate it as a single unit
  // while stopping before ordinary prose.
  const commandSource = value[start] === "/" ? `${value.slice(0, start)}\\${value.slice(start + 1)}` : value;
  const cursor = Math.max(end, readMathRun(commandSource, start));
  return { end: cursor, raw: value.slice(start, cursor) };
}

function commandExpression(raw: string) {
  const expression = raw.startsWith("/") ? `\\${raw.slice(1)}` : raw;
  return { expression, displayMode: /^(?:\\(?:begin\{(?:cases|aligned|array)\}|sum|prod|int|lim))/.test(expression) };
}

export function tokenizeMathForDisplay(text: string): MathDisplaySegment[] {
  const result: MathDisplaySegment[] = [];
  let cursor = 0;
  let textStart = 0;
  const pushText = (end: number) => { if (end > textStart) result.push({ type: "text", value: text.slice(textStart, end) }); };
  while (cursor < text.length) {
    const opener = OPENERS.find((candidate) => text.startsWith(candidate, cursor));
    if (opener && countBackslashes(text, cursor) % 2 === 0) {
      const close = findClosingDelimiter(text, cursor, opener);
      if (close < 0) {
        const end = invalidEnd(text, cursor, opener);
        pushText(cursor);
        result.push({ type: "invalid-math", raw: text.slice(cursor, end), reason: "닫히지 않은 수식 구분자" });
        cursor = end; textStart = end; continue;
      }
      pushText(cursor);
      const closer = opener === "$$" ? "$$" : opener === "\\[" ? "\\]" : opener === "\\(" ? "\\)" : "$";
      const raw = text.slice(cursor, close + closer.length);
      result.push({ type: "math", raw, expression: raw.slice(opener.length, -closer.length), displayMode: opener === "$$" || opener === "\\[" });
      cursor = close + closer.length; textStart = cursor; continue;
    }
    const command = (text[cursor] === "\\" || text[cursor] === "/") ? readRawCommand(text, cursor) : null;
    if (command) {
      pushText(cursor);
      const parsed = commandExpression(command.raw);
      result.push({ type: "math", raw: command.raw, expression: parsed.expression, displayMode: parsed.displayMode });
      cursor = command.end; textStart = cursor; continue;
    }
    const unmarked = readUnmarkedMath(text, cursor);
    if (unmarked) {
      pushText(cursor);
      result.push({ type: "math", raw: unmarked.raw, expression: unmarked.raw, displayMode: false });
      cursor = unmarked.end; textStart = cursor; continue;
    }
    cursor += 1;
  }
  pushText(text.length);
  return result;
}

export function splitMathText(text: string): MathDisplaySegment[] { return tokenizeMathForDisplay(text); }

function MathFragment({ segment, onEditError }: { segment: Extract<MathDisplaySegment, { type: "math" }>; onEditError?: () => void }) {
  const containerRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.textContent = "";
    container.removeAttribute("role");
    container.className = segment.displayMode ? "math-fragment math-fragment--display" : "math-fragment";
    try { katex.render(typesetMathExpression(segment.expression, segment.displayMode), container, { displayMode: segment.displayMode, throwOnError: true, trust: false, strict: "warn", output: "htmlAndMathml" }); }
    catch { container.className = "math-fragment--invalid"; container.textContent = segment.raw; const warning = document.createElement("small"); warning.textContent = "수식 형식 확인 필요"; container.append(warning); if (onEditError) { const edit = document.createElement("button"); edit.type = "button"; edit.className = "ui-button ui-button--secondary ui-button--compact"; edit.textContent = "수식 수정"; edit.onclick = onEditError; container.append(edit); } container.setAttribute("role", "status"); }
  }, [segment.displayMode, segment.expression, segment.raw, onEditError]);
  return <span ref={containerRef} className={segment.displayMode ? "math-fragment math-fragment--display" : "math-fragment"} />;
}

const MathText = memo(function MathText({ text, onEditError }: { text: string; onEditError?: (start: number, end: number) => void }) {
  const segments = useMemo(() => {
    const positioned: Array<{ segment: MathDisplaySegment; start: number; end: number }> = [];
    let offset = 0;
    for (const segment of tokenizeMathForDisplay(text)) {
      const start = offset;
      offset += segment.type === "text" ? segment.value.length : segment.raw.length;
      positioned.push({ segment, start, end: offset });
    }
    return positioned;
  }, [text]);
  return <>{segments.map(({ segment, start, end }, index) => {
    const edit = onEditError ? () => onEditError(start, end) : undefined;
    if (segment.type === "text") return <span className="math-prose" key={`text-${index}`}>{segment.value}</span>;
    if (segment.type === "invalid-math") return <span key={`invalid-${index}`} className="math-fragment--invalid" role="status"><code>{segment.raw}</code><small>수식 형식 확인 필요</small>{edit && <Button type="button" size="compact" onClick={edit}>수식 수정</Button>}</span>;
    return <MathFragment key={`${segment.raw}-${index}`} segment={segment} onEditError={edit} />;
  })}</>;
});
export default MathText;

export function renderMathInNodes(nodes: ReactNode[]): ReactNode[] {
  return nodes.flatMap((node, index) => {
    if (typeof node === "string") return <MathText key={`math-text-${index}`} text={node} />;
    if (isValidElement<{ children?: ReactNode }>(node) && node.props.children !== undefined) {
      const children = Array.isArray(node.props.children) ? node.props.children : [node.props.children];
      return cloneElement(node, undefined, renderMathInNodes(children));
    }
    return node;
  });
}
