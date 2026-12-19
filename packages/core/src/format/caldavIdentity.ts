const LOOPBACK_HOST = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;

/**
 * Whether connecting to `typed` sends the app password unencrypted over a network: the client
 * sends it as Basic auth on the first request, so plain `http://` to any host but this machine
 * puts it on the wire in the clear. A bare host connects over https, as the backend reads it.
 */
export function caldavSendsPasswordInClear(typed: string): boolean {
  const trimmed = typed.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
    // eslint-disable-next-line pikos/no-silent-catch -- an address that isn't a URL yet can't send a password at all
  } catch {
    return false;
  }

  const isPlainHttp = url.protocol === "http:";
  const isThisMachine = LOOPBACK_HOST.test(url.hostname);

  return isPlainHttp && !isThisMachine;
}
