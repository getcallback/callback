type Native = { postMessage(message: { do: string } & Record<string, unknown>): Promise<unknown> };
declare global { interface Window { webkit?: { messageHandlers?: { callback?: Native } } } }

/** Callback's own window on a Mac, which listens in desktop/PageWindow.swift. Undefined in a browser, also when only its user agent says so. */
export const native = () => window.webkit?.messageHandlers?.callback;

/** Tell the window something. In a browser nobody hears it. */
export const tell = (what: string, more: Record<string, unknown> = {}) => void native()?.postMessage({ do: what, ...more }).catch(() => {});

/** Ask one question with one way on, as a sheet of the window on a Mac. Null elsewhere: there the page asks it in its place. */
export const ask = (question: { title: string; text?: string; /** What the button says. */ yes: string; danger?: boolean }): Promise<boolean> | null =>
  native()?.postMessage({ do: "ask", ...question }).then((yes) => yes === true, () => false) ?? null;
