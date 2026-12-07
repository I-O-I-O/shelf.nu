import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  MetaFunction,
} from "react-router";
import { useActionData } from "react-router";
import { requireIoioStaffAccess } from "~/modules/ioio-staff/access.server";
import {
  action as updateProfile,
  loader as loadProfile,
  ProfileSettings,
} from "./ioio.settings";
import {
  action as updateAccount,
  loader as loadAccount,
  AccountForms,
} from "./ioio.settings.account";

export async function loader(args: LoaderFunctionArgs) {
  await requireIoioStaffAccess(args);
  const [profile, account] = await Promise.all([
    loadProfile(args),
    loadAccount(args),
  ]);
  return { ...profile, ...account };
}

export async function action(args: ActionFunctionArgs) {
  await requireIoioStaffAccess(args);
  const intent = (await args.request.clone().formData()).get("intent");
  return intent === "update-name" || intent === "update-display-name"
    ? updateProfile(args)
    : updateAccount(args);
}

export const meta: MetaFunction = () => [{ title: "Settings | Profile" }];

export default function StaffProfileSettings() {
  const actionData = useActionData<typeof action>();
  const errorMessage =
    actionData && "error" in actionData ? actionData.error?.message : undefined;
  const message =
    actionData && "message" in actionData ? actionData.message : undefined;

  return (
    <div className="max-w-3xl space-y-5">
      {errorMessage ? (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
        >
          {errorMessage}
        </p>
      ) : null}
      {message ? (
        <p
          role="status"
          className="rounded-xl bg-green-50 px-4 py-3 text-sm font-semibold text-green-800"
        >
          {message}
        </p>
      ) : null}
      <section className="space-y-3">
        <h2 className="text-base font-bold text-gray-950">
          Personal information
        </h2>
        <ProfileSettings showFeedback={false} />
      </section>
      <AccountForms inProfile />
    </div>
  );
}
