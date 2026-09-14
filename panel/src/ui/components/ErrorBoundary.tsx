import { Component, type ComponentType, type ErrorInfo, type ReactNode } from "react";

type Props = {
  children: ReactNode;
  name?: string;
};

type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(this.props.name ?? "ErrorBoundary", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const label = this.props.name ? `${this.props.name} failed` : "This block failed";
    return (
      <div className="err-tile" role="alert">
        <p className="err">{label}</p>
        <p className="mute">{this.state.error.message}</p>
        <button type="button" onClick={() => this.setState({ error: null })}>
          Retry
        </button>
      </div>
    );
  }
}

export function withErrorBoundary<P extends object>(Inner: ComponentType<P>, name: string) {
  function Bounded(props: P) {
    return (
      <ErrorBoundary name={name}>
        <Inner {...props} />
      </ErrorBoundary>
    );
  }
  Bounded.displayName = `Bounded(${name})`;
  return Bounded;
}
