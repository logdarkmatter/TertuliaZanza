import { Component, createRef } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import './error.css';

type ErrorBoundaryProps = {
  children: ReactNode;
  /** Uses the full viewport when the boundary wraps the whole application. */
  page?: boolean;
};

type ErrorBoundaryState = { error: Error | null };

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };
  private heading = createRef<HTMLHeadingElement>();

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Erro inesperado na Tertúlia Zanza', error, info.componentStack);
    this.heading.current?.focus();
  }

  private retry = () => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className={`app-error${this.props.page ? ' app-error--page' : ''}`} role="alert">
        <div className="app-error__card">
          <span className="app-error__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
          <p className="app-error__eyebrow">Algo correu mal</p>
          <h1 ref={this.heading} tabIndex={-1}>Não foi possível mostrar esta página.</h1>
          <p>Podes tentar outra vez. Se o problema continuar, recarrega a página ou volta mais tarde.</p>
          <div className="app-error__actions">
            <button className="button button--primary" type="button" onClick={this.retry}>
              <RotateCcw size={16} aria-hidden="true" /> Tentar novamente
            </button>
            <button className="button button--quiet" type="button" onClick={() => window.location.reload()}>
              Recarregar a página
            </button>
            <a className="button button--quiet" href="#/">Voltar ao início</a>
          </div>
          {import.meta.env.DEV && <pre className="app-error__detail">{error.message}</pre>}
        </div>
      </div>
    );
  }
}
