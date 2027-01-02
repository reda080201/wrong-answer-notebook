import { Button } from "./Button";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Dialog from "./Dialog";

interface ConfirmOptions {
  errorDetails?: string;
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "default" | "destructive";
}

interface PromptOptions {
  title?: string;
  message: string;
  defaultValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

type Request =
  | { kind: "confirm"; options: ConfirmOptions; resolve: (value: boolean) => void }
  | { kind: "prompt"; options: PromptOptions; resolve: (value: string | null) => void };

interface AppDialogContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  prompt: (options: PromptOptions) => Promise<string | null>;
}

const AppDialogContext = createContext<AppDialogContextValue>({
  confirm: async () => false,
  prompt: async () => null,
});

export function AppDialogProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  const [dialogKey, setDialogKey] = useState(0);
  const pending = useRef<Request[]>([]);
  const [promptValue, setPromptValue] = useState("");
  const promptInputRef = useRef<HTMLInputElement>(null);

  const showRequest = useCallback((next: Request | null) => {
    setPromptValue(next?.kind === "prompt" ? next.options.defaultValue ?? "" : "");
    setRequest(next);
    if (next) setDialogKey(key => key + 1);
  }, []);

  const enqueue = useCallback((next: Request) => {
    pending.current.push(next);
    if (pending.current.length === 1) showRequest(next);
  }, [showRequest]);

  const close = useCallback((value: boolean | string | null) => {
    const current = pending.current[0];
    if (!current || current !== request) return;
    pending.current.shift();
    showRequest(pending.current[0] ?? null);
    if (current.kind === "confirm" && typeof value === "boolean") current.resolve(value);
    if (current.kind === "prompt" && (typeof value === "string" || value === null)) current.resolve(value);
  }, [request, showRequest]);

  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>((resolve) => {
    enqueue({ kind: "confirm", options, resolve });
  }), [enqueue]);

  const prompt = useCallback((options: PromptOptions) => new Promise<string | null>((resolve) => {
    enqueue({ kind: "prompt", options, resolve });
  }), [enqueue]);

  useEffect(() => () => {
    for (const request of pending.current.splice(0)) {
      if (request.kind === "confirm") request.resolve(false);
      else request.resolve(null);
    }
  }, []);

  const value = useMemo(() => ({ confirm, prompt }), [confirm, prompt]);
  const title = request?.options.title ?? (request?.kind === "prompt" ? "입력" : "확인");

  return (
    <AppDialogContext.Provider value={value}>
      {children}
      {request && (
        <Dialog
          key={dialogKey}
          open
          onClose={() => close(request.kind === "confirm" ? false : null)}
          title={title}
          className="app-dialog-card"
          backdropClassName="modal-backdrop app-dialog-backdrop"
          size="sm"
          initialFocusRef={request.kind === "prompt" ? promptInputRef : undefined}
          footer={(
            <>
              {!(request.kind === "confirm" && request.options.errorDetails) && <Button data-dialog-initial-focus={request.kind === "confirm" || undefined} onClick={() => close(request.kind === "confirm" ? false : null)}>
                {request.options.cancelLabel ?? "취소"}
              </Button>}
              <Button data-dialog-initial-focus={request.kind === "confirm" && request.options.errorDetails ? true : undefined} variant={request.kind === "confirm" && request.options.variant === "destructive" ? "danger" : "primary"} onClick={() => close(request.kind === "confirm" ? true : promptValue)}>
                {request.options.confirmLabel ?? "확인"}
              </Button>
            </>
          )}
        >
          <p>{request.options.message}</p>
          {request.kind === "confirm" && request.options.errorDetails && (
            <details><summary>오류 상세 보기</summary><p style={{ overflowWrap: "anywhere" }}>{request.options.errorDetails}</p></details>
          )}
          {request.kind === "prompt" && (
            <input
              ref={promptInputRef}
              aria-label={title}
              autoFocus
              value={promptValue}
              onChange={(event) => setPromptValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); close(promptValue); }
              }}
            />
          )}
        </Dialog>
      )}
    </AppDialogContext.Provider>
  );
}

export function useAppDialog() {
  return useContext(AppDialogContext);
}
