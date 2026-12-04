// @vitest-environment node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { assetAlertEmailHtmlString } from "~/modules/asset-reminder/emails";
import { EMAIL_TEMPLATE_DEFINITIONS } from "~/modules/email-templates/definitions";
import { sampleEmailValues } from "~/modules/email-templates/samples";
import { renderWorkspaceEmail } from "~/modules/email-templates/service.server";
import { renderStaffMessage } from "~/modules/ioio-communication/personal";
import { renderInactivityWarning } from "~/modules/ioio-lifecycle/warning";
import {
  newOwnerEmailText,
  previousOwnerEmailText,
} from "~/modules/organization/email";
import { resolveFormatPrefs } from "~/utils/date-format";
import type * as EnvModule from "~/utils/env";
import { auditUpdatesTemplateString } from "./audit-updates-template";
import { changeEmailAddressHtmlEmail } from "./change-user-email-address";
import { invitationTemplateString } from "./invite-template";
import { lowStockAlertHtml } from "./low-stock-alert";
import { lowStockRecoveredHtml } from "./low-stock-recovered";
import { sendEmail } from "./mail.server";
import {
  escapeEmailHtml,
  finalizeEmailMessage,
  renderEmailMessage,
} from "./message";
import { passwordResetHtmlEmail } from "./password-reset";
import { roleChangeTemplateString } from "./role-change-template";
import { sendAuditTrialEndsSoonEmail } from "./stripe/audit-trial-ends-soon";
import { sendAuditTrialEndsTomorrowEmail } from "./stripe/audit-trial-ends-tomorrow";
import { sendAuditTrialWelcomeEmail } from "./stripe/audit-trial-welcome";
import { sendBarcodeTrialEndsSoonEmail } from "./stripe/barcode-trial-ends-soon";
import { sendBarcodeTrialEndsTomorrowEmail } from "./stripe/barcode-trial-ends-tomorrow";
import { sendBarcodeTrialWelcomeEmail } from "./stripe/barcode-trial-welcome";
import { sendSubscriptionGrantedEmail } from "./stripe/subscription-granted";
import { sendTrialEndsSoonEmail } from "./stripe/trial-ends-soon";
import { sendUnpaidInvoiceUserEmail } from "./stripe/unpaid-invoice";
import { sendTeamTrialWelcomeEmail } from "./stripe/welcome-to-trial";
import { authEmailTypes, renderSupabaseAuthEmail } from "./supabase-auth";

// why: capture real template output without handing any message to SMTP.
vi.mock("./mail.server", () => ({ sendEmail: vi.fn() }));

const origin = "https://ioio.example.test";
// why: all preview links must use a reserved domain, even in a developer's environment.
vi.mock("~/utils/env", async (importOriginal) => ({
  ...(await importOriginal<typeof EnvModule>()),
  SERVER_URL: "https://ioio.example.test",
  SUPPORT_EMAIL: "lab@example.test",
}));

type Entry = {
  title: string;
  category: string;
  trigger: string;
  recipients: string;
  conditions: string;
  variables: string;
  html: string | Promise<string>;
};

const bookingRecipients =
  "Custodian and configured creator, workspace, or booking recipients.";
const dispatchRules =
  "Workspace enablement and the recipient’s corresponding email preference.";
