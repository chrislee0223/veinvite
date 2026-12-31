/** The composer appends its optional separate URL after the supplied text. */
export function xIntentText(intentUrl: string | null | undefined): string {
  if (!intentUrl) return '';
  try {
    const params = new URL(intentUrl).searchParams;
    const text = params.get('text') ?? '';
    const url = params.get('url') ?? '';
    return text && url ? text + ' ' + url : text || url;
  } catch {
    return '';
  }
}
