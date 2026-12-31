/** Keep the clipboard request in the original press, including Safari's async link case. */
export async function copyText(value: string | Promise<string>): Promise<void> {
  const pending = Promise.resolve(value);
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': pending.then(text => new Blob([text], { type: 'text/plain' })),
      })]);
      return;
    } catch {
      // Some browsers support only plain text.
    }
  }
  const text = await pending;
  await navigator.clipboard.writeText(text);
}
