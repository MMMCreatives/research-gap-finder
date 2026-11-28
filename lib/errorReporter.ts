/**
 * Where unexpected server errors go. Nothing is registered by default, so reportError does nothing;
 * call setErrorReporter (for example with Sentry) to send errors somewhere. The reporter lives on
 * globalThis so every bundled copy of this module sees the same one.
 */
export type ErrorContext = Record<string, string | number | undefined>;
type Reporter = (error: unknown, context?: ErrorContext) => void;

const KEY = Symbol.for('researchgapfinder.errorReporter');
type Holder = { [KEY]?: Reporter };

export function setErrorReporter(reporter: Reporter): void {
  (globalThis as Holder)[KEY] = reporter;
}

export function reportError(error: unknown, context?: ErrorContext): void {
  try {
    (globalThis as Holder)[KEY]?.(error, context);
  } catch {
    // Reporting must never turn into a second failure.
  }
}
