import type { MemoTemplate } from "../../types";

export const builtInMemoTemplates: MemoTemplate[] = [
  {
    id: "builtin-review-memo",
    name: "복습 메모",
    builtIn: true,
    content: "핵심 개념\n- \n\n실수 원인\n- \n\n다시 볼 포인트\n- \n\n다음 복습\n- ",
  },
  {
    id: "builtin-answer-analysis",
    name: "답안 분석",
    builtIn: true,
    content: "정답 근거\n- \n\n헷갈린 보기\n- \n\n암기/공식\n- ",
  },
];
