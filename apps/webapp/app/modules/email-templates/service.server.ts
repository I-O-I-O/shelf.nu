import type { EmailTemplate } from "@prisma/client";
import { db } from "~/database/db.server";
import {
  cleanEmailSubject,
  renderEmailMessage,
  type EmailCommunication,
} from "~/emails/message";
import { staffNoteCommunication } from "~/emails/reply-policy.server";
import { SERVER_URL } from "~/utils/env";
import { ShelfError } from "~/utils/error";
import { Logger } from "~/utils/logger";
import {
  EMAIL_TEMPLATE_DEFINITIONS,
  getEmailTemplateDefinition,
} from "./definitions";

export async function getEmailWorkspaceFooter(organizationId: string) {
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { customEmailFooter: true },
  });
  return org?.customEmailFooter;
}

export async function getEmailTemplatesForOrganization(organizationId: string) {
  const overrides = await db.emailTemplate.findMany({
    where: { organizationId },
  });
  const byKey = new Map(overrides.map((template) => [template.key, template]));

  return EMAIL_TEMPLATE_DEFINITIONS.map((definition) => {
    const override = byKey.get(definition.key);
    return {
      ...definition,
      id: override?.id ?? null,
      subject: override?.subject ?? definition.subject,
      body: override?.body ?? definition.body,
      enabled: override?.enabled ?? true,
      customized: Boolean(override),
    };
  });
}

export async function getResolvedEmailTemplate(
  organizationId: string,
  key: string
) {
  const definition = getEmailTemplateDefinition(key);
  if (!definition) return null;

  const override = await db.emailTemplate.findUnique({
    where: { organizationId_key: { organizationId, key } },
  });

  if (!override) {
    return null;
  }

  // An explicit disable must be respected even when an old/customized body
  // contains a variable that is no longer supported. The sender can then
  // safely skip this optional notification instead of silently sending the
  // built-in version.
  if (override.enabled === false) return override;

  if (
    !hasValidVariables(override.subject, override.body, definition.variables)
  ) {
    Logger.warn(
      `Ignoring invalid customized email template variables for ${key}; using the built-in default.`
    );
    return null;
  }

  return override;
}

export async function saveEmailTemplate({
  organizationId,
  key,
  name,
  subject,
  body,
  enabled,
}: {
  organizationId: string;
  key: string;
  name: string;
  subject: string;
  body: string;
  enabled: boolean;
}) {
  const definition = getEmailTemplateDefinition(key);
  if (!definition || !definition.editable) return;
  validateEmailTemplate(key, subject, body);
  enabled = definition.canDisable ? enabled : true;

  await db.emailTemplate.upsert({
    where: { organizationId_key: { organizationId, key } },
    create: {
      organizationId,
      key,
      name,
      category: definition.category,
      subject,
      body,
      enabled,
    },
    update: { name, subject, body, enabled },
  });
}

export async function restoreEmailTemplate(
  organizationId: string,
  key: string
) {
  await db.emailTemplate.deleteMany({ where: { organizationId, key } });
}

export function renderEmailTemplate(
  template: Pick<EmailTemplate, "subject" | "body">,
  values: Record<string, string | number>
) {
  const replace = (source: string) =>
    source.replace(/{{\s*([A-Za-z][A-Za-z0-9_]*)\s*}}/g, (_, key: string) =>
      String(values[key] ?? "")
    );

  return { subject: replace(template.subject), body: replace(template.body) };
}

export function validateEmailTemplate(
  key: string,
  subject: string,
  body: string
) {
  const definition = getEmailTemplateDefinition(key);
  if (
    !definition ||
    !subject.trim() ||
    subject.length > 200 ||
    cleanEmailSubject(subject) !== subject.trim() ||
    !body.trim() ||
    body.length > 10000 ||
    !hasValidVariables(subject, body, definition.variables)
  ) {
    throw new ShelfError({
      cause: null,
      message:
        "Use a one-line subject of up to 200 characters, a message of up to 10,000 characters, and supported template variables.",
      status: 400,
      label: "Settings",
      shouldBeCaptured: false,
    });
  }
}

export function renderWorkspaceEmail({
  template,
  key,
  values,
  footer,
  details,
  bookingUrl,
  hideAction,
  noteAuthor,
  staffNote,
}: {
  template?: Pick<EmailTemplate, "subject" | "body"> | null;
  key: string;
  values: Record<string, string | number>;
  footer?: string | null;
  details?: readonly string[];
  bookingUrl?: string;
  hideAction?: boolean;
  noteAuthor?: string;
  staffNote?: string | null;
}) {
  const definition = getEmailTemplateDefinition(key);
  if (!definition) throw new Error(`Unknown workspace email: ${key}`);
  const comment =
    staffNote?.trim() ||
    (typeof values.staffComment === "string" &&
    definition.variables.includes("staffComment")
      ? values.staffComment.trim().replace(/^Staff note:\s*/iu, "")
      : "");
  const communication: EmailCommunication = comment
    ? staffNoteCommunication(noteAuthor || "Laboratory team", comment)
    : { kind: "automatic" };
  const { subject, body } = renderEmailTemplate(template ?? definition, {
    ...values,
    staffComment: "",
  });
  const action = hideAction
    ? undefined
    : key === "annual_access_staff_request"
    ? {
        label: "Review access approvals",
        url: `${SERVER_URL}/settings/access-approval`,
      }
    : key.startsWith("annual_access_")
    ? { label: "View access status", url: `${SERVER_URL}/ioio/access-approval` }
    : bookingUrl
    ? { label: "View booking", url: bookingUrl }
    : definition.category === "Borrowing" ||
      definition.category === "Returns" ||
      definition.category === "Extensions"
    ? { label: "Open My Loans", url: `${SERVER_URL}/ioio/loans` }
    : undefined;
  return {
    communication,
    ...renderEmailMessage({
      communication,
      subject,
      body,
      origin: SERVER_URL,
      footer,
      details,
      action,
    }),
  };
}

function hasValidVariables(
  subject: string,
  body: string,
  allowedVariables: readonly string[]
) {
  const variables = `${subject}\n${body}`.matchAll(
    /{{\s*([A-Za-z][A-Za-z0-9_]*)\s*}}/g
  );
  const hasUnsupported = Array.from(variables).some(
    (match) => !allowedVariables.includes(match[1])
  );
  const remainder = `${subject}\n${body}`.replace(
    /\{\{\s*[A-Za-z][A-Za-z0-9_]*\s*\}\}/gu,
    ""
  );
  return (
    !hasUnsupported && !remainder.includes("{{") && !remainder.includes("}}")
  );
}
