import { Component, type ReactNode } from 'react';

interface Props {
  title: string;
  retry: string;
  /** Changing it (for example, by opening another view) tries again. */
  resetKey?: string;
  children: ReactNode;
}

/** Keeps the rest of the app usable when one screen fails, instead of an empty window. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidUpdate(previous: Props) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash" role="alert">
        <h2>{this.props.title}</h2>
        <code>{this.state.error.message}</code>
        <button type="button" className="button" onClick={() => this.setState({ error: null })}>
          {this.props.retry}
        </button>
      </div>
    );
  }
}
