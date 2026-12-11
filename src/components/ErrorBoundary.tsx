import React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  componentStack: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, componentStack: '' };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.setState({ componentStack: info.componentStack || '' });
    console.error('Falha de renderização:', error, info);
  }

  private handleCopy = async (): Promise<void> => {
    const text = [
      this.state.error?.stack || String(this.state.error),
      this.state.componentStack,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // clipboard may be unavailable; the details stay visible on screen
    }
  };

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children;

    return (
      <div className="h-full w-full flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-6">
        <div className="max-w-2xl w-full border border-red-200 dark:border-red-900 rounded-lg bg-white dark:bg-slate-900 p-5 space-y-3">
          <h1 className="font-display font-bold text-base text-red-700 dark:text-red-400">
            A interface encontrou um erro
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            O trabalho aberto pode não ter sido perdido: recarregue a janela para continuar.
          </p>
          <pre className="max-h-48 overflow-auto text-xs font-mono whitespace-pre-wrap bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded p-3">
            {this.state.error.message}
            {this.state.componentStack}
          </pre>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3 py-1.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
            >
              Recarregar
            </button>
            <button
              type="button"
              onClick={this.handleCopy}
              className="px-3 py-1.5 text-sm font-semibold border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Copiar detalhes
            </button>
          </div>
        </div>
      </div>
    );
  }
}
