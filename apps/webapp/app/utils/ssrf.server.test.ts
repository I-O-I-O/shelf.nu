// @vitest-environment node
// why: exercises Node's undici-backed fetch/Response and the `dns`/`net`
// primitives; happy-dom would shadow Response and ignore the undici dispatcher.

/**
 * Unit tests for the SSRF protection utilities in `./ssrf.server`:
 * IP classification (`isPrivateOrReservedIp`), the guarded DNS lookup
 * (`ssrfGuardedLookup`), URL/IP-literal validation (`assertSafeUrl`), protocol
 * allowlisting and literal-host blocking in `safeFetch`, and the streaming /
 * abortable body size cap in `readBodyWithLimit`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  assertSafeUrl,
  BlockedAddressError,
  isPrivateOrReservedIp,
  readBodyWithLimit,
  safeFetch,
  ssrfGuardedLookup,
} from "./ssrf.server";

afterEach(() => vi.restoreAllMocks());

// Classification is delegated to ipaddr.js with a strict default-deny policy:
// only globally-routable `unicast` is allowed; every other range it recognises
// is blocked. These tests lock in that policy across the ranges that matter for
// SSRF (and the transition ranges that can smuggle a private target).
describe("isPrivateOrReservedIp", () => {
  it.each([
    // Loopback / unspecified
    ["0.0.0.0"],
    ["127.0.0.1"],
    ["127.255.255.254"],
    // Private RFC1918
    ["10.0.0.1"],
    ["10.255.255.255"],
    ["172.16.0.1"],
    ["172.31.255.255"],
    ["192.168.0.1"],
    ["192.168.255.255"],
    // CGNAT
    ["100.64.0.1"],
    ["100.127.255.255"],
    // Link-local — cloud metadata lives at 169.254.169.254
    ["169.254.0.1"],
    ["169.254.169.254"],
    // Reserved / documentation
    ["192.0.2.10"],
    ["198.51.100.1"],
    ["203.0.113.1"],
    ["192.88.99.1"], // 6to4 relay anycast (reserved)
    ["224.0.0.1"], // multicast
    ["240.0.0.1"], // reserved
    ["255.255.255.255"], // broadcast
    // IPv6
    ["::1"], // loopback
    ["::"], // unspecified
    ["fc00::1"], // unique-local
    ["fd12:3456::1"], // unique-local
    ["fe80::1"], // link-local
    ["ff02::1"], // multicast
    // IPv6 transition ranges — blocked by the unicast-only default-deny policy
    // because they can encode an embedded/internal IPv4 target.
    ["2002:c0a8:0101::1"], // 6to4 wrapping 192.168.1.1
    ["2001:0:0:0:0:0:0:1"], // Teredo
    ["64:ff9b::a9fe:a9fe"], // NAT64 (rfc6052) wrapping 169.254.169.254
    // IPv4-mapped / NAT64 smuggling a private v4 target through a v6 literal
    ["::ffff:127.0.0.1"],
    ["::ffff:169.254.169.254"],
    ["::ffff:10.0.0.1"],
    ["64:ff9b::169.254.169.254"], // dotted NAT64 form — unparseable → fails closed
  ])("blocks %s", (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(true);
  });

  it.each([
    ["1.1.1.1"],
    ["8.8.8.8"],
    ["140.82.121.4"], // github.com-ish
    ["203.0.114.1"], // just outside the 203.0.113.0/24 doc range
    ["192.0.1.1"], // outside 192.0.0.0/24 + 192.0.2.0/24
    ["198.51.99.1"], // outside 198.51.100.0/24
    ["2606:4700:4700::1111"], // cloudflare dns (global unicast)
    ["::ffff:8.8.8.8"], // mapped, but to a public v4
  ])("allows public address %s", (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(false);
  });

  it("fails closed on non-IP input", () => {
    expect(isPrivateOrReservedIp("not-an-ip")).toBe(true);
    expect(isPrivateOrReservedIp("")).toBe(true);
  });
});

/**
 * Runs the guarded lookup against an IP *literal* (which `dns.lookup` resolves
 * offline, without any network query) and resolves with the outcome.
 */
