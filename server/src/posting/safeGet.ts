// GET a URL from the open internet only. Every hop (including redirects) must resolve to a public
// address, checked inside the socket's own DNS lookup so a rebinding DNS answer can't slip past.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

export class FetchError extends Error {
  constructor(public reason: 'blocked_address' | 'bad_url' | 'timeout' | 'too_large' | 'http_status' | 'network', message: string, public status?: number) {
    super(message);
  }
}

export interface GetResult { url: string; status: number; contentType: string; body: string }

const blocked = new net.BlockList();
for (const [net4, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net4, prefix, 'ipv4');
for (const [net6, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['2001:db8::', 32]] as const) blocked.addSubnet(net6, prefix, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return isPublicAddress(mapped);
  const family = net.isIP(ip);
  if (!family) return false;
  return !blocked.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;
const publicLookup = (hostname: string, options: dns.LookupOptions, cb: LookupCb) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err, '');
    const list = addrs as dns.LookupAddress[];
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) {
      return cb(Object.assign(new Error(`${hostname} resolves to a non-public address`), { code: 'EBLOCKED' }), '');
    }
    if (options.all) cb(null, list);
    else cb(null, list[0].address, list[0].family);
  });
};

export interface GetOptions { timeoutMs?: number; maxBytes?: number; maxRedirects?: number; accept?: string }

export async function safeGet(rawUrl: string, opts: GetOptions = {}): Promise<GetResult> {
  const { timeoutMs = 8000, maxBytes = 3_000_000, maxRedirects = 4, accept = 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5' } = opts;
  const signal = AbortSignal.timeout(timeoutMs);
  let url = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const u = checkUrl(url);
    const res = await once(u, accept, maxBytes, signal);
    if (res.status >= 300 && res.status < 400 && res.location) {
      url = new URL(res.location, u).toString();
      continue;
    }
    if (res.status >= 400) throw new FetchError('http_status', `HTTP ${res.status}`, res.status);
    return { url: u.toString(), status: res.status, contentType: res.contentType, body: res.body };
  }
  throw new FetchError('network', 'Too many redirects.');
}

function checkUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new FetchError('bad_url', 'Not a valid URL.'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new FetchError('bad_url', 'Only http and https links are supported.');
  if (u.username || u.password) throw new FetchError('bad_url', 'Links with a username or password are not supported.');
  if (u.port && u.port !== '80' && u.port !== '443') throw new FetchError('bad_url', 'Links with a custom port are not supported.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  // net.connect skips the DNS lookup for IP literals, so check those here.
  if (net.isIP(host) && !isPublicAddress(host)) throw new FetchError('blocked_address', 'That address is not on the public internet.');
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new FetchError('blocked_address', 'That address is not on the public internet.');
  return u;
}

function once(u: URL, accept: string, maxBytes: number, signal: AbortSignal): Promise<{ status: number; location?: string; contentType: string; body: string }> {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, {
      method: 'GET',
      signal,
      lookup: publicLookup as unknown as typeof dns.lookup,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; ResumeLens posting reader)', accept, 'accept-encoding': 'identity', 'accept-language': 'en' },
    }, (res) => {
      const status = res.statusCode ?? 0;
      const contentType = String(res.headers['content-type'] ?? '');
      if (status >= 300 && status < 400) {
        res.resume();
        return resolve({ status, location: res.headers.location, contentType, body: '' });
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > maxBytes) { req.destroy(new FetchError('too_large', 'The page is too large.')); return; }
        chunks.push(c);
      });
      res.on('end', () => {
        const charset = /charset=([^;]+)/i.exec(contentType)?.[1]?.trim().toLowerCase();
        const enc: BufferEncoding = charset === 'iso-8859-1' || charset === 'latin1' || charset === 'windows-1252' ? 'latin1' : 'utf8';
        resolve({ status, contentType, body: Buffer.concat(chunks).toString(enc) });
      });
      res.on('error', reject);
    });
    req.on('error', (e: NodeJS.ErrnoException) => {
      if (e instanceof FetchError) return reject(e);
      if (signal.aborted) return reject(new FetchError('timeout', 'The site took too long to respond.'));
      if (e.code === 'EBLOCKED') return reject(new FetchError('blocked_address', 'That address is not on the public internet.'));
      reject(new FetchError('network', 'Could not reach the site.'));
    });
    req.end();
  });
}
