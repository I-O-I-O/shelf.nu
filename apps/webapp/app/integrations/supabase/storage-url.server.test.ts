// @vitest-environment node

import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "@mocks";

const publicUrl = "https://ioiolab.netlify.app";
const internalUrl = "http://ioio-pilot-api-gw:8000";
const serviceRole = "test-service-role-storage-url";
const filename = "org/asset/ø camera + lens.webp";
const encodedFilename = "org/asset/%C3%B8%20camera%20+%20lens.webp";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("SUPABASE_URL", publicUrl);
  vi.stubEnv("SUPABASE_INTERNAL_URL", internalUrl);
  vi.stubEnv("SUPABASE_SERVICE_ROLE", serviceRole);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Supabase Storage URLs", () => {
  it.each([
    {
      scenario: "configured",
      privateUrl: internalUrl,
      requestUrl: internalUrl,
    },
    { scenario: "absent", privateUrl: undefined, requestUrl: publicUrl },
  ])(
    "signs on the expected server URL when the internal URL is $scenario",
    async ({ privateUrl, requestUrl }) => {
      vi.stubEnv("SUPABASE_INTERNAL_URL", privateUrl);
      const { createSignedUrl } = await import("~/utils/storage.server");
      const token = "test.header_signature.storage";
      const signingRequests: Array<{
        apiKey: string | null;
        auth: string | null;
      }> = [];

      // why: intercept the external Storage API and keep the SDK's real URL handling.
      server.use(
        http.post(
          `${requestUrl}/storage/v1/object/sign/assets/*`,
          ({ request }) => {
            signingRequests.push({
              apiKey: request.headers.get("apikey"),
              auth: request.headers.get("authorization"),
            });
            return HttpResponse.json({
              signedURL: `/object/sign/assets/${filename}?token=${token}&download=1`,
            });
          }
        )
      );

      await expect(createSignedUrl({ filename })).resolves.toBe(
        `${publicUrl}/storage/v1/object/sign/assets/${encodedFilename}?token=${token}&download=1`
      );
      expect(signingRequests).toEqual([
        { apiKey: serviceRole, auth: `Bearer ${serviceRole}` },
      ]);
    }
  );

  it("generates public URLs with the browser origin and the encoded object path", async () => {
    const { getPublicFileURL } = await import("~/utils/storage.server");
    expect(getPublicFileURL({ filename, bucketName: "files" })).toBe(
      `${publicUrl}/storage/v1/object/public/files/${encodedFilename}`
    );
  });

  it("preserves the exact path and query bytes in a signed download URL", async () => {
    const { toPublicStorageUrl } = await import("~/utils/storage.server");
    const suffix =
      "/storage/v1/object/sign/assets/org/file%2b%2520.pdf?token=a%2Bb%3D&download=Lab+notes%20%281%29.pdf&tag=a&tag=b";
    expect(toPublicStorageUrl(`${internalUrl}${suffix}`)).toBe(
      `${publicUrl}${suffix}`
    );
  });

  it("keeps an external Storage URL on its original origin", async () => {
    const { toPublicStorageUrl } = await import("~/utils/storage.server");
    const url =
      "https://ioio-pilot-api-gw.example/storage/v1/object/public/files/notes%20%2B.pdf?v=1";
    expect(toPublicStorageUrl(url)).toBe(url);
  });

  it("exposes the public URL and anon key in browser configuration without server values", async () => {
    const { getBrowserEnv } = await import("~/utils/env");
    const config = getBrowserEnv();
    expect(config).toMatchObject({
      SUPABASE_URL: publicUrl,
      SUPABASE_ANON_PUBLIC: process.env.SUPABASE_ANON_PUBLIC,
    });
    expect(config).not.toHaveProperty("SUPABASE_INTERNAL_URL");
    expect(config).not.toHaveProperty("SUPABASE_SERVICE_ROLE");
    expect(JSON.stringify(config)).not.toContain(new URL(internalUrl).hostname);
    expect(JSON.stringify(config)).not.toContain(serviceRole);
  });
});
