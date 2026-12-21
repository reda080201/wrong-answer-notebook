import { MessageCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { listenForStudyAiOpen } from "./StudyAiButton";
import type StudyAiChat from "./StudyAiChat";
import "./StudyAiLauncher.css";

type ChatComponent = typeof StudyAiChat;

export default function StudyAiLauncher(props: Omit<ComponentProps<ChatComponent>, "initialOpener">) {
  const pending = useRef(false);
  const opener = useRef<HTMLButtonElement>(null);
  const [loaded, setLoaded] = useState<{ Chat: ChatComponent; opener: HTMLButtonElement } | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");

  const openChat = useCallback((button: HTMLButtonElement) => {
    opener.current = button;
    if (pending.current) return;
    pending.current = true;
    setStatus("loading");
    void import("./StudyAiChat").then(({ default: Component }) => {
      setLoaded({ Chat: Component, opener: opener.current ?? button });
    }).catch(() => {
      pending.current = false;
      setStatus("error");
    });
  }, []);

  useEffect(() => {
    if (!loaded) return listenForStudyAiOpen(openChat);
  }, [loaded, openChat]);

  if (loaded) return <loaded.Chat {...props} initialOpener={loaded.opener} />;
  return createPortal(<>
    <button
      type="button"
      className="study-ai-launcher"
      aria-label="AI 학습 대화 열기"
      aria-expanded={false}
      aria-busy={status === "loading"}
      onClick={event => openChat(event.currentTarget)}
    >
      <MessageCircle size={18} aria-hidden="true" />
      {status === "loading" ? "AI 대화 여는 중…" : "AI 대화"}
    </button>
    {status === "error" && <p className="study-ai-launch-error" role="alert">AI 대화를 열지 못했습니다. 버튼을 눌러 다시 시도해 주세요.</p>}
  </>, document.body);
}
