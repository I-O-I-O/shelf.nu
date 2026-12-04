export type EmailTemplateCategory =
  | "Borrowing"
  | "Returns"
  | "Extensions"
  | "Account"
  | "Operational";

export const EMAIL_TEMPLATE_CATEGORY_ORDER: EmailTemplateCategory[] = [
  "Borrowing",
  "Returns",
  "Extensions",
  "Account",
  "Operational",
];

export type EmailTemplateDefinition = {
  key: string;
  name: string;
  description: string;
  category: EmailTemplateCategory;
  subject: string;
  body: string;
  variables: string[];
  editable: boolean;
  canDisable: boolean;
};

export const EMAIL_TEMPLATE_DEFINITIONS = [
  {
    key: "booking_reservation",
    name: "Course reservation created",
    description:
      "Sent when a planned course or workshop reservation is created.",
    category: "Borrowing",
    subject: "Course reservation created: {{bookingName}}",
    body: "Hi {{displayName}},\n\nYour course reservation {{bookingName}} has been created.\n\nDates: {{startDate}} to {{endDate}}\nItems: {{assetCount}}",
    variables: [
      "displayName",
      "bookingName",
      "assetCount",
      "startDate",
      "endDate",
      "bookingUrl",
      "organizationName",
    ],
    editable: true,
    canDisable: true,
  },
  {
    key: "borrowing_confirmed",
    name: "Borrowing confirmed",
    description:
      "Sent after a direct IOIO checkout or a prepared pickup is confirmed.",
    category: "Borrowing",
    subject: "Borrowing confirmed: {{bookingName}}",
    body: "Hi {{displayName}},\n\nYou’ve checked out {{bookingName}}. Please return the equipment by {{endDate}}.",
    variables: ["displayName", "bookingName", "endDate"],
    editable: true,
    canDisable: true,
  },
  {
    key: "booking_completed",
    name: "Return confirmation",
    description: "Sent after equipment is checked back in successfully.",
    category: "Returns",
    subject: "Return confirmed: {{bookingName}}",
    body: "Hi {{displayName}},\n\nYour return of {{bookingName}} has been recorded.\n\nThank you.",
    variables: ["displayName", "bookingName", "bookingUrl", "organizationName"],
    editable: true,
    canDisable: true,
  },
  {
    key: "booking_overdue",
    name: "Overdue return",
    description: "Sent when equipment passes its expected return date.",
    category: "Returns",
    subject: "Return overdue: {{bookingName}}",
    body: "Hi {{displayName}},\n\nYour borrowing period for {{bookingName}} has passed its return date.\n\nReturn by: {{endDate}}\n\nPlease return the equipment or request an extension from My Loans.",
    variables: [
      "displayName",
      "bookingName",
      "endDate",
      "bookingUrl",
      "organizationName",
    ],
    editable: true,
    canDisable: true,
  },
  {
    key: "booking_cancelled",
    name: "Course reservation cancelled",
    description:
      "Sent when a planned course or workshop reservation is cancelled.",
    category: "Borrowing",
    subject: "Course reservation cancelled: {{bookingName}}",
    body: "Hi {{displayName}},\n\nYour course reservation {{bookingName}} was cancelled.",
    variables: ["displayName", "bookingName", "bookingUrl", "organizationName"],
    editable: true,
    canDisable: true,
  },
  {
    key: "booking_extended",
    name: "Extension approved",
    description: "Sent when a requested return-date extension is approved.",
    category: "Extensions",
    subject: "Extension approved: {{bookingName}}",
    body: "Hi {{displayName}},\n\nYour extension for {{bookingName}} has been approved.\n\nNew return date: {{endDate}}",
    variables: [
      "displayName",
      "bookingName",
      "endDate",
      "bookingUrl",
      "organizationName",
    ],
    editable: true,
    canDisable: true,
  },
  {
    key: "booking_deleted",
    name: "Reservation removed",
    description:
      "Sent when a reservation is removed from the planning calendar.",
    category: "Operational",
    subject: "Reservation removed: {{bookingName}}",
    body: "Hi {{displayName}},\n\nYour course reservation {{bookingName}} was removed from the planning calendar.",
    variables: ["displayName", "bookingName", "bookingUrl", "organizationName"],
    editable: true,
    canDisable: true,
  },
  {
    key: "booking_updated",
    name: "Course reservation updated",
    description:
      "Sent when dates, equipment, or details change on a reservation.",
    category: "Borrowing",
    subject: "Course reservation updated: {{bookingName}}",
    body: "Hi {{displayName}},\n\nYour course reservation {{bookingName}} has been updated.\n\nPlease review the new details in IOIO Lab.",
    variables: ["displayName", "bookingName", "bookingUrl", "organizationName"],
    editable: true,
    canDisable: true,
  },
  {
    key: "booking_checkin_reminder",
    name: "Return reminder",
    description: "Sent before equipment is due back.",
    category: "Returns",
    subject: "Return reminder: {{itemName}}",
    body: "Hi {{displayName}},\n\n{{itemName}}{{unitNumber}} is due back on {{dueDate}}.\n\nPlease return it by then, or request an extension from My Loans.\n\n{{ioioOpeningHours}}",
    variables: [
      "displayName",
      "itemName",
      "unitNumber",
      "dueDate",
      "ioioOpeningHours",
      "bookingUrl",
      "organizationName",
    ],
    editable: true,
    canDisable: true,
  },
  {
    key: "booking_checkout_reminder",
    name: "Borrowing reminder",
    description:
      "Sent when equipment is ready for the planned borrowing period.",
    category: "Borrowing",
    subject: "Borrowing reminder: {{bookingName}}",
    body: "Hi {{displayName}},\n\nYour planned borrowing period for {{bookingName}} starts on {{startDate}}.\n\nPlease collect the equipment during IOIO Lab opening hours.",
    variables: [
      "displayName",
      "bookingName",
      "startDate",
      "bookingUrl",
      "organizationName",
    ],
    editable: true,
    canDisable: true,
  },
  {
    key: "ready_for_pickup",
    name: "Ready for pickup",
    description: "Sent when Staff has prepared equipment for collection.",
    category: "Borrowing",
    subject: "{{itemName}} is ready for pickup",
    body: "Hi {{displayName}},\n\n{{itemName}}{{unitNumber}} is ready for pickup.\n\nPickup location: {{pickupLocation}}\nPickup hours: {{pickupHours}}{{staffComment}}",
    variables: [
      "displayName",
      "itemName",
      "unitNumber",
      "pickupLocation",
      "pickupHours",
      "staffComment",
    ],
    editable: true,
    canDisable: true,
  },
  {
    key: "extension_requested",
    name: "Extension requested",
    description: "Sent to the borrower after this extension event.",
    category: "Extensions",
    subject: "Extension requested: {{bookingName}}",
    body: "Hi {{displayName}},\n\nYour extension request for {{bookingName}} was sent to IOIO Lab Staff. Your current due date remains {{endDate}} while the request is under review.",
    variables: ["displayName", "bookingName", "endDate"],
    editable: true,
    canDisable: true,
  },
  {
    key: "extension_rejected",
    name: "Extension declined",
    description: "Sent to the borrower after this extension event.",
    category: "Extensions",
    subject: "Extension declined: {{bookingName}}",
    body: "Hi {{displayName}},\n\nYour extension request for {{bookingName}} was declined. Please return the equipment by {{endDate}}.{{staffComment}}",
    variables: ["displayName", "bookingName", "endDate", "staffComment"],
    editable: true,
    canDisable: true,
  },
  {
    key: "annual_access_requested",
    name: "Annual access requested",
    description: "Sent to the student after this access or loan decision.",
    category: "Account",
    subject: "IOIO access approval requested",
    body: "Hi {{displayName}},\n\nIOIO Lab Staff will review your request. You can check its status in your account.",
    variables: ["displayName"],
    editable: true,
    canDisable: true,
  },
  {
    key: "annual_access_staff_request",
    name: "Staff access request alert",
    description:
      "Sent to active Staff when a student submits a new annual laboratory access request.",
    category: "Operational",
    subject: "Annual laboratory access request from {{studentName}}",
    body: "A student has requested annual borrowing access for {{approvalYear}}.\n\nStudent: {{studentName}} ({{studentEmail}})\n\nReview the request in IOIO Lab Staff settings.",
    variables: [
      "organizationName",
      "studentName",
      "studentEmail",
      "approvalYear",
    ],
    editable: true,
    canDisable: true,
  },
  {
    key: "annual_access_approved",
    name: "Annual access approved or restored",
    description: "Sent to the student after this access or loan decision.",
    category: "Account",
    subject: "IOIO Lab borrowing access approved",
    body: "Hi {{displayName}},\n\nYour borrowing approval is valid until {{endDate}}. You can now borrow equipment.",
    variables: ["displayName", "endDate"],
    editable: true,
    canDisable: true,
  },
  {
    key: "annual_access_declined",
    name: "Annual access declined",
    description: "Sent to the student after this access or loan decision.",
    category: "Account",
    subject: "IOIO Lab borrowing request declined",
    body: "Hi {{displayName}},\n\nYour borrowing request was declined.{{staffComment}}\n\nContact IOIO Lab Staff if you have questions.",
    variables: ["displayName", "staffComment"],
    editable: true,
    canDisable: true,
  },
  {
    key: "annual_access_revoked",
    name: "Annual access revoked",
    description: "Sent to the student after this access or loan decision.",
    category: "Account",
    subject: "IOIO Lab borrowing approval revoked",
    body: "Hi {{displayName}},\n\nYour borrowing approval was revoked. You can still sign in, return equipment, and request approval again.",
    variables: ["displayName"],
    editable: true,
    canDisable: true,
  },
  {
    key: "account_invitation",
    name: "Account invitation",
    description: "Sent when someone is invited to join the IOIO Lab workspace.",
    category: "Account",
    subject: "You have been invited to {{organizationName}}",
    body: "Hi {{displayName}},\n\nYou have been invited to join {{organizationName}} in IOIO Lab.\n\nUse the invitation link in this email to continue.",
    variables: ["organizationName", "displayName"],
    editable: false,
    canDisable: false,
  },
] satisfies EmailTemplateDefinition[];

export const PASSWORD_RESET_NOTE =
  "Supabase Auth delivers verification and login codes. IOIO Lab emails password recovery links and codes issued by Supabase Auth. These security messages are outside the workspace template controls.";

export function getEmailTemplateDefinition(key: string) {
  return EMAIL_TEMPLATE_DEFINITIONS.find(
    (definition) => definition.key === key
  );
}
