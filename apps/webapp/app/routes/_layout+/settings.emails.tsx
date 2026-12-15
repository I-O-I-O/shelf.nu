import { useEffect, useMemo, useRef, useState } from "react";
import { OrganizationType } from "@prisma/client";
import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  MetaFunction,
} from "react-router";
import {
  data,
  Form,
  Link,
  useActionData,
  useFetcher,
  useLoaderData,
} from "react-router";
import { z } from "zod";
import { ErrorContent } from "~/components/errors";
import type { HeaderData } from "~/components/layout/header/types";
import { Button } from "~/components/shared/button";
import { db } from "~/database/db.server";
import { triggerEmail } from "~/emails/email.worker.server";
import { invitationTemplateString } from "~/emails/invite-template";
import { EMAIL_FOOTER_MAX_LENGTH } from "~/modules/email-footer/constants";
import { processEmailFooter } from "~/modules/email-footer/email-footer-validator.server";
import {
  EMAIL_TEMPLATE_CATEGORY_ORDER,
  EMAIL_TEMPLATE_DEFINITIONS,
  PASSWORD_RESET_NOTE,
  type EmailTemplateCategory,
} from "~/modules/email-templates/definitions";
import { sampleEmailValues } from "~/modules/email-templates/samples";
import {
  getEmailTemplatesForOrganization,
  renderWorkspaceEmail,
  validateEmailTemplate,
  restoreEmailTemplate,
  saveEmailTemplate,
} from "~/modules/email-templates/service.server";
import { requireIoioStaffAccess } from "~/modules/ioio-staff/access.server";
import { updateOrganization } from "~/modules/organization/service.server";
import { appendToMetaTitle } from "~/utils/append-to-meta-title";
import { sendNotification } from "~/utils/emitter/send-notification.server";
import { getEnv } from "~/utils/env";
import { ShelfError, makeShelfError } from "~/utils/error";
import { payload, error } from "~/utils/http.server";
import {
  PermissionAction,
  PermissionEntity,
} from "~/utils/permissions/permission.data";
import { enforceUserRateLimit } from "~/utils/rate-limit.server";
import { requirePermission } from "~/utils/roles.server";

export async function loader({ context, request }: LoaderFunctionArgs) {
  const authSession = context.getSession();
  const { userId } = authSession;

  try {
    const { currentOrganization, organizationId } = await requirePermission({
      userId,
      request,
      entity: PermissionEntity.emailSettings,
      action: PermissionAction.read,
    });

    if (currentOrganization.type === OrganizationType.PERSONAL) {
      throw new ShelfError({
        cause: null,
        title: "Not allowed",
        message: "Email settings are not available for personal workspaces.",
        label: "Settings",
        shouldBeCaptured: false,
        status: 403,
      });
    }

    const header: HeaderData = { title: "Emails" };
    const templates = await getEmailTemplatesForOrganization(organizationId);
    const smtpHost = getEnv("SMTP_HOST", { isRequired: false }) || "";
    const smtpFrom = getEnv("SMTP_FROM", { isRequired: false }) || "";
    const sender = parseSender(smtpFrom);

    return payload({
      header,
      organization: {
        name: currentOrganization.name,
        customEmailFooter: currentOrganization.customEmailFooter,
      },
      delivery: {
        senderName: sender.name || "Provider default",
        senderAddress: sender.address || "Provider default",
        provider: smtpHost ? "SMTP" : "Not configured",
        configured: Boolean(smtpHost && smtpFrom),
      },
      templates,
    });
  } catch (cause) {
    const reason = makeShelfError(cause, { userId });
    throw data(error(reason), { status: reason.status });
  }
}

export const handle = { breadcrumb: () => "Emails" };

export const meta: MetaFunction<typeof loader> = ({ data }) => [
  { title: data ? appendToMetaTitle(data.header.title) : "" },
];

export const ErrorBoundary = () => <ErrorContent />;

function getText(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function parseSender(value: string) {
  const match = value.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>\s*$/);
  if (match) {
    return { name: match[1].trim(), address: match[2].trim() };
  }

  return { name: "", address: value.trim() };
}

