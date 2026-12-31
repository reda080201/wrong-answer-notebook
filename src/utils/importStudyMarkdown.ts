export function parseMarkdownSections(input: string) {
  const sections = new Map<string, string[]>();
  let current = "question";

  for (const line of input.split(/\r?\n/)) {
    const heading = line.match(/^\s{0,3}#{1,4}\s*(문제|문항|본문|시험지|중요\s*포인트|중요|메모|답안지|답안|정답|해설)\s*$/i);
    if (heading) {
      current = normalizeHeading(heading[1]);
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (!sections.has(current)) sections.set(current, []);
    sections.get(current)?.push(line);
  }

  const question = sectionText(sections, "question");
  const memo = sectionText(sections, "memo");
  const importantNotes = sectionText(sections, "importantNotes");
  const answerKey = parseMarkdownAnswerKey(sectionText(sections, "answerKey"));
  return { question, memo, importantNotes, answerKey };
}

function normalizeHeading(heading: string): string {
  const compact = heading.replace(/\s+/g, "");
  if (compact.includes("중요")) return "importantNotes";
  if (compact.includes("메모")) return "memo";
  if (compact.includes("답안") || compact.includes("정답") || compact.includes("해설")) return "answerKey";
  return "question";
}

function sectionText(sections: Map<string, string[]>, key: string): string {
  return (sections.get(key) ?? []).join("\n").trim();
}

function parseMarkdownAnswerKey(text: string) {
  const items = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^[-*]\s*/, ""))
    .map((line) => {
      const tableParts = line
        .split("|")
        .map((part) => part.trim())
        .filter(Boolean);
      if (tableParts.length >= 2 && !/^[-:]+$/.test(tableParts.join(""))) {
        return {
          questionNumber: tableParts[0].replace(/^(문제\s*)?/, "").replace(/[.)번]\s*$/, ""),
          answer: tableParts[1],
          explanation: tableParts[2] ?? "",
          importantPoints: tableParts[3] ? [tableParts[3]] : [],
          notes: tableParts[4] ?? "",
        };
      }

      const match = line.match(/^(?:문제\s*)?(\d{1,3}|#\d{1,3})[.)번\s]*[:-]?\s*(.+)$/);
      if (!match) {
        return {
          questionNumber: "",
          answer: "",
          explanation: line,
          importantPoints: [],
        };
      }
      const rest = match[2].trim();
      const [answer, ...explanationParts] = rest.split(/\s+[-–—:]\s+/);
      return {
        questionNumber: match[1].replace(/^#/, ""),
        answer: answer.trim(),
        explanation: explanationParts.join(" - ").trim(),
        importantPoints: [],
      };
    });

  return items;
}