function runGuardedLookup(
  host: string
): Promise<{ err: Error | null; address?: string }> {
  return new Promise((resolve) => {
    ssrfGuardedLookup(host, { all: false }, (err, address) => {
      resolve({ err: err as Error | null, address: address as string });
    });
  });
}

describe("ssrfGuardedLookup", () => {
  it.each([
    ["127.0.0.1"],
    ["169.254.169.254"],
    ["10.0.0.1"],
    ["::1"],
    ["::ffff:127.0.0.1"],
  ])("refuses to resolve blocked literal %s", async (host) => {
    const { err } = await runGuardedLookup(host);
    expect(err).toBeInstanceOf(BlockedAddressError);
  });

  it.each([["1.1.1.1"], ["8.8.8.8"]])(
    "permits public literal %s",
    async (host) => {
      const { err, address } = await runGuardedLookup(host);
      expect(err).toBeNull();
      expect(address).toBe(host);
    }
  );
});

// `assertSafeUrl` is the synchronous gate `safeFetch` runs on the initial URL
// and on every redirect target. It closes the IP-literal bypass: undici's
// connector skips `connect.lookup` for hosts that are already IPs, so literal
// hosts must be classified here rather than relying on the guarded lookup.
describe("assertSafeUrl", () => {
  it.each([
    ["http://127.0.0.1/x.jpg"],
    ["http://169.254.169.254/latest/meta-data/iam/.jpg"], // cloud metadata
    ["http://10.0.0.1/internal"],
    ["http://192.168.1.1/"],
    ["https://[::1]/x"],
    ["http://[::ffff:127.0.0.1]/x"], // IPv4-mapped loopback
  ])("blocks private/reserved IP literal %s", (url) => {
    expect(() => assertSafeUrl(url)).toThrow(BlockedAddressError);
  });

  it.each([["file:///etc/passwd"], ["ftp://example.com/x"], ["gopher://h/x"]])(
    "rejects non-http(s) protocol %s",
    (url) => {
      expect(() => assertSafeUrl(url)).toThrow(/http and https/i);
    }
  );

  it("rejects malformed URLs", () => {
    expect(() => assertSafeUrl("not a url")).toThrow(/invalid url/i);
  });

  it("allows http(s) URLs with public hosts", () => {
    expect(assertSafeUrl("https://images.example.com/a.jpg").hostname).toBe(
      "images.example.com"
    );
    expect(assertSafeUrl("http://1.1.1.1/a.png").hostname).toBe("1.1.1.1");
  });
});

