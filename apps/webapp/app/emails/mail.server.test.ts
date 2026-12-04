import { expect, it, vi } from "vitest";
import { scheduler } from "~/utils/scheduler.server";
import { triggerEmail } from "./email.worker.server";
import { sendEmail } from "./mail.server";

// why: inject a provider failure without sending email and observe the expected recovery path.
vi.mock("./email.worker.server", () => ({ triggerEmail: vi.fn() }));
// why: exercise queue submission without starting workers or opening a database connection.
vi.mock("~/utils/scheduler.server", () => ({
  QueueNames: { emailQueue: "email-queue" },
  scheduler: { send: vi.fn().mockResolvedValue("job") },
}));

it("queues the same payload once when immediate delivery fails", async () => {
  vi.mocked(triggerEmail).mockRejectedValueOnce(new Error("SMTP unavailable"));
  const email = {
    to: "lab@example.test",
    subject: "Lab notice",
    text: "Sample text",
  };
  sendEmail(email);
  await vi.waitFor(() => {
    expect(scheduler.send).toHaveBeenCalledExactlyOnceWith(
      "email-queue",
      email,
      expect.objectContaining({ retryLimit: 15, retryDelay: 60 })
    );
  });
});
