import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('ErrorBoundary caught error:', error, errorInfo);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  public render(): ReactNode {
    if (this.state.hasError) {
      let parsedDetails: { error?: string; operationType?: string; path?: string } | null = null;
      try {
        if (this.state.errorMessage.trim().startsWith('{')) {
          parsedDetails = JSON.parse(this.state.errorMessage);
        }
      } catch {
        parsedDetails = null;
      }

      return (
        <div className="min-h-screen bg-[#020617] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#0F172A] border border-red-400/50 p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-red-400">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="text-lg font-extrabold text-white">Application Notice</h2>
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              {typeof parsedDetails?.error === 'string' && parsedDetails.error
                ? `Cloud operation (${typeof parsedDetails.operationType === 'string' ? parsedDetails.operationType : 'request'} on ${typeof parsedDetails.path === 'string' ? parsedDetails.path : 'database'}) returned: ${parsedDetails.error}`
                : this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={this.handleReset}
              className="w-full py-3 rounded-xl bg-emerald-400 text-[#020617] font-extrabold text-sm flex items-center justify-center gap-2 hover:bg-emerald-300 transition cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Reload View
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