const managedTriggers: Record<string, [string, string, string]> = {
  borrowing_confirmed: [
    "IOIO checkout or a prepared pickup is committed for the first time.",
    "Borrower.",
    dispatchRules,
  ],
  booking_reservation: [
    "A booking moves to Reserved, including course reservations.",
    bookingRecipients +
      " Staff broadcast applies to eligible Student bookings.",
    dispatchRules,
  ],
  booking_updated: [
    "Relevant booking changes or a custodian reassignment.",
    bookingRecipients + " A replaced custodian may also receive the update.",
    dispatchRules + " Ordinary draft edits are omitted.",
  ],
  booking_cancelled: [
    "A booking is cancelled, including bulk cancellation.",
    bookingRecipients,
    dispatchRules,
  ],
  booking_deleted: [
    "A reservation is deleted, including bulk deletion.",
    bookingRecipients,
    dispatchRules,
  ],
  booking_completed: [
    "A booking is fully checked in.",
    bookingRecipients,
    dispatchRules,
  ],
  booking_overdue: [
    "The scheduled job transitions an ongoing loan past its due time.",
    bookingRecipients,
    dispatchRules + " The transition only succeeds once.",
  ],
  booking_checkin_reminder: [
    "The scheduled check-in or IOIO return reminder becomes due.",
    bookingRecipients,
    dispatchRules + " Loan must still be ongoing and not past due.",
  ],
  booking_checkout_reminder: [
    "The scheduled collection reminder becomes due.",
    bookingRecipients,
    dispatchRules +
      " Booking must still be reserved and within its collection window.",
  ],
  ready_for_pickup: [
    "Staff complete the preparation checklist and mark equipment ready.",
    "Borrower.",
    dispatchRules,
  ],
  booking_extended: [
    "A Staff review approves an IOIO extension, or a Shelf booking is extended.",
    "IOIO borrower or configured Shelf booking recipients.",
    dispatchRules,
  ],
  extension_requested: [
    "A new IOIO extension request is recorded.",
    "Borrower.",
    dispatchRules + " One pending request per booking.",
  ],
  extension_rejected: [
    "Staff decline a pending extension.",
    "Borrower.",
    dispatchRules,
  ],
  annual_access_requested: [
    "A new annual access request is recorded.",
    "Student.",
    dispatchRules,
  ],
  annual_access_staff_request: [
    "A new annual access request is recorded.",
    "Active Staff (ADMIN and OWNER) with the annual access email preference enabled.",
    "Workspace template enabled and recipient preference enabled; duplicate email addresses receive one message.",
  ],
  annual_access_approved: [
    "Staff approve or reinstate annual borrowing approval.",
    "Student.",
    dispatchRules + " The in-app approval notice is separate.",
  ],
  annual_access_declined: [
    "Staff decline an annual access request.",
    "Student.",
    dispatchRules,
  ],
  annual_access_revoked: [
    "Staff revoke active annual borrowing approval.",
    "Student.",
    dispatchRules + " Account and return access remain available.",
  ],
};

const person = {
  firstName: "Alex",
  lastName: "Example",
  displayName: "Alex Example",
  email: "alex@example.test",
};
const org = {
  name: "IOIO Lab",
  customEmailFooter: "Questions? Visit the lab desk.",
  owner: { email: "lab@example.test" },
};
const prefs = resolveFormatPrefs(null, { locale: "en-US", timeZone: "UTC" });
const due = new Date("2026-09-25T14:00:00Z");

