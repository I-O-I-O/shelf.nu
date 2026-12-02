import { createClient } from "@supabase/supabase-js";

import {
  SUPABASE_ANON_PUBLIC,
  SUPABASE_INTERNAL_URL,
  SUPABASE_SERVICE_ROLE,
  SUPABASE_URL,
} from "~/utils/env";
import { ShelfError } from "~/utils/error";
import { isBrowser } from "~/utils/is-browser";

// ⚠️ cloudflare needs you define fetch option : https://github.com/supabase/supabase-js#custom-fetch-implementation
// Use Remix fetch polyfill for node (See https://remix.run/docs/en/v1/other-api/node)
function getSupabaseClient(supabaseKey: string, accessToken?: string) {
  const global = accessToken
    ? {
        global: {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        },
      }
    : {};

  const url = isBrowser ? SUPABASE_URL : SUPABASE_INTERNAL_URL;
  return createClient(url, supabaseKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    ...global,
  });
}

const supabaseClient = getSupabaseClient(SUPABASE_ANON_PUBLIC);

/**
 * Provides a Supabase Admin Client with full admin privileges
 *
 * It's a per request scoped client, to prevent access token leaking if you don't use it like `getSupabaseAdmin().auth.api`.
 *
 * Reason : https://github.com/rphlmr/supa-fly-stack/pull/43#issue-1336412790
 */
function getSupabaseAdmin() {
  if (isBrowser)
    throw new ShelfError({
      cause: null,
      message:
        "getSupabaseAdmin is not available in browser and should NOT be used in insecure environments",
      label: "Dev error",
    });

  return getSupabaseClient(SUPABASE_SERVICE_ROLE);
}

/**
 * Creates an isolated, non-persistent Auth client for operations performed as
 * a specific signed-in user. Callers must establish the supplied Shelf
 * session with `auth.setSession` before using authenticated Auth methods.
 *
 * A fresh client avoids putting one request's user session on a module-level
 * singleton in the server process.
 */
function getSupabaseAuthClient() {
  if (isBrowser)
    throw new ShelfError({
      cause: null,
      message:
        "getSupabaseAuthClient is server-only and should NOT be used in insecure environments",
      label: "Dev error",
    });

  return getSupabaseClient(SUPABASE_ANON_PUBLIC);
}

export { getSupabaseAdmin, getSupabaseAuthClient, supabaseClient };
