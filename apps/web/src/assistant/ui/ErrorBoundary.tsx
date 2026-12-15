// Catches a render failure inside the assistant, so it cannot take the CAD workspace down with it. The fallback is
// given a reset function, which clears the failure and renders the children again.

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback: (error: Error, reset: () => void) => ReactNode;
  /** Called with the error, for the console. It must not throw. */
  onError?: (error: Error) => void;
}

interface State {
  error: Error | undefined;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: undefined };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    try {
      this.props.onError?.(error);
    } catch {
      // A failing logger must not add a second failure.
    }
  }

  private reset = (): void => {
    this.setState({ error: undefined });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (error) return this.props.fallback(error, this.reset);
    return this.props.children;
  }
}
