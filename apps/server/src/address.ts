// The client's address, for rate limits. X-Forwarded-For is believed only from a configured proxy.
import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';

const plain = (address: string): string => address.replace(/^::ffff:(?=\d+\.)/i, '');

/** An IPv6 user holds a whole /64, so that is what gets limited. */
function limitKey(address: string): string {
  if (isIP(address) !== 6) return address;
  const [head = '', tail] = address.split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? [] : Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0');
  return [...start, ...zeros, ...end]
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':');
}

/** The wider blocks an IPv6 limit key belongs to; none for IPv4. */
export function prefixKeys(key: string): { per56: string; per48: string } | null {
  const [a, b, c, d, ...more] = key.split(':');
  if (d === undefined || more.length > 0) return null;
  return { per56: `${a}:${b}:${c}:${(parseInt(d, 16) >> 8).toString(16)}/56`, per48: `${a}:${b}:${c}/48` };
}

/**
 * `proxies` are addresses or CIDR ranges, already validated. `onUntrusted` hears of a forwarded
 * address from anyone else, which usually means the proxy is not listed.
 */
export function addressReader(
  proxies: readonly string[],
  onUntrusted: (peer: string) => void = () => {},
): (request: IncomingMessage) => string {
  const trusted = new BlockList();
  for (const proxy of proxies) {
    const [address = '', prefix] = proxy.split('/');
    const family = isIP(address) === 6 ? 'ipv6' : 'ipv4';
    if (prefix === undefined) trusted.addAddress(address, family);
    else trusted.addSubnet(address, Number(prefix), family);
  }
  return (request) => {
    const peer = plain(request.socket.remoteAddress ?? '');
    if (isIP(peer) && trusted.check(peer, isIP(peer) === 6 ? 'ipv6' : 'ipv4')) {
      // The last entry is the one our proxy added; earlier ones come from the client.
      const forwarded = plain(String(request.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim());
      if (isIP(forwarded)) return limitKey(forwarded);
    } else if (request.headers['x-forwarded-for'] !== undefined) {
      onUntrusted(peer);
    }
    return limitKey(peer);
  };
}
