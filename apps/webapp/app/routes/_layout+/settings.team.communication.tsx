import { createHash } from "node:crypto";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, data, useActionData, useLoaderData } from "react-router";
import { z } from "zod";
import { db } from "~/database/db.server";
import {
  monitoredReplyAddress,
  triggerEmail,
} from "~/emails/email.worker.server";
import { renderStaffMessage } from "~/modules/ioio-communication/personal";
import { requireIoioStaffAccess } from "~/modules/ioio-staff/access.server";
import { SERVER_URL } from "~/utils/env";

const recipientSchema = z
  .string()
  .email()
  .refine((value) => !/\.(invalid|test|example)$/iu.test(value));
async function getStudents(organizationId: string, ids?: string[]) {
  return db.user.findMany({
    where: {
      deletedAt: null,
      ...(ids && { id: { in: ids } }),
      userOrganizations: {
        some: { organizationId, roles: { equals: ["SELF_SERVICE"] } },
      },
    },
    select: { id: true, firstName: true, lastName: true, email: true },
    orderBy: [{ firstName: "asc" }, { id: "asc" }],
  });
}

export const meta = () => [{ title: "Student email | IOIO Lab" }];

export async function loader(args: LoaderFunctionArgs) {
  const { organizationId, userId } = await requireIoioStaffAccess(args);
  const [students, history] = await Promise.all([
    getStudents(organizationId),
    db.ioioStaffMailSubmission.findMany({
      where: { organizationId, senderId: userId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        recipientId: true,
        createdAt: true,
        status: true,
        test: true,
      },
    }),
  ]);
  return {
    students,
    history,
    enabled: Boolean(monitoredReplyAddress()),
    selected: new URL(args.request.url).searchParams.get("student"),
  };
}