export async function action({ context, request }: ActionFunctionArgs) {
  const authSession = context.getSession();
  const { userId } = authSession;

  try {
    await requireIoioStaffAccess({ context, request });
    const { currentOrganization, organizationId } = await requirePermission({
      userId,
      request,
      entity: PermissionEntity.emailSettings,
      action: PermissionAction.update,
    });
    const formData = await request.formData();
    const intent = getText(formData, "intent");

    if (intent === "save-footer") {
      const footer = getText(formData, "customEmailFooter");
      const result = processEmailFooter(footer);
      if (!result.success) {
        return data(
          error(
            new ShelfError({
              cause: null,
              message: result.error || "Invalid email footer",
              label: "Settings",
              shouldBeCaptured: false,
              status: 400,
            })
          ),
          { status: 400 }
        );
      }

      await updateOrganization({
        id: organizationId,
        userId,
        customEmailFooter: result.message,
      });
      sendNotification({
        title: "Settings updated",
        message: "Email footer has been updated successfully",
        icon: { name: "success", variant: "success" },
        senderId: userId,
      });
      return payload({ success: true, updated: "footer" });
    }

    const key = getText(formData, "templateKey");
    const definition = EMAIL_TEMPLATE_DEFINITIONS.find(
      (item) => item.key === key
    );
    if (intent === "preview-invitation" && key === "account_invitation") {
      return payload({
        success: true,
        preview: {
          subject: `You have been invited to ${currentOrganization.name}`,
          html: invitationTemplateString({
            token: "preview-only",
            extraMessage: "Welcome to IOIO Lab.",
            invite: {
              id: "sample",
              inviteeEmail: "student@example.test",
              inviter: {
                firstName: "IOIO",
                lastName: "Staff",
                displayName: "IOIO Lab Staff",
              },
              organization: {
                name: currentOrganization.name,
                customEmailFooter: currentOrganization.customEmailFooter,
              },
            },
          }),
        },
      });
    }
    if (!definition || !definition.editable) {
      return data(
        error(
          new ShelfError({
            cause: null,
            message: "This email template cannot be edited.",
            label: "Settings",
            shouldBeCaptured: false,
            status: 400,
          })
        ),
        { status: 400 }
      );
    }

    if (intent === "preview-template" || intent === "test-template") {
      const subject = getText(formData, "subject");
      const body = getText(formData, "body");
      validateEmailTemplate(key, subject, body);
      const message = renderWorkspaceEmail({
        template: { subject, body },
        key,
        values: sampleEmailValues(currentOrganization.name),
        footer: currentOrganization.customEmailFooter,
      });
      if (intent === "preview-template") {
        return payload({ success: true, preview: message });
      }
      if (
        !getEnv("SMTP_HOST", { isRequired: false }) ||
        !getEnv("SMTP_FROM", { isRequired: false })
      ) {
        throw new ShelfError({
          cause: null,
          message: "SMTP sending is not configured.",
          status: 503,
          label: "Settings",
          shouldBeCaptured: false,
        });
      }
      // The destination is derived from the signed-in Staff account. Arbitrary
      // addresses would turn the editor into a mail relay.
      const user = await db.user.findUnique({
        where: { id: userId },
        select: { email: true, deletedAt: true },
      });
      const address = z
        .string()
        .email()
        .max(254)
        .safeParse(user?.email);
      if (
        !address.success ||
        user?.deletedAt ||
        address.data.toLowerCase().endsWith("@deleted.shelf.nu")
      ) {
        throw new ShelfError({
          cause: null,
          message: "Your account needs a valid email address.",
          status: 400,
          label: "Settings",
          shouldBeCaptured: false,
        });
      }
      await enforceUserRateLimit(userId, "email-test");
      await triggerEmail({
        ...message,
        to: address.data,
        subject: `[Test] ${message.subject}`,
      });
      return payload({ success: true, testSent: true });
    }

    if (intent === "restore-template") {
      await restoreEmailTemplate(organizationId, key);
      return payload({ success: true, updated: key, restored: true });
    }

    if (intent === "save-template" || intent === "toggle-template") {
      const subject = getText(formData, "subject");
      const body = getText(formData, "body");
      const enabled = definition.canDisable
        ? formData.get("enabled") === "on"
        : true;
      if (!subject || !body) {
        return data(
          error(
            new ShelfError({
              cause: null,
              message: "Subject and body are required.",
              label: "Settings",
              shouldBeCaptured: false,
              status: 400,
            })
          ),
          { status: 400 }
        );
      }

      validateEmailTemplate(key, subject, body);
      await saveEmailTemplate({
        organizationId,
        key,
        name: definition.name,
        subject,
        body,
        enabled,
      });
      return payload({ success: true, updated: key });
    }

    return data(
      error(
        new ShelfError({
          cause: null,
          message: "Unsupported email settings action.",
          label: "Settings",
          shouldBeCaptured: false,
          status: 400,
        })
      ),
      { status: 400 }
    );
  } catch (cause) {
    const reason = makeShelfError(cause, { userId });
    return data(error(reason), { status: reason.status });
  }
}

