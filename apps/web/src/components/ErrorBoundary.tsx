import { Component } from 'react';
import type { ReactNode } from 'react';
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <main className="fatal-error">
          <h1>Let’s try that again.</h1>
          <p>Something unexpected happened. Your saved plans are still there.</p>
          <button className="button button-primary" onClick={() => window.location.reload()}>
            Reload the planner
          </button>
        </main>
      );
    return this.props.children;
  }
}
