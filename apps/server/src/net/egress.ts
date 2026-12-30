import dns from "node:dns";
import net, { BlockList, isIP } from "node:net";

interface Rule {
  port: number | "*";
  matches(host: string): boolean;
}

/** Link-local addresses hold cloud metadata services, and are refused even if listed. */
const linkLocal = new BlockList();
linkLocal.addSubnet("169.254.0.0", 16, "ipv4");
linkLocal.addSubnet("fe80::", 10, "ipv6");
linkLocal.addAddress("fd00:ec2::254", "ipv6");

const family = (address: string) => (isIP(address) === 6 ? "ipv6" : "ipv4");
const normalize = (host: string) =>
  host
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1")
    .replace(/\.$/, "");
const isLinkLocal = (address: string) => linkLocal.check(address, family(address));

/**
 * One entry is `host:port`, where host is a name, `*.domain` for any subdomain, an address or a
 * CIDR range (IPv6 in brackets), and port may be `*`.
 */
function parseRule(entry: string): Rule {
  const match = /^(\[[^\]]+\]|[^:[\]]+):(\d{1,5}|\*)$/.exec(entry.trim());
  const port = match?.[2] === "*" ? "*" : Number(match?.[2]);
  if (!match || (port !== "*" && (port < 1 || port > 65535))) {
    throw new Error(`"${entry}" is not host:port`);
  }
  const host = normalize(match[1]!);
  const [address = "", bits] = host.split("/");
  if (isIP(address)) {
    const list = new BlockList();
    if (bits === undefined) list.addAddress(address, family(address));
    else list.addSubnet(address, Number(bits), family(address));
    return { port, matches: (h) => Boolean(isIP(h)) && list.check(h, family(h)) };
  }
  if (!/^(\*\.)?[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(host)) {
    throw new Error(`"${entry}" is not host:port`);
  }
  if (host.startsWith("*.")) {
    const suffix = host.slice(1);
    return { port, matches: (h) => !isIP(h) && h.endsWith(suffix) };
  }
  return { port, matches: (h) => h === host };
}

export class EgressPolicy {
  private readonly rules: Rule[];

  constructor(entries: string[]) {
    this.rules = entries.map(parseRule);
  }

  allows(host: string, port: number): boolean {
    const name = normalize(host);
    if (isIP(name) && isLinkLocal(name)) return false;
    return this.rules.some((r) => (r.port === "*" || r.port === port) && r.matches(name));
  }

  allowsUrl(value: string): boolean {
    const url = new URL(value);
    return this.allows(url.hostname, Number(url.port || (url.protocol === "http:" ? 80 : 443)));
  }
}

export class OutboundBlockedError extends Error {
  readonly code = "EOUTBOUNDBLOCKED";

  constructor(target: string) {
    super(`Outbound connection to ${target} is not in OUTBOUND_ALLOWED_HOSTS`);
  }
}

type Lookup = typeof dns.lookup;

/** An allowed name must still not resolve to a metadata address. */
function guardedLookup(lookup: Lookup): Lookup {
  return ((
    hostname: string,
    options: dns.LookupOptions,
    callback: (...args: unknown[]) => void,
  ) => {
    lookup(hostname, options, (error, address, type) => {
      const found = Array.isArray(address) ? address.map((a) => a.address) : [address];
      if (!error && found.some((a) => a && isLinkLocal(a))) {
        callback(new OutboundBlockedError(`${hostname} (a link-local address)`));
      } else {
        callback(error, address, type);
      }
    });
  }) as Lookup;
}

interface ConnectOptions {
  host?: string;
  port?: number | string;
  path?: string;
  lookup?: Lookup;
}

/**
 * Applies the policy to every TCP connection the process opens. HTTP, TLS, WebSocket, mail and the
 * messaging libraries all end up in `Socket.connect`, so none of them can go around it. Returns a
 * function that removes the guard.
 */
export function guardOutbound(policy: EgressPolicy, onBlocked: (target: string) => void) {
  const original = net.Socket.prototype.connect;
  const guarded = function (this: net.Socket, ...args: unknown[]) {
    // net.connect passes its arguments already normalised, as an array.
    const list = Array.isArray(args[0]) ? (args[0] as unknown[]) : args;
    let options: ConnectOptions;
    if (typeof list[0] === "object" && list[0] !== null) {
      options = list[0] as ConnectOptions;
    } else if (typeof list[0] === "string" && !/^\d+$/.test(list[0])) {
      options = { path: list[0] };
    } else {
      const host = typeof list[1] === "string" ? list[1] : undefined;
      options = { port: list[0] as number, host };
    }
    // Unix sockets stay on this machine.
    if (options.path === undefined) {
      const host = options.host || "localhost";
      const port = Number(options.port);
      if (!policy.allows(host, port)) {
        const target = `${host}:${port}`;
        onBlocked(target);
        process.nextTick(() => this.destroy(new OutboundBlockedError(target)));
        return this;
      }
      const next = { ...options, lookup: guardedLookup(options.lookup ?? dns.lookup) };
      if (typeof list[0] === "object") list[0] = next;
      else args = [next, ...list.filter((a) => typeof a === "function")];
    }
    return Reflect.apply(original, this, args);
  };
  net.Socket.prototype.connect = guarded as typeof original;
  return () => {
    net.Socket.prototype.connect = original;
  };
}