type Template = Awaited<
  ReturnType<typeof getEmailTemplatesForOrganization>
>[number];

function DeliveryValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
        {label}
      </p>
      <p className="mt-1 break-words text-sm text-gray-900">{value}</p>
    </div>
  );
}

export default function EmailSettingsPage() {
  const { delivery, organization, templates } = useLoaderData<typeof loader>();
  const actionResult = useActionData<typeof action>();
  const [category, setCategory] = useState<EmailTemplateCategory>("Borrowing");
  const [selectedKey, setSelectedKey] = useState(templates[0]?.key ?? "");
  const [footer, setFooter] = useState(organization.customEmailFooter ?? "");

  const categories = useMemo(
    () =>
      EMAIL_TEMPLATE_CATEGORY_ORDER.filter((item) =>
        templates.some((template) => template.category === item)
      ),
    [templates]
  );
  const visibleTemplates = templates.filter(
    (template) => template.category === category
  );
  const selected =
    templates.find((template) => template.key === selectedKey) ??
    visibleTemplates[0];

  useEffect(() => {
    if (!visibleTemplates.some((template) => template.key === selectedKey)) {
      setSelectedKey(visibleTemplates[0]?.key ?? "");
    }
  }, [selectedKey, visibleTemplates]);

  return (
    <div className="flex flex-col gap-8">
      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              Email delivery
            </h2>
            <p className="mt-1 text-sm text-gray-600">
              Customize automatic emails sent by IOIO Lab.
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <DeliveryValue
            label="Sender"
            value={
              delivery.configured
                ? `${delivery.senderName} <${delivery.senderAddress}>`
                : "Not configured"
            }
          />
          <DeliveryValue label="Provider" value={delivery.provider} />
          <DeliveryValue
            label="Status"
            value={delivery.configured ? "Configured" : "Not configured"}
          />
        </div>
        <p className="mt-4 text-xs text-gray-500">{PASSWORD_RESET_NOTE}</p>
        <p className="mt-3 text-sm text-gray-700">
          Manage your personal email preferences in{" "}
          <Link
            to="/ioio/settings/email-preferences"
            className="font-semibold text-primary-700 underline hover:text-primary-800"
          >
            your IOIO account settings
          </Link>
          .
        </p>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">
            Automatic email templates
          </h2>
          <p className="mt-1 text-sm text-gray-600">
            Customize supported workspace notifications. Missing or restored
            templates use the built-in default.
          </p>
        </div>

        <div
          className="mt-5 flex flex-wrap gap-2"
          aria-label="Email categories"
        >
          {categories.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setCategory(item)}
              className={`rounded-lg border px-3 py-2 text-sm font-medium ${
                category === item
                  ? "border-primary-600 bg-primary-600 text-white"
                  : "border-gray-200 bg-white text-gray-800 hover:bg-gray-50"
              }`}
            >
              {item}
            </button>
          ))}
        </div>

        <div className="mt-5 grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
          <div className="flex flex-col gap-2">
            {visibleTemplates.map((template) => (
              <button
                key={template.key}
                type="button"
                onClick={() => setSelectedKey(template.key)}
                className={`rounded-lg border p-3 text-left text-sm ${
                  selected?.key === template.key
                    ? "border-primary-600 bg-primary-600 text-white"
                    : "border-gray-200 hover:bg-gray-50"
                }`}
              >
                <span
                  className={`block font-medium ${
                    selected?.key === template.key
                      ? "text-white"
                      : "text-gray-900"
                  }`}
                >
                  {template.name}
                </span>
                <span
                  className={`mt-1 block text-xs leading-5 ${
                    selected?.key === template.key
                      ? "text-white/90"
                      : "text-gray-500"
                  }`}
                >
                  {template.description}
                </span>
                <span
                  className={`mt-2 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    selected?.key === template.key
                      ? "bg-white/20 text-white"
                      : !template.enabled
                      ? "bg-gray-100 text-gray-600"
                      : template.customized
                      ? "bg-blue-50 text-blue-700"
                      : "bg-gray-100 text-gray-600"
                  }`}
                >
                  {!template.enabled
                    ? "Disabled"
                    : template.customized
                    ? "Customized"
                    : "Default"}
                </span>
              </button>
            ))}
            <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600">
              <p className="font-medium text-gray-900">Authentication emails</p>
              <p className="mt-1">{PASSWORD_RESET_NOTE}</p>
            </div>
          </div>

          {selected ? (
            <TemplateEditor key={selected.key} template={selected} />
          ) : null}
        </div>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">
            Custom email footer
          </h2>
          <p className="mt-1 text-sm text-gray-600">
            This message is appended to supported workspace emails.
          </p>
        </div>
        {actionResult?.error ? (
          <p role="alert" className="mt-3 text-sm text-red-800">
            {actionResult.error.message}
          </p>
        ) : null}
        {actionResult &&
        "updated" in actionResult &&
        actionResult.updated === "footer" ? (
          <p role="status" className="mt-3 text-sm">
            Footer saved.
          </p>
        ) : null}
        <Form method="post" className="mt-4 max-w-2xl space-y-3">
          <input type="hidden" name="intent" value="save-footer" />
          <textarea
            name="customEmailFooter"
            value={footer}
            maxLength={EMAIL_FOOTER_MAX_LENGTH}
            rows={4}
            onChange={(event) => setFooter(event.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
            placeholder="Optional footer message"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-gray-500">
              {footer.length} / {EMAIL_FOOTER_MAX_LENGTH}
            </span>
            <Button type="submit">Save footer</Button>
          </div>
        </Form>
      </section>
    </div>
  );
}

