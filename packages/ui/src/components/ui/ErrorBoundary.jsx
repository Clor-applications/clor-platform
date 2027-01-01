import React from 'react';
import PageRecovery from './PageRecovery';
import { isStaleRelease } from './releaseError';

const initial = { failed: false, error: null };

export default class ErrorBoundary extends React.Component {
  state = initial;

  static getDerivedStateFromError(error) {
    return { failed: true, error };
  }

  recover = () => this.setState(initial);

  componentDidCatch(error, info) {
    // A root failure unmounts the router. Restore it on same-document Back.
    if (!this.props.embedded) window.addEventListener('popstate', this.recover);
    if (import.meta.env.DEV) console.error(error, info.componentStack);
  }

  componentWillUnmount() {
    window.removeEventListener('popstate', this.recover);
  }

  componentDidUpdate(previous, state) {
    if (state.failed && !this.state.failed) window.removeEventListener('popstate', this.recover);
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState(initial);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { error } = this.state;
    const panel = (
      <PageRecovery error={error} stale={isStaleRelease(error)}
        action={this.props.action} onRetry={this.recover} />
    );
    return this.props.embedded ? panel : (
      <main className="ui-min-h-viewport flex items-center justify-center ui-sunken p-6">{panel}</main>
    );
  }
}