describe("safeFetch input validation", () => {
  it("rejects non-http(s) protocols", async () => {
    await expect(safeFetch("file:///etc/passwd")).rejects.toThrow(
      /http and https/i
    );
    await expect(safeFetch("ftp://example.com/x")).rejects.toThrow(
      /http and https/i
    );
    await expect(safeFetch("gopher://example.com/x")).rejects.toThrow(
      /http and https/i
    );
  });

  it("rejects malformed URLs", async () => {
    await expect(safeFetch("not a url")).rejects.toThrow(/invalid url/i);
  });

  it("enforces the redirect limit", async () => {
    // why: a controlled redirect response verifies the bound without contacting external hosts.
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: "https://images.example.org/redirect" },
        })
      )
    );
    await expect(safeFetch("https://images.example.org/start")).rejects.toThrow(
      /too many redirects/i
    );
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("aborts a request that exceeds its configured timeout", async () => {
    // why: the mock holds the request open until safeFetch's own timer aborts it.
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new Error("request aborted")),
            { once: true }
          );
        })
    );
    await expect(
      safeFetch("https://images.example.org/slow", { timeoutMs: 5 })
    ).rejects.toThrow(/request aborted/i);
  });

  it("rejects a redirect to a private network address", async () => {
    // why: return a fixed redirect so the private-address gate is tested before any socket opens.
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1/internal" },
      })
    );
    await expect(
      safeFetch("https://images.example.org/redirect")
    ).rejects.toBeInstanceOf(BlockedAddressError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("blocks a redirect outside an approved image origin", async () => {
    // why: confirm that destination validation runs before another request is sent.
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "https://another-cdn.example.org/image.jpg" },
      })
    );
    await expect(
      safeFetch("https://images.example.org/photo.jpg", {
        allowedOrigins: ["https://images.example.org"],
      })
    ).rejects.toBeInstanceOf(BlockedAddressError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not forward provider credentials across external redirects", async () => {
    // why: provider authentication must stay on the configured provider origin.
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://cdn.example.org/search-result" },
        })
      )
      .mockResolvedValueOnce(
        new Response("ok", {
          headers: { "content-type": "application/json" },
        })
      );

    await expect(
      safeFetch("https://api.search.example.org/query", {
        headers: {
          accept: "application/json",
          "x-subscription-token": "server-secret",
        },
      })
    ).resolves.toEqual({
      buffer: Buffer.from("ok"),
      contentType: "application/json",
    });

    const firstHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    const redirectedHeaders = new Headers(
      fetchMock.mock.calls[1]?.[1]?.headers
    );
    expect(firstHeaders.get("x-subscription-token")).toBe("server-secret");
    expect(redirectedHeaders.get("x-subscription-token")).toBeNull();
    expect(redirectedHeaders.get("accept")).toBe("application/json");
  });

  // Regression guard for the IP-literal bypass (GHSA review, Codex P1): undici
  // does not route literal hosts through `connect.lookup`, so `safeFetch` must
  // reject them up front — before any socket is opened. These assertions run
  // entirely pre-`fetch`, so they are deterministic and MSW-independent.
  it.each([
    ["http://127.0.0.1/x.jpg"],
    ["http://169.254.169.254/latest/meta-data/iam/security-credentials/.jpg"],
    ["http://10.0.0.1/internal"],
    ["https://[::1]/x"],
  ])("blocks the IP-literal SSRF target %s", async (url) => {
    await expect(safeFetch(url)).rejects.toBeInstanceOf(BlockedAddressError);
  });

  // NOTE: The "connect is refused for a NAMED host" guarantee (and its
  // re-validation on each redirect hop) is proven by the `ssrfGuardedLookup`
  // suite above — that lookup is exactly what the undici dispatcher runs at
  // connect time. We can't assert it through `safeFetch` here because the test
  // harness's MSW interceptor sits in front of the dispatcher. Redirect targets
  // that are IP literals are covered because each hop is re-checked by
  // `assertSafeUrl` (tested directly above).
});

/**
 * Builds a Response whose body streams `chunkCount` chunks of `chunkSize`
 * bytes, so the size cap can be exercised without any network.
 */
function streamingResponse(chunkSize: number, chunkCount: number): Response {
  let emitted = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (emitted >= chunkCount) {
        controller.close();
        return;
      }
      emitted += 1;
      controller.enqueue(new Uint8Array(chunkSize));
    },
  });
  return new Response(stream);
}

describe("readBodyWithLimit", () => {
  it("returns the full body when within the limit", async () => {
    const res = streamingResponse(1000, 4); // 4000 bytes
    const buffer = await readBodyWithLimit(res, 8000, "http://x/test");
    expect(buffer.byteLength).toBe(4000);
  });

  it("aborts once the cumulative size exceeds the limit", async () => {
    const res = streamingResponse(1000, 100); // would be 100_000 bytes
    await expect(readBodyWithLimit(res, 5000, "http://x/test")).rejects.toThrow(
      /maximum allowed size/i
    );
  });

  it("rejects a declared Content-Length above the limit before reading", async () => {
    const response = streamingResponse(1000, 4);
    const res = new Response(response.body, {
      headers: { "content-length": "9000" },
    });
    await expect(readBodyWithLimit(res, 8000, "http://x/test")).rejects.toThrow(
      /maximum allowed size/i
    );
  });

  it("aborts a slow/trickle body when the signal fires", async () => {
    // A body well under the size cap but read with an already-aborted signal
    // must be cut off — this is the slow-body DoS guard (hex/CodeRabbit review).
    const res = streamingResponse(10, 5); // 50 bytes, far below the cap
    const controller = new AbortController();
    controller.abort();
    await expect(
      readBodyWithLimit(res, 8000, "http://x/test", controller.signal)
    ).rejects.toThrow(/timed out/i);
  });
});
