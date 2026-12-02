// @vitest-environment node

import type { ServerBuild } from "react-router";
import { createRequestHandler, data } from "react-router";
import { describe, expect, it } from "vitest";
import config from "../../react-router.config";

const funnelHost = "ioio-pilot.tail8928b7.ts.net";

// Use the real framework handler with a UI route that has no dependencies.
const build = {
  allowedActionOrigins: config.allowedActionOrigins,
  entry: {
    module: {
      default: (_request, status, headers) =>
        new Response(null, { status, headers }),
      handleError: () => undefined,
    },
  },
  routes: {
    root: { id: "root", path: "/", module: { default: () => null } },
    otp: {
      id: "otp",
      parentId: "root",
      path: "otp",
      module: {
        default: () => null,
        action: () => data(null, { status: 201 }),
      },
    },
  },
  assets: {
    entry: { imports: [], module: "" },
    routes: {},
    url: "",
    version: "",
  },
  publicPath: "/",
  assetsBuildDirectory: "",
  future: { ...config.future, v8_passThroughRequests: false },
  ssr: config.ssr,
  isSpaMode: false,
  prerender: [],
  routeDiscovery: { mode: "initial", manifestPath: "/__manifest" },
} satisfies ServerBuild;

const handleRequest = createRequestHandler(build, "production");

function submitAction(target: string, pathname: string, origin: string) {
  return handleRequest(
    new Request(`${target}${pathname}`, {
      method: "POST",
      headers: { Host: new URL(target).host, Origin: origin },
      body: new URLSearchParams({ code: "000000" }),
    })
  );
}

describe.each(["/otp", "/otp.data"])(
  "action origin checks for %s",
  (pathname) => {
    it("accepts the Netlify origin on requests forwarded to Funnel", async () => {
      const response = await submitAction(
        `https://${funnelHost}`,
        pathname,
        "https://ioiolab.netlify.app"
      );

      expect(response.status).toBe(201);
    });

    it.each([
      "https://unrelated.netlify.app",
      "https://ioiolab.netlify.app.example",
    ])("rejects the unrelated origin %s", async (origin) => {
      const response = await submitAction(
        `https://${funnelHost}`,
        pathname,
        origin
      );

      expect(response.status).toBe(400);
    });

    it("keeps local same-origin submissions working", async () => {
      const localOrigin = "http://localhost:3000";
      const response = await submitAction(localOrigin, pathname, localOrigin);

      expect(response.status).toBe(201);
    });
  }
);
