import "server-only";
// Outbound requests to URLs that users give us (watchtower webhooks). Only https on port 443 to a host that resolves
// to public addresses: no loopback, private, link-local, CGNAT, multicast or reserved ranges, so a webhook cannot be
// pointed at the server's own network. The check runs again inside the socket's DNS lookup, so a name that changes
// its answer after the first check (DNS rebinding) is still refused. Redirects are never followed.
import { lookup as dnsLookup } from "node:dns";
import { lookup as dnsLookupAsync } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

const v4Reserved = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  v4Reserved.addSubnet(net, prefix, "ipv4");

// IPv6: only global unicast (2000::/3), minus the special ranges inside it. Everything else, including IPv4-mapped
// (::ffff:0:0/96), loopback, unique-local (fc00::/7) and link-local (fe80::/10), falls outside 2000::/3.
const v6Global = new BlockList();
v6Global.addSubnet("2000::", 3, "ipv6");
const v6Reserved = new BlockList();
for (const [net, prefix] of [
  ["2001::", 23], // IETF protocol assignments, incl. Teredo
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4, embeds an IPv4 address
  ["3fff::", 20], // documentation
] as const)
  v6Reserved.addSubnet(net, prefix, "ipv6");

export function isPublicIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !v4Reserved.check(ip, "ipv4");
  if (family === 6) return v6Global.check(ip, "ipv6") && !v6Reserved.check(ip, "ipv6");
  return false;
}

const LOCAL_SUFFIX = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|private|arpa)$/i;

/** Syntax checks only (no DNS). Returns the parsed URL or a reason. */
export function parseWebhookUrl(raw: string): { ok: true; url: URL } | { ok: false; error: string } {
  if (raw.length > 500) return { ok: false, error: "The webhook URL is too long (500 characters at most)." };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "The webhook URL is not a valid URL." };
  }
  if (url.protocol !== "https:") return { ok: false, error: "The webhook URL must start with https://." };
  if (url.username || url.password) return { ok: false, error: "Leave the user name and password out of the webhook URL." };
  if (url.port && url.port !== "443") return { ok: false, error: "The webhook URL must use the standard https port (443)." };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (!isPublicIp(host)) return { ok: false, error: "The webhook URL points at a private or reserved address." };
  } else if (!host.includes(".") || LOCAL_SUFFIX.test(host)) {
    return { ok: false, error: "The webhook URL must name a public host." };
  }
  url.hash = "";
  return { ok: true, url };
}

/** Resolves the host now and refuses private answers. Null when the host is fine. */
export async function checkWebhookHost(url: URL): Promise<string | null> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return isPublicIp(host) ? null : "The webhook URL points at a private or reserved address.";
  try {
    const answers = await dnsLookupAsync(host, { all: true, verbatim: true });
    if (answers.length === 0) return "The webhook host name does not resolve.";
    if (answers.some((a) => !isPublicIp(a.address))) return "The webhook host name resolves to a private or reserved address.";
    return null;
  } catch {
    return "The webhook host name does not resolve.";
  }
}

// DNS lookup for the socket itself: the address we connect to is the address we checked.
const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 4);
    const list = addresses as { address: string; family: number }[];
    if (list.length === 0 || list.some((a) => !isPublicIp(a.address))) {
      const e = Object.assign(new Error(`${hostname} resolves to a private or reserved address`), { code: "EPRIVATEADDR" });
      return callback(e, "", 4);
    }
    if (options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

export type PostResult = { status: number; body: string };

/** POSTs a body and resolves with the status and the first 2 KB of the answer. Never follows redirects. */
export function postPublic(url: URL, body: string, headers: Record<string, string>, timeoutMs = 8000): Promise<PostResult> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:") return Promise.reject(new Error("only https is allowed"));
  // A literal IP skips the lookup hook, so check it here.
  if (isIP(host) && !isPublicIp(host)) return Promise.reject(new Error("private or reserved address"));
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      // agent: false = a new connection per send, so every send runs the checked lookup (no pooled socket is reused).
      { method: "POST", headers: { ...headers, "content-length": String(Buffer.byteLength(body)) }, lookup: publicOnlyLookup, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const done = () => {
          clearTimeout(timer);
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8").slice(0, 2048) });
        };
        res.on("data", (c: Buffer) => {
          if (size < 2048) chunks.push(c);
          size += c.length;
          if (size >= 2048) {
            res.destroy();
            done();
          }
        });
        res.on("end", done);
        res.on("error", () => done());
      },
    );
    const timer = setTimeout(() => req.destroy(new Error(`no answer within ${timeoutMs / 1000} s`)), timeoutMs);
    req.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    req.end(body);
  });
}
