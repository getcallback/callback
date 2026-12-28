/** Whether this puts another page of ours in place of the one they are on. Links of ours change the page without that, so it only happens when the app did not answer, or for a file. @param {any} event a `navigate` event @param {string} origin */
export const loadsOver = ({ cancelable, navigationType, hashChange, formData, destination }, origin) =>
  cancelable && /^(?:push|replace)$/.test(navigationType) && !hashChange && !formData && !destination.sameDocument && new URL(destination.url).origin === origin;

/**
 * A link pressed after Callback has stopped would leave them with the error page of their browser. So a page that has to load anew waits until the app has answered, and when it does not, this page stays.
 * @param {{ answers: () => Promise<unknown>, gone: () => void, go: (url: string) => void, origin: string }} how @returns {(event: any) => void}
 */
export function stay({ answers, gone, go, origin }) {
  let sure = false;
  return (event) => {
    if (sure) return void (sure = false);
    if (!loadsOver(event, origin)) return;
    event.preventDefault();
    answers().then(() => { sure = true; go(event.destination.url); }, gone);
  };
}
