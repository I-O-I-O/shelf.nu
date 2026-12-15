import {
  COLLECT_BUSINESS_INTEL,
  DISABLE_SIGNUP,
  DISABLE_SSO,
  ENABLE_SCIM,
  FREE_TRIAL_DAYS,
  GEOCODING_USER_AGENT,
  SEND_ONBOARDING_EMAIL,
  SHOW_HOW_DID_YOU_FIND_US,
} from "~/utils/env";
import { Config } from "./types";
import {
  IOIO_FAVICON_PATH,
  IOIO_LOGO_RED_PATH,
  IOIO_SYMBOL_PATH,
  ioioBrand,
} from "./ioio-brand";

export const config: Config = {
  sendOnboardingEmail: SEND_ONBOARDING_EMAIL || false,
  // IOIO Lab does not use Shelf's Stripe billing or trial email flows.
  // Keep this disabled even if a shared deployment environment has the flag set.
  enablePremiumFeatures: false,
  freeTrialDays: Number(FREE_TRIAL_DAYS || 7),
  disableSignup: DISABLE_SIGNUP || false,
  disableSSO: DISABLE_SSO || false,
  enableScim: ENABLE_SCIM || false,

  logoPath: {
    fullLogo: IOIO_LOGO_RED_PATH,
    symbol: IOIO_SYMBOL_PATH,
  },
  faviconPath: IOIO_FAVICON_PATH,
  emailPrimaryColor: ioioBrand.DEFAULT,
  showHowDidYouFindUs: SHOW_HOW_DID_YOU_FIND_US || false,
  collectBusinessIntel:
    COLLECT_BUSINESS_INTEL || SHOW_HOW_DID_YOU_FIND_US || false,
  // Debounce window for recording mobile companion-app activity (1 hour).
  mobileActivityDebounceMs: 60 * 60 * 1000,
  // Companion Android package; declared as the App Links target by the
  // assetlinks.json route. Must match apps/companion/app.json android.package.
  companionAndroidPackageName: "com.shelf.companion",
  geocoding: {
    userAgent: GEOCODING_USER_AGENT || "Self-hosted Asset Management System",
  },
};
