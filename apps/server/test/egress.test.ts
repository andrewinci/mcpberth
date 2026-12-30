import net from "node:net";
import tls from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { EgressPolicy, guardOutbound } from "../src/net/egress.js";

describe("policy", () => {
  const policy = new EgressPolicy([
    "api.example.com:443",
    "*.icloud.com:443",
    "149.154.160.0/20:443",
    "[2001:b28:f23d::/48]:443",
    "nas.lan:*",
  ]);

  it("matches names, subdomains, ranges and ports exactly", () => {
    for (const [host, port] of [
      ["API.example.com.", 443],
      ["p12-caldav.icloud.com", 443],
      ["a.b.icloud.com", 443],
      ["149.154.167.50", 443],
      ["[2001:b28:f23d::1]", 443],
      ["nas.lan", 22],
    ] as const) {
      expect(policy.allows(host, port), host).toBe(true);
    }
    for (const [host, port] of [
      ["api.example.com", 80],
      ["example.com", 443],
      ["icloud.com", 443],
      ["evilicloud.com", 443],
      ["icloud.com.evil.com", 443],
      ["149.154.176.1", 443],
      ["10.0.0.1", 443],
      ["localhost", 443],
    ] as const) {
      expect(policy.allows(host, port), host).toBe(false);
    }
  });

  it("refuses metadata addresses however they are listed or written", () => {
    const open = new EgressPolicy(["169.254.0.0/16:*", "[::/0]:*", "0.0.0.0/0:*"]);
    expect(open.allows("169.254.169.254", 80)).toBe(false);
    expect(open.allows("[::ffff:a9fe:a9fe]", 80)).toBe(false);
    expect(open.allows("[fd00:ec2::254]", 80)).toBe(false);
  });

  it("rejects entries it does not understand, and allows nothing when empty", () => {
    for (const bad of ["example.com", "http://example.com:80", "a.com:0", "*:443", "a b:1"]) {
      expect(() => new EgressPolicy([bad]), bad).toThrow("host:port");
    }
    expect(new EgressPolicy([]).allows("example.com", 443)).toBe(false);
  });
});

describe("guard", () => {
  let restore = () => {};
  const servers: net.Server[] = [];
  afterEach(() => {
    restore();
    for (const server of servers.splice(0)) server.close();
  });

  async function listen() {
    const server = net.createServer((socket) =>
      socket.end("HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok"),
    );
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (server.address() as net.AddressInfo).port;
  }

  const failure = (socket: net.Socket) =>
    new Promise<string>((resolve) => {
      socket.on("error", (error) => resolve(error.message));
      socket.on("connect", () => resolve("connected"));
    });

  it("covers every way of opening a connection", async () => {
    const port = await listen();
    const blocked: string[] = [];
    restore = guardOutbound(new EgressPolicy([]), (target) => blocked.push(target));

    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
    expect(await failure(net.connect(port, "127.0.0.1"))).toContain("OUTBOUND_ALLOWED_HOSTS");
    expect(await failure(new net.Socket().connect({ port, host: "127.0.0.1" }))).toContain(
      "OUTBOUND",
    );
    expect(await failure(tls.connect({ port, host: "127.0.0.1" }))).toContain("OUTBOUND");
    expect(blocked).toEqual(Array(4).fill(`127.0.0.1:${port}`));
  });

  it("lets listed targets through, by name as well", async () => {
    const port = await listen();
    restore = guardOutbound(
      new EgressPolicy([`127.0.0.1:${port}`, `localhost:${port}`]),
      () => {},
    );
    expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe("ok");
    expect(await failure(net.connect(port, "127.0.0.1"))).toBe("connected");
    expect(await failure(net.connect({ port, host: "localhost", family: 4 }))).toBe("connected");
  });
});
