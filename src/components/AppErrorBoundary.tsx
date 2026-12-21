import { Button } from "../shared/ui/Button";
import "./AppErrorBoundary.css";
import { Component, type ErrorInfo, type ReactNode } from "react";

type AppErrorBoundaryProps = {
  children: ReactNode;
};

type AppErrorBoundaryState = {
  error: Error | null;
};

export default class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error("AppErrorBoundary:", error, errorInfo.componentStack);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  render() {
    const { error } = this.state;

    if (error) {
      return (
        <main className="app-error-screen">
          <section className="app-error-card" aria-labelledby="app-error-title">
            <div role="alert">
              <h1 id="app-error-title">문제가 발생했습니다</h1>
              <p>화면을 불러오는 중 오류가 발생했습니다. 아래 내용을 확인한 뒤 새로고침해 주세요.</p>
              <p className="app-error-detail">{error.message || "알 수 없는 오류"}</p>
            </div>
            <Button variant="primary" onClick={this.handleReload}>새로고침</Button>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}
