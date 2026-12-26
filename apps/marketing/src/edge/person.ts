import { differenceInWeeks, parseISO } from "date-fns";

const AUTOMATED = /bot|crawl|spider|slurp|preview|fetch|scan|headless|compatible/i;

/**
 * Chrome ships a major version every four weeks and updates itself, so one more than a year
 * behind is almost always a script with a pinned user agent. The current version is reckoned
 * from a known release, not the day's traffic, which scripts can outnumber.
 */
const CHROME_RELEASE = { major: 141, on: "2025-09-30" };
const CHROME_YEAR_BEHIND = 12;
/** Safari before 15 means a device too old for any current OS, and it is a common scanner default. */
const SAFARI_OLDEST = 15;

/**
 * Networks that rent out servers, by autonomous system number. A user agent is whatever the client
 * says it is, and crawlers send a current Chrome. Where a request comes from is the one thing it
 * cannot claim.
 *
 * Only the clouds and server hosts scrapers and CI run on. The carriers consumer VPNs exit through
 * (M247, Datacamp) and iCloud Private Relay's egress (Akamai, Cloudflare, Fastly) are left off:
 * Pikos's audience uses them, and dropping them would drop people. The cost of the list as it stands
 * is someone browsing through a VPN they run on a rented server.
 */
const HOSTING = new Set([
  8075, // Microsoft, which GitHub's Actions runners share
  12876, // Scaleway
  14061, // DigitalOcean
  14618, // Amazon
  15169, // Google
  16276, // OVH
  16509, // Amazon
  20473, // Vultr
  24940, // Hetzner
  31898, // Oracle Cloud
  36459, // GitHub
  45102, // Alibaba Cloud
  51167, // Contabo
  63949, // Akamai Linode
  132203, // Tencent Cloud
  136907, // Huawei Cloud
  396982, // Google Cloud
]);

/** What Cloudflare tells a Pages Function about where a request came from. Absent outside Cloudflare. */
export type EdgeRequest = Request & { cf?: { asn?: number } };

export function isPerson(request: EdgeRequest, now: Date): boolean {
  return isCurrentBrowser(request.headers.get("user-agent") ?? "", now) && !isHosted(request);
}

function isHosted(request: EdgeRequest): boolean {
  const asn = request.cf?.asn;
  return asn !== undefined && HOSTING.has(asn);
}

function isCurrentBrowser(agent: string, now: Date): boolean {
  if (!agent.startsWith("Mozilla/") || AUTOMATED.test(agent)) return false;

  const chrome = /Chrome\/(\d+)/.exec(agent);
  if (chrome) {
    const weeks = differenceInWeeks(now, parseISO(CHROME_RELEASE.on));
    const current = CHROME_RELEASE.major + Math.floor(weeks / 4);
    return Number(chrome[1]) >= current - CHROME_YEAR_BEHIND;
  }

  const safari = /Version\/(\d+)\S* (?:Mobile\/\S+ )?Safari/.exec(agent);
  return !safari || Number(safari[1]) >= SAFARI_OLDEST;
}