export async function action(args: ActionFunctionArgs) {
  const { organizationId, userId } = await requireIoioStaffAccess(args);
  const fail = (message: string, status = 400) =>
    data({ kind: "error" as const, message }, { status });
  if (args.request.headers.get("origin") !== new URL(SERVER_URL).origin)
    return fail("Invalid request origin.", 403);
  const form = await args.request.formData();
  const input = z
    .object({
      ids: z.array(z.string().min(1).max(128)).min(1).max(20),
      subject: z.string().max(200),
      body: z.string().max(5000),
      intent: z.enum(["preview", "test", "send"]),
    })
    .safeParse({
      ids: [...new Set(form.getAll("students"))],
      subject: form.get("subject"),
      body: form.get("body"),
      intent: form.get("intent"),
    });
  if (!input.success)
    return fail("Select 1–20 students and enter a subject and message.");
  const { ids, subject, body, intent } = input.data;
  const students = await getStudents(organizationId, ids);
  if (
    students.length !== ids.length ||
    students.some(({ email }) => !recipientSchema.safeParse(email).success)
  )
    return fail("One or more recipients are unavailable.", 403);
  if (
    new Set(students.map(({ email }) => email.toLowerCase())).size !==
    students.length
  )
    return fail("Selected student records share an email address.");
  let previews;
  try {
    previews = students.map((student) => ({
      id: student.id,
      email: student.email,
      ...renderStaffMessage({
        subject,
        body,
        firstName: student.firstName,
        origin: SERVER_URL,
      }),
    }));
  } catch {
    return fail(
      "Enter a one-line subject, a message, and use only {{firstName}} for personalization."
    );
  }
  const digest = (value: unknown) =>
    createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const fingerprint = digest([
    organizationId,
    userId,
    previews.map(({ id, email, subject, text }) => [id, email, subject, text]),
  ]);
  if (intent === "preview")
    return {
      kind: "preview" as const,
      previews,
      fingerprint,
      ids,
      subject,
      body,
    };
  if (!monitoredReplyAddress())
    return fail(
      "A monitored reply mailbox must be configured before sending.",
      403
    );
  if (
    form.get("fingerprint") !== fingerprint ||
    (intent === "send" && form.get("confirm") !== "yes")
  )
    return fail("Preview the current message and confirm sending.");
  const test = intent === "test";
  const actor = test
    ? await db.user.findUnique({
        where: { id: userId },
        select: { email: true },
      })
    : null;
  if (test && !recipientSchema.safeParse(actor?.email).success)
    return fail("Your account has no usable test email address.");
  const now = new Date();
  const messages = (test ? previews.slice(0, 1) : previews).map((preview) => ({
    ...preview,
    to: test ? actor!.email : preview.email,
    submissionId: digest([
      organizationId,
      test ? userId : preview.id,
      test,
      now.toISOString().slice(0, 10),
      preview.subject,
      preview.text,
    ]),
  }));
  const reserved = await db
    .$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${`ioio-mail:${organizationId}`}))`;
      const recent = await tx.ioioStaffMailSubmission.count({
        where: {
          organizationId,
          senderId: userId,
          createdAt: { gte: new Date(now.getTime() - 3_600_000) },
        },
      });
      if (recent + messages.length > 30) return false;
      await tx.ioioStaffMailSubmission
        .createMany({
          data: messages.map(({ submissionId, id }) => ({
            id: submissionId,
            organizationId,
            senderId: userId,
            recipientId: test ? userId : id,
            test,
            status: "Submitting",
          })),
          skipDuplicates: true,
        })
        .then(({ count }) => {
          if (count !== messages.length) throw new DuplicateSubmission();
        });
      return true;
    })
    .catch((cause) => {
      if (cause instanceof DuplicateSubmission) return false;
      throw cause;
    });
  if (!reserved)
    return fail(
      "The send limit was reached or this message was already submitted today.",
      429
    );
  for (const { submissionId, to, subject, text, html } of messages) {
    const status = await triggerEmail({
      to,
      subject,
      text,
      html,
      communication: { kind: "personal" },
    }).then(
      () => "Accepted by SMTP",
      () => "Submission unconfirmed"
    );
    await db.ioioStaffMailSubmission.update({
      where: { id: submissionId, organizationId },
      data: { status },
    });
  }
  return {
    message: "Submission finished. See the status for each recipient below.",
  };
}

class DuplicateSubmission extends Error {}

export default function Communication() {
  const { students, history, enabled, selected } =
    useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const preview = result?.kind === "preview" ? result : null;
  return (
    <section className="space-y-5">
      <h1 className="text-xl font-semibold">Student email</h1>
      {!enabled && (
        <p>
          Sending is disabled while the laboratory reply mailbox is being
          confirmed.
        </p>
      )}
      <Form method="post" className="grid gap-3">
        <label>
          Students
          <select
            name="students"
            multiple
            required
            size={8}
            className="block w-full rounded border p-2"
            defaultValue={preview?.ids ?? (selected ? [selected] : [])}
          >
            {students.map((student) => (
              <option key={student.id} value={student.id}>
                {student.firstName} {student.lastName} ({student.email})
              </option>
            ))}
          </select>
        </label>
        <label>
          Subject
          <input
            className="block w-full rounded border p-2"
            name="subject"
            required
            maxLength={200}
            defaultValue={preview?.subject}
          />
        </label>
        <label>
          Message
          <textarea
            className="block w-full rounded border p-2"
            name="body"
            required
            maxLength={5000}
            rows={6}
            defaultValue={preview?.body}
          />
        </label>
        <p>
          Use {"{{firstName}}"} for the student’s first name. Each student
          receives a separate email.
        </p>
        <button
          className="justify-self-start rounded bg-primary px-4 py-2 text-white"
          name="intent"
          value="preview"
        >
          Preview
        </button>
      </Form>
      {preview && (
        <Form method="post" className="space-y-3">
          {preview.ids.map((id) => (
            <input key={id} type="hidden" name="students" value={id} />
          ))}
          <input type="hidden" name="subject" value={preview.subject} />
          <input type="hidden" name="body" value={preview.body} />
          <input type="hidden" name="fingerprint" value={preview.fingerprint} />
          {preview.previews.map((message) => (
            <details key={message.id}>
              <summary>{message.email}</summary>
              <iframe
                className="h-96 w-full"
                sandbox=""
                title={message.email}
                srcDoc={message.html}
              />
              <pre className="whitespace-pre-wrap">{message.text}</pre>
            </details>
          ))}
          <label className="block">
            <input type="checkbox" name="confirm" value="yes" /> Confirm sending
            to {preview.ids.length} students
          </label>
          <button
            disabled={!enabled}
            className="rounded border px-3 py-2"
            name="intent"
            value="test"
          >
            Send test to me
          </button>{" "}
          <button
            disabled={!enabled}
            className="rounded bg-primary px-3 py-2 text-white"
            name="intent"
            value="send"
          >
            Send individual emails
          </button>
        </Form>
      )}
      {result && "message" in result && <p role="status">{result.message}</p>}
      <h2 className="font-semibold">Your submission history</h2>
      <ul>
        {history.map((item) => (
          <li key={item.id}>
            {new Date(item.createdAt).toISOString()} ·{" "}
            {item.test
              ? "Test to me"
              : students.find(({ id }) => id === item.recipientId)?.email ??
                "Former student"}{" "}
            · {item.status}
          </li>
        ))}
      </ul>
    </section>
  );
}
