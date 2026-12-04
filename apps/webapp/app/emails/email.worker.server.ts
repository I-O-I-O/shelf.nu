import { transporter } from "~/emails/transporter.server";
import { ShelfError } from "~/utils/error";
import { Logger } from "~/utils/logger";
import { QueueNames, scheduler } from "~/utils/scheduler.server";
import { finalizeEmailMessage } from "./message";
import { emailDeliveryMetadata } from "./redact-email-payload";
import { monitoredReplyAddress } from "./reply-policy.server";
export { monitoredReplyAddress } from "./reply-policy.server";
import type { EmailPayloadType } from "./types";
import { SERVER_URL, SMTP_FROM } from "../utils/env";

/** Domain used for soft-deleted user email addresses */
export const SOFT_DELETED_EMAIL_DOMAIN = "@deleted.shelf.nu";

// every node will execute 5 jobs(teamSize) every 3 minutes(newJobCheckIntervalSeconds),
// increase teamSize if you need better concurrency
// but keep email provider rate limiting and a potential n/w throughput load on postgress in mind
// teamSize of 20-25 is a good limit if we need to scale email throughput in the future
/**
 * Registers the pg-boss worker that processes queued emails
 * (`~/emails/mail.server.ts` pushes onto this queue with `retryLimit: 15`
 * when a synchronous `triggerEmail` attempt fails).
 *
 * why: at-least-once delivery is an accepted trade-off, not a bug. If the
 * process dies AFTER `transporter.sendMail` succeeds but BEFORE pg-boss
 * records the job as completed, the retry loop re-sends the same email on
 * the next attempt — `transporter.sendMail` is not idempotent and pg-boss
 * has no way to know the send already happened. We accept this rare,
 * non-catastrophic duplicate rather than build exactly-once delivery, which
 * would require a dedup store (an idempotency key + a table/cache to check
 * it against) that does not exist today. If duplicate sends become a real
 * user complaint, that dedup store is the fix — not a smaller retryLimit
 * (which would trade duplicates for silently-dropped emails instead).
 */
export const registerEmailWorkers = async () => {
  await scheduler.work<EmailPayloadType>(
    QueueNames.emailQueue,
    { newJobCheckIntervalSeconds: 60 * 3, teamSize: 5, includeMetadata: true },
    async (job) => {
      try {
        await triggerEmail(job.data);
      } catch (cause) {
        // why: pg-boss increments retrycount at fetch time, so with N retries
        // the handler observes retrycount = 0, 1, 2, ... N — the final attempt
        // has retrycount === retrylimit. Using `- 1` here double-logs (fires on
        // both the second-to-last AND the final attempt).
        const isLastRetry =
          job.retrycount != null &&
          job.retrylimit != null &&
          job.retrycount >= job.retrylimit;

        if (isLastRetry) {
          Logger.error(
            new ShelfError({
              cause,
              message: "Email permanently failed after exhausting all retries",
              additionalData: {
                payload: emailDeliveryMetadata(job.data),
                retryCount: job.retrycount,
                retryLimit: job.retrylimit,
              },
              label: "Email",
            })
          );
        }

        throw cause;
      }
    }
  );
};

export const triggerEmail = async ({
  to,
  subject,
  text,
  html,
  from,
  replyTo,
  communication = { kind: "automatic" },
}: EmailPayloadType) => {
  if (to.trim().toLowerCase().endsWith(SOFT_DELETED_EMAIL_DOMAIN)) {
    Logger.warn("Skipping email to a soft-deleted account.");
    return;
  }

  try {
    const sender = SMTP_FROM;
    const address = sender?.match(/<([^<>]+)>$/u)?.[1] ?? sender;
    if (
      !address ||
      !/^[^\s<>@,]+@[^\s<>@,]+\.[^\s<>@,]+$/u.test(address) ||
      address.endsWith(".invalid")
    )
      throw new Error("Missing verified SMTP sender");
    const monitored = monitoredReplyAddress();
    const needsReply =
      communication.kind === "personal" ||
      (communication.kind === "automatic-with-note" && communication.replies);
    if (needsReply && !monitored)
      throw new Error("Monitored reply mailbox is disabled");
    const rendered = finalizeEmailMessage({
      subject,
      text,
      html,
      origin: SERVER_URL,
      communication,
    });
    const result = await transporter.sendMail({
      ...rendered,
      from: { name: "IOIO Lab", address },
      replyTo: needsReply ? monitored : undefined,
      to,
    });
    if (result?.rejected?.length) throw new Error("SMTP rejected recipient");
  } catch (cause) {
    const smtpError = cause as {
      code?: unknown;
      responseCode?: unknown;
    } | null;
    throw new ShelfError({
      cause: null,
      message: "Unable to send email",
      additionalData: {
        smtpCode:
          typeof smtpError?.code === "string" &&
          /^[A-Z0-9_]{1,24}$/u.test(smtpError.code)
            ? smtpError.code
            : undefined,
        smtpResponseCode:
          typeof smtpError?.responseCode === "number"
            ? smtpError.responseCode
            : undefined,
        payload: emailDeliveryMetadata({
          to,
          subject,
          text,
          html,
          from,
          replyTo,
          communication,
        }),
      },
      label: "Email",
    });
  }
};
