import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
  isFirestoreAssertion: boolean;
}

const ASSERTION_RELOAD_KEY = 'boss_fs_assertion_reload_ts';

function isFirestoreInternalAssertion(message: string): boolean {
  return /INTERNAL ASSERTION FAILED|ID:\s*ca9|ID:\s*b815/i.test(message || '');
}

function clearCorruptedFirestoreIndexedDb(): void {
  try {
    if (typeof window === 'undefined' || !('indexedDB' in window)) return;
    const idbFactory = window.indexedDB as IDBFactory & {
      databases?: () => Promise<Array<{ name?: string }>>;
    };
    if (typeof idbFactory.databases === 'function') {
      void idbFactory
        .databases()
        .then((dbs) => {
          dbs.forEach((d) => {
            if (d?.name && d.name.toLowerCase().includes('firestore')) {
              try {
                idbFactory.deleteDatabase(d.name);
              } catch {
                // ignore
              }
            }
          });
        })
        .catch(() => {});
    }
  } catch {
    // ignore IndexedDB cleanup failure
  }
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    errorMessage: '',
    isFirestoreAssertion: false,
  };

  public static getDerivedStateFromError(error: Error): State {
    const msg = error?.message || 'An unexpected error occurred.';
    return {
      hasError: true,
      errorMessage: msg,
      isFirestoreAssertion: isFirestoreInternalAssertion(msg),
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('ErrorBoundary caught error:', error, errorInfo);
    if (isFirestoreInternalAssertion(error?.message || '')) {
      clearCorruptedFirestoreIndexedDb();
      // Auto-recover once with a full page reload (Firestore internal queue cannot recover via React setState)
      try {
        const lastTs = Number(window.sessionStorage.getItem(ASSERTION_RELOAD_KEY) || 0) || 0;
        if (Date.now() - lastTs > 20_000) {
          window.sessionStorage.setItem(ASSERTION_RELOAD_KEY, String(Date.now()));
          window.setTimeout(() => {
            window.location.reload();
          }, 250);
        }
      } catch {
        // ignore storage errors
      }
    }
  }

  private handleReset = (): void => {
    if (this.state.isFirestoreAssertion) {
      clearCorruptedFirestoreIndexedDb();
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, errorMessage: '', isFirestoreAssertion: false });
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
              <h2 className="text-lg font-extrabold text-white">
                {this.state.isFirestoreAssertion ? 'Connection Refresh Zaroori Hai' : 'Application Notice'}
              </h2>
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              {this.state.isFirestoreAssertion
                ? 'Live database connection temporarily reset ho gaya hai. Neeche button dabayein taake app foran fresh reload ho jaye.'
                : typeof parsedDetails?.error === 'string' && parsedDetails.error
                  ? `Cloud operation (${typeof parsedDetails.operationType === 'string' ? parsedDetails.operationType : 'request'} on ${typeof parsedDetails.path === 'string' ? parsedDetails.path : 'database'}) returned: ${parsedDetails.error}`
                  : this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={this.handleReset}
              className="w-full py-3 rounded-xl bg-emerald-400 text-[#020617] font-extrabold text-sm flex items-center justify-center gap-2 hover:bg-emerald-300 transition cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              {this.state.isFirestoreAssertion ? 'Reload App' : 'Reload View'}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
