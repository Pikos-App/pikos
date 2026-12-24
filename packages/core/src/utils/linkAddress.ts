/** A typed link address as stored: trimmed, and given https:// unless it already names http(s) or mailto. */
export function withLinkScheme(address: string): string {
  const trimmed = address.trim();
  if (!trimmed) return trimmed;

  const hasScheme = /^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed);
  if (hasScheme) return trimmed;

  return `https://${trimmed}`;
}
