import type { Prisma } from "@prisma/client";
import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  MetaFunction,
} from "react-router";
import {
  data,
  Form,
  Outlet,
  useActionData,
  useLoaderData,
  useLocation,
  useNavigation,
} from "react-router";
import { z } from "zod";
import Input from "~/components/forms/input";
import HorizontalTabs from "~/components/layout/horizontal-tabs";
import {
  requireIoioBorrowerAccess,
  requireIoioPersonalAccountSettings,
} from "~/modules/ioio-student/route.server";
import { getUserByID, updateUser } from "~/modules/user/service.server";
import { makeShelfError } from "~/utils/error";
import { error, parseData, payload } from "~/utils/http.server";

const profileActionSchema = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("update-name"),
    firstName: z.string().trim().min(1, "Enter your first name.").max(100),
    lastName: z.string().trim().max(100),
  }),
  z.object({
    intent: z.literal("update-display-name"),
    displayName: z.string().trim().max(100),
  }),
]);

export async function loader({ context, request }: LoaderFunctionArgs) {
  const auth = await requireIoioBorrowerAccess({ context, request });
  const user = await getUserByID(auth.userId, {
    select: {
      firstName: true,
      lastName: true,
      displayName: true,
      sso: true,
    },
  } satisfies { select: Prisma.UserSelect });
  return payload({
    profile: {
      role: auth.role,
      firstName: user.firstName ?? "",
      lastName: user.lastName ?? "",
      displayName: user.displayName ?? "",
      sso: user.sso,
    },
  });
}

export async function action({ context, request }: ActionFunctionArgs) {
  try {
    const auth = await requireIoioPersonalAccountSettings({ context, request });
    const parsed = parseData(await request.formData(), profileActionSchema, {
      shouldBeCaptured: false,
      additionalData: { userId: auth.userId },
    });
    const user = await getUserByID(auth.userId, {
      select: {
        sso: true,
        firstName: true,
        lastName: true,
      } satisfies Prisma.UserSelect,
    });

    if (parsed.intent === "update-name") {
      if (user.sso) {
        return data({
          error: {
            message:
              "Your name is managed by your organization. Use your display name setting instead.",
            label: "User",
          },
        });
      }
      await updateUser({
        id: auth.userId,
        firstName: parsed.firstName,
        lastName: parsed.lastName,
      });
      return data({ success: true as const, message: "Profile updated." });
    }

    if (!user.sso) {
      return data({
        error: {
          message: "A custom display name is only available for SSO accounts.",
          label: "User",
        },
      });
    }
    await updateUser({
      id: auth.userId,
      displayName: parsed.displayName || null,
      firstName: user.firstName,
      lastName: user.lastName,
    });
    return data({ success: true as const, message: "Profile updated." });
  } catch (cause) {
    const reason = makeShelfError(cause);
    return data(error(reason), { status: reason.status });
  }
}

export const meta: MetaFunction = () => [
  { title: "Personal account settings" },
];

const settingsTabs = [
  { to: "/ioio/settings", content: "Profile", end: true },
  { to: "account", content: "Email & password" },
  { to: "email-preferences", content: "Email preferences" },
  { to: "access-approval", content: "Access approval" },
];

export function ProfileSettings({
  showFeedback = true,
}: {
  showFeedback?: boolean;
}) {
  const { profile } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const intent = navigation.formData?.get("intent");
  const isSubmitting =
    intent === "update-name" || intent === "update-display-name";
  const errorMessage =
    actionData && "error" in actionData ? actionData.error?.message : undefined;
  const successMessage =
    actionData && "success" in actionData ? actionData.message : undefined;
  const feedback = (
    <>
      {errorMessage ? (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
        >
          {errorMessage}
        </p>
      ) : null}
      {successMessage ? (
        <p
          role="status"
          className="rounded-xl bg-green-50 px-4 py-3 text-sm font-semibold text-green-800"
        >
          {successMessage}
        </p>
      ) : null}
    </>
  );
  return (
    <div className="max-w-3xl space-y-3">
      {showFeedback ? feedback : null}
      <Form method="post" className="space-y-3">
        <input
          type="hidden"
          name="intent"
          value={profile.sso ? "update-display-name" : "update-name"}
        />
        {profile.sso ? (
          <Input
            label="Display name"
            name="displayName"
            type="text"
            autoComplete="name"
            defaultValue={profile.displayName}
            placeholder={`${profile.firstName} ${profile.lastName}`.trim()}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="First name"
              name="firstName"
              type="text"
              autoComplete="given-name"
              defaultValue={profile.firstName}
              required
            />
            <Input
              label="Last name"
              name="lastName"
              type="text"
              autoComplete="family-name"
              defaultValue={profile.lastName}
            />
          </div>
        )}
        <button
          type="submit"
          disabled={isSubmitting}
          className="rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-700 focus:ring-offset-2 disabled:cursor-wait disabled:bg-gray-300"
        >
          {isSubmitting ? "Saving…" : "Save changes"}
        </button>
      </Form>
    </div>
  );
}

export default function StudentSettings() {
  const { pathname } = useLocation();
  return (
    <section className="min-w-0 max-w-3xl">
      <h1 className="mb-4 text-3xl font-black tracking-tight text-gray-950">
        Settings
      </h1>
      <HorizontalTabs
        items={settingsTabs}
        className="mx-0 flex-wrap overflow-visible pl-0"
      />
      {pathname.replace(/\/$/u, "") === "/ioio/settings" ? (
        <ProfileSettings />
      ) : (
        <Outlet />
      )}
    </section>
  );
}