it("renders and inventories every workspace template and representative fixed messages without sending mail", async () => {
  const values = sampleEmailValues(org.name);
  const items: Entry[] = EMAIL_TEMPLATE_DEFINITIONS.filter(
    ({ editable }) => editable
  ).map(({ key, name, category, variables }) => {
    const [trigger, recipients, conditions] = managedTriggers[key];
    return {
      title: name,
      category,
      trigger,
      recipients,
      conditions,
      variables: variables.join(", "),
      html: renderWorkspaceEmail({
        key,
        values,
        footer: org.customEmailFooter,
        details:
          key === "booking_reservation"
            ? ["2 × Camera kit", "1 × Wireless microphone"]
            : [],
      }).html,
    };
  });

  function fixed(
    title: string,
    category: string,
    trigger: string,
    recipients: string,
    conditions: string,
    variables: string,
    content: string | Promise<string>,
    useText = false
  ) {
    items.push({
      title,
      category,
      trigger,
      recipients,
      conditions,
      variables,
      html: useText
        ? renderEmailMessage({
            subject: title,
            body: content as string,
            origin,
          }).html
        : content,
    });
  }

  fixed(
    "Account invitation",
    "Account",
    "Staff invite a user or resend an invitation.",
    "Invited address.",
    "Fixed application email. Signed, expiring invitation link.",
    "Workspace, inviter, invitee, invitation URL and optional message/footer.",
    invitationTemplateString({
      token: "preview-only",
      extraMessage: "Welcome to the lab.",
      invite: {
        id: "sample",
        inviteeEmail: person.email,
        organization: org,
        inviter: person,
      } as never,
    })
  );
  fixed(
    "Password recovery",
    "Authentication",
    "An eligible non-SSO account requests password recovery.",
    "Verified account address.",
    "Supabase issues the token and code. IOIO Lab delivers this email; workspace toggles do not apply.",
    "Recovery URL and one-time code.",
    passwordResetHtmlEmail({
      resetUrl: `${origin}/forgot-password?type=recovery&token_hash=preview-only`,
      otp: "000000",
    })
  );
  fixed(
    "Verify new email address",
    "Authentication",
    "An eligible signed-in user requests an address change.",
    "Proposed new address.",
    "Supabase issues the verification code. IOIO Lab delivers it.",
    "Account name and one-time code.",
    changeEmailAddressHtmlEmail("000000", person)
  );
  fixed(
    "Role changed",
    "Account",
    "Staff or Owner completes an authorized role change.",
    "Affected member.",
    "Fixed role-change email; Staff also receive application feedback.",
    "Workspace, previous role, new role, recipient, footer.",
    roleChangeTemplateString({
      orgName: org.name,
      previousRole: "Student",
      newRole: "Staff",
      recipientEmail: person.email,
      customEmailFooter: org.customEmailFooter,
    })
  );

  for (const flow of Object.keys(
    authEmailTypes
  ) as (keyof typeof authEmailTypes)[]) {
    const message = renderSupabaseAuthEmail(flow, origin, true);
    fixed(
      message.subject,
      "Supabase Auth",
      flow,
      "Account holder",
      "Proposed self-hosted template with synthetic values.",
      "One-time code or confirmation URL",
      message.html
    );
  }
  fixed(
    "Personal staff message",
    "Staff communication",
    "Staff confirm an individual send.",
    "Selected student",
    "Requires a confirmed monitored lab mailbox.",
    "First name, subject and message",
    renderStaffMessage({
      subject: "A message for {{firstName}}",
      body: "Hi {{firstName}},\n\nPlease pick up your project materials on Friday.",
      firstName: "Alex",
      origin,
    }).html
  );
  const inactivityWarning = renderInactivityWarning(
    new Date("2030-01-31T12:00:00Z"),
    origin
  );
  fixed(
    "Inactivity warning",
    "Account lifecycle",
    "Account enters its warning window.",
    "Eligible student",
    "Requires explicit lifecycle activation.",
    "Scheduled removal date",
    inactivityWarning.html
  );
  expect(inactivityWarning.text).toContain(
    "24-calendar-month inactivity policy"
  );
  for (const [title, trigger, recipients, conditions, variables, body] of [
    [
      "Ownership received",
      "Workspace ownership transfer succeeds.",
      "New owner.",
      "Fixed application email.",
      "Workspace, owner names and footer.",
      newOwnerEmailText({
        newOwnerName: "Alex Example",
        workspaceName: org.name,
        subscriptionTransferred: true,
      }),
    ],
    [
      "Ownership transferred",
      "Workspace ownership transfer succeeds.",
      "Previous owner.",
      "Fixed application email.",
      "Workspace, owner names and footer.",
      previousOwnerEmailText({
        previousOwnerName: "Alex Example",
        newOwnerName: "IOIO Staff",
        workspaceName: org.name,
        subscriptionTransferred: true,
      }),
    ],
    [
      "Account deletion requested",
      "A member requests deletion.",
      "Configured administrator.",
      "Fixed support email.",
      "Account name and email.",
      "Alex Example requested deletion of their account.",
    ],
    [
      "Account deletion request received",
      "A member requests deletion.",
      "Requesting member.",
      "Fixed confirmation.",
      "Account name and email.",
      "We received your account deletion request.",
    ],
    [
      "Account deleted",
      "An authorized deletion completes.",
      "Former account address.",
      "Fixed application notice.",
      "Account name.",
      "Your account has been deleted.",
    ],
    [
      "Welcome follow-up",
      "Onboarding completes with onboarding email enabled.",
      "New member.",
      "Feature-controlled; public IOIO signup may finish onboarding without this route.",
      "Account name and reply address.",
      "Welcome to IOIO Lab. Tell us how we can help you get started.",
    ],
    [
      "Ownership transfer support alert",
      "An ownership transfer has an operational exception.",
      "Configured support or administrator.",
      "Conditional operational email.",
      "Workspace and subscription-transfer result.",
      "Review the IOIO Lab ownership transfer.",
    ],
    [
      "Return requested early",
      "Staff shorten a loan for a course conflict.",
      "Current borrower.",
      "Operational action, distinct from optional return reminders.",
      "Item, course title, start, previous and new return dates, My Loans link.",
      "The camera kit is needed for Interaction Design workshop. Please return it by 25 September.",
    ],
    [
      "Card access review batch",
      "Staff explicitly send selected card requests.",
      "Selected Staff reviewer.",
      "Manual review action, fixed template. Contains private card identifiers.",
      "Reviewer, applicant names/emails and card numbers.",
      "Please review two IOIO Lab card access requests.",
    ],
    [
      "Found item report",
      "A QR visitor reports an asset found.",
      "Workspace or configured support recipients.",
      "Linked and unlinked QR variants.",
      "Asset or QR identifier, finder contact, location and message.",
      "A camera kit was found at the lab entrance.",
    ],
    [
      "Found item acknowledgement",
      "A finder provides contact and a report is accepted.",
      "Finder.",
      "Requires a supplied email address.",
      "Asset or QR identifier and report details.",
      "Thank you for reporting the found camera kit.",
    ],
    [
      "Booking reverted to draft",
      "A reserved booking is reverted.",
      "Resolved booking recipients.",
      "Fixed booking notification.",
      "Booking, custodian, dates, reason and footer.",
      "Interaction Design workshop was reverted to draft.",
    ],
    [
      "Staff message about a booking",
      "Authorized Staff submit the booking email form.",
      "Server-resolved booking recipient.",
      "Manual, not an automatic template.",
      "Staff-entered subject and message.",
      "Please collect the camera kit at the lab desk.",
    ],
    [
      "Feedback received",
      "A signed-in user submits feedback.",
      "Configured feedback recipient.",
      "Operational notification.",
      "Feedback type, title, body, sender and diagnostic metadata.",
      "New feedback about the IOIO Lab booking page.",
    ],
    [
      "Unpaid invoice administration alert",
      "Stripe reports invoice unpaid, overdue, or resolved.",
      "Configured billing administrator.",
      "Requires Stripe and an administrator email.",
      "Customer, invoice, dates and Stripe data.",
      "Review a subscription invoice in the billing dashboard.",
    ],
    [
      "Add-on checkout support alert",
      "An audit or barcode add-on cannot be linked during workspace setup.",
      "Configured support or administrator.",
      "Conditional billing exception.",
      "Workspace, add-on and checkout identifiers.",
      "An add-on could not be linked to the requested workspace.",
    ],
  ])
    fixed(
      title,
      "Other application mail",
      trigger,
      recipients,
      `Representative sample. ${conditions}`,
      variables,
      body,
      true
    );

  for (const [title, trigger] of [
    ["Audit assignment", "Auditor assigned."],
    ["Audit cancelled", "Audit cancelled."],
    ["Audit completed", "Audit finished."],
    ["Audit reminder", "Due-date job executes."],
    ["Audit overdue", "Overdue job executes."],
  ]) {
    fixed(
      title,
      "Operational",
      trigger,
      "Assigned auditors and configured audit recipients as applicable.",
      "Fixed audit template behind the relevant audit feature; scheduled variants are state-gated.",
      "Audit, dates, asset count, creator, completion data, audit link and footer.",
      auditUpdatesTemplateString({
        heading: title,
        assetCount: 6,
        prefs,
        audit: {
          id: "sample",
          organizationId: "sample-team",
          name: "Lab inventory audit",
          description: "Check production kits.",
          dueDate: due,
          organization: org,
          _count: { assets: 6 },
          createdBy: person,
        },
      })
    );
  }
  fixed(
    "Asset reminder",
    "Operational",
    "An eligible one-time or recurring asset reminder runs.",
    "Members on the reminder; Owner fallback for disconnected members.",
    "Scheduled and workspace-scoped.",
    "Asset, due reminder, note, recipient and workspace footer.",
    assetAlertEmailHtmlString({
      user: person,
      asset: {
        id: "sample-asset",
        title: "Camera kit",
        mainImage: null,
        mainImageExpiration: null,
      },
      reminder: {
        name: "Battery maintenance",
        message: "Charge the spare battery.",
        alertDateTime: due,
      } as never,
      workspaceName: org.name,
      customEmailFooter: org.customEmailFooter,
    })
  );
  const stock = {
    assetTitle: "Solder",
    available: 2,
    minQuantity: 5,
    unitOfMeasure: "reels",
    assetId: "sample-asset",
    organizationName: org.name,
  };
  fixed(
    "Low stock",
    "Operational",
    "Quantity crosses below alert threshold.",
    "Configured stock recipients.",
    "Crossing, not every quantity edit.",
    "Item, available quantity, minimum, unit, workspace and asset link.",
    lowStockAlertHtml(stock)
  );
  fixed(
    "Stock recovered",
    "Operational",
    "Quantity recovers above the configured threshold.",
    "Configured stock recipients.",
    "Crossing, not every quantity edit.",
    "Item, available quantity, minimum, unit, workspace and asset link.",
    lowStockRecoveredHtml(stock)
  );

  const trial = { ...person, hasPaymentMethod: true, trialEndDate: due, prefs };
  const billing: Array<[string, string, () => Promise<unknown>]> = [
    [
      "Team trial welcome",
      "Trial begins",
      () => sendTeamTrialWelcomeEmail(person),
    ],
    [
      "Team trial ends soon",
      "Scheduled before expiry",
      () => sendTrialEndsSoonEmail({ ...trial, planName: "Team" }),
    ],
    [
      "Audit trial welcome",
      "Audit add-on trial begins",
      () => sendAuditTrialWelcomeEmail(trial),
    ],
    [
      "Audit trial ends soon",
      "Scheduled before Audit trial expiry",
      () => sendAuditTrialEndsSoonEmail(trial),
    ],
    [
      "Audit trial ends tomorrow",
      "Scheduled the day before Audit trial expiry",
      () => sendAuditTrialEndsTomorrowEmail(trial),
    ],
    [
      "Barcode trial welcome",
      "Barcode add-on trial begins",
      () => sendBarcodeTrialWelcomeEmail(trial),
    ],
    [
      "Barcode trial ends soon",
      "Scheduled before Barcode trial expiry",
      () => sendBarcodeTrialEndsSoonEmail(trial),
    ],
    [
      "Barcode trial ends tomorrow",
      "Scheduled the day before Barcode trial expiry",
      () => sendBarcodeTrialEndsTomorrowEmail(trial),
    ],
    [
      "Subscription granted",
      "A subscription becomes active",
      () =>
        sendSubscriptionGrantedEmail({
          customerName: "Alex Example",
          subscriptionName: "Team",
          email: person.email,
        }),
    ],
    [
      "Invoice unpaid or overdue",
      "A Stripe invoice needs attention",
      () =>
        sendUnpaidInvoiceUserEmail({
          customerEmail: person.email,
          customerName: "Alex Example",
          subscriptionName: "Team",
          amountDue: "$25.00",
          dueDate: "25 September",
          subject: "Action needed: invoice overdue",
        }),
    ],
  ];
  for (const [title, trigger, invoke] of billing) {
    await invoke();
    const [message] = vi.mocked(sendEmail).mock.lastCall ?? [];
    expect(message?.html).toBeTruthy();
    fixed(
      title,
      "Conditional upstream billing",
      trigger,
      "Account holder or billing contact.",
      "Only on Stripe-enabled deployments with the relevant capability and applicable billing state.",
      "Customer, plan or add-on, trial end or invoice, payment method state and account links.",
      message!.html!
    );
  }

  const output = process.env.IOIO_EMAIL_PREVIEW_DIR;
  const logo = output
    ? await readFile(
        join(process.cwd(), "public/static/images/ioio-logo-white.png")
      )
    : null;
  if (output) await mkdir(output, { recursive: true });
  const rows: string[] = [];
  for (const [index, entry] of items.entries()) {
    const raw = await entry.html;
    const html =
      raw.includes("This message was sent personally") ||
      raw.includes("includes a personal message from IOIO Lab Staff")
        ? raw
        : finalizeEmailMessage({
            subject: entry.title,
            text: "",
            html: raw,
            origin,
          }).html;
    expect(html).not.toContain("support@example.invalid");
    expect(html).toMatch(/<html[\s>]/i);
    const file = `${index + 1}-${entry.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")}.html`;
    if (output && logo) {
      // The offline review keeps the actual logo and never points at a live recipient or real token.
      await writeFile(
        join(output, file),
        html.replaceAll(
          `${origin}/static/images/ioio-logo-white.png`,
          `data:image/png;base64,${logo.toString("base64")}`
        )
      );
      rows.push(
        `<tr><th><a href="${file}">${escapeEmailHtml(
          entry.title
        )}</a></th><td>${escapeEmailHtml(
          entry.category
        )}</td><td>${escapeEmailHtml(entry.trigger)}</td><td>${escapeEmailHtml(
          entry.recipients
        )}</td><td>${escapeEmailHtml(
          entry.conditions
        )}</td><td>${escapeEmailHtml(entry.variables)}</td></tr>`
      );
    }
  }
  if (output) {
    await writeFile(
      join(output, "index.html"),
      `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>IOIO Lab email inventory</title><style>body{font:15px/1.5 system-ui,sans-serif;color:#252124;margin:32px auto;padding:0 16px;max-width:1280px}table{border-collapse:collapse;min-width:880px}td,th{padding:10px;text-align:left;vertical-align:top;border-bottom:1px solid #ddd}a{color:#990020}.scroll{overflow:auto}</style><h1>IOIO Lab email inventory and previews</h1><p>Open any notification to see its synthetic example. Workspace messages use the delivery renderer. Fixed templates are rendered from application code where available. Rows marked representative or illustrative show sample content. Auth provider templates require an isolated delivery test.</p><div class="scroll"><table><thead><tr><th>Notification and preview</th><th>Category</th><th>Trigger</th><th>Recipients</th><th>Delivery conditions</th><th>Variables or content</th></tr></thead><tbody>${rows.join(
        ""
      )}</tbody></table></div></html>`
    );
  }
});