function TemplateEditor({ template }: { template: Template }) {
  if (!template.editable) return <FixedTemplatePreview template={template} />;

  return (
    <div className="min-w-0 rounded-xl border border-gray-200 bg-white p-5">
      <EditableTemplateEditor template={template} />
    </div>
  );
}

function FixedTemplatePreview({ template }: { template: Template }) {
  const fetcher = useFetcher<typeof action>();
  const result = fetcher.data;
  return (
    <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm">
      <h3 className="font-semibold">{template.name}</h3>
      <p>
        Workspace invitations use a fixed template and a secure, expiring link.
      </p>
      <fetcher.Form method="post">
        <input type="hidden" name="templateKey" value={template.key} />
        <Button
          type="submit"
          name="intent"
          value="preview-invitation"
          variant="secondary"
          disabled={fetcher.state !== "idle"}
        >
          Preview sample invitation
        </Button>
      </fetcher.Form>
      {result?.error ? <p role="alert">{result.error.message}</p> : null}
      {result && "preview" in result && result.preview ? (
        <iframe
          title="Invitation email preview"
          sandbox=""
          srcDoc={result.preview.html}
          className="h-[460px] w-full border-0"
        />
      ) : null}
    </div>
  );
}

function EditableTemplateEditor({ template }: { template: Template }) {
  const fetcher = useFetcher<typeof action>();
  const result = fetcher.data;
  const busy = fetcher.state !== "idle";
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [enabled, setEnabled] = useState(template.enabled);
  const [activeField, setActiveField] = useState<"subject" | "body">("body");
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setSubject(template.subject);
    setBody(template.body);
    setEnabled(template.enabled);
  }, [template.subject, template.body, template.enabled]);

  useEffect(() => {
    if (!result || !("restored" in result) || !result.restored) return;
    const defaults = EMAIL_TEMPLATE_DEFINITIONS.find(
      ({ key }) => key === template.key
    );
    if (!defaults) return;
    setSubject(defaults.subject);
    setBody(defaults.body);
    setEnabled(true);
  }, [result, template.key]);

  function insertVariable(variable: string) {
    const token = `{{${variable}}}`;
    const target =
      activeField === "subject" ? subjectRef.current : bodyRef.current;
    const currentValue = activeField === "subject" ? subject : body;
    const start = target?.selectionStart ?? currentValue.length;
    const end = target?.selectionEnd ?? start;
    const nextValue = `${currentValue.slice(
      0,
      start
    )}${token}${currentValue.slice(end)}`;

    if (activeField === "subject") {
      setSubject(nextValue);
    } else {
      setBody(nextValue);
    }

    window.requestAnimationFrame(() => {
      target?.focus();
      target?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  return (
    <div className="min-w-0">
      <fetcher.Form method="post" className="space-y-4">
        <input type="hidden" name="templateKey" value={template.key} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-gray-900">{template.name}</h3>
            <p className="mt-1 text-xs text-gray-500">
              Customize this automatic IOIO Lab email.
            </p>
          </div>
          {template.canDisable ? (
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                name="enabled"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
                className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
              />
              Enabled
            </label>
          ) : (
            <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-medium text-gray-600">
              Required
            </span>
          )}
        </div>
        <label className="block text-sm font-medium text-gray-700">
          Subject
          <input
            ref={subjectRef}
            name="subject"
            value={subject}
            onFocus={() => setActiveField("subject")}
            onChange={(event) => setSubject(event.target.value)}
            maxLength={200}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal text-gray-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
          />
        </label>
        <label className="block text-sm font-medium text-gray-700">
          Message
          <textarea
            ref={bodyRef}
            name="body"
            value={body}
            onFocus={() => setActiveField("body")}
            onChange={(event) => setBody(event.target.value)}
            rows={9}
            maxLength={10000}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal text-gray-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
          />
        </label>
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-gray-800">
              Available variables
            </span>
            <span className="text-xs text-gray-500">
              Click to insert into{" "}
              {activeField === "subject" ? "Subject" : "Body"}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {template.variables.map((variable) => (
              <button
                key={variable}
                type="button"
                onClick={() => insertVariable(variable)}
                className="rounded-md border border-gray-300 bg-white px-2 py-1 font-mono text-xs text-gray-700 hover:border-primary-400 hover:text-primary-700"
              >
                {`{{${variable}}}`}
              </button>
            ))}
          </div>
        </div>
        {result?.error ? (
          <p role="alert" className="text-sm text-red-800">
            {result.error.message}
          </p>
        ) : null}
        {result && "testSent" in result && result.testSent ? (
          <p role="status" className="text-sm">
            Test email accepted by SMTP for your account address.
          </p>
        ) : null}
        {result && "updated" in result && result.updated === template.key ? (
          <p role="status" className="text-sm">
            Template settings updated.
          </p>
        ) : null}
        {result && "preview" in result && result.preview ? (
          <div className="rounded-lg border border-gray-200 p-3">
            <p className="mb-2 text-sm font-medium">{result.preview.subject}</p>
            <iframe
              title="Email layout preview"
              sandbox=""
              srcDoc={result.preview.html}
              className="h-[460px] w-full border-0"
            />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            name="intent"
            value="preview-template"
            variant="secondary"
            disabled={busy}
          >
            Preview email
          </Button>
          <Button
            type="submit"
            name="intent"
            value="test-template"
            variant="secondary"
            disabled={busy}
          >
            Send test to me
          </Button>
          <button
            type="submit"
            name="intent"
            value="restore-template"
            disabled={busy}
            onClick={(event) => {
              if (
                !window.confirm(
                  "Restore this email template to its built-in default?"
                )
              ) {
                event.preventDefault();
              }
            }}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700"
          >
            Restore default
          </button>
          <button
            type="submit"
            name="intent"
            value="save-template"
            disabled={busy}
            className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700"
          >
            Save changes
          </button>
        </div>
      </fetcher.Form>
    </div>
  );
}