it("keeps IOIO branding and the workspace footer on fixed lab messages", async () => {
  const ownerReceived = newOwnerEmailText({
    newOwnerName: "Alex Example",
    workspaceName: org.name,
    subscriptionTransferred: true,
  });
  const ownerTransferred = previousOwnerEmailText({
    previousOwnerName: "Alex Example",
    newOwnerName: "IOIO Staff",
    workspaceName: org.name,
    subscriptionTransferred: true,
  });
  const roleChange = await roleChangeTemplateString({
    orgName: org.name,
    previousRole: "Student",
    newRole: "Staff",
    recipientEmail: person.email,
    customEmailFooter: org.customEmailFooter,
  });
  const stockAlert = await lowStockAlertHtml({
    assetTitle: "Solder",
    available: 2,
    minQuantity: 5,
    unitOfMeasure: "reels",
    assetId: "sample-asset",
    organizationName: org.name,
    customEmailFooter: org.customEmailFooter,
  });
  expect(ownerReceived).toContain("IOIO Lab Staff");
  expect(ownerReceived).not.toContain("Shelf");
  expect(ownerTransferred).toContain("IOIO Lab Staff");
  expect(ownerTransferred).not.toContain("Shelf");
  expect(roleChange).toContain("IOIO Lab Staff");
  expect(roleChange).not.toContain("Shelf");
  expect(stockAlert).toContain("IOIO Lab Staff");
  expect(stockAlert).toContain("Questions? Visit the lab desk.");
});
