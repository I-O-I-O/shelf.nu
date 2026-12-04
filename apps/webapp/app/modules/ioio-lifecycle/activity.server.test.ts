import { beforeEach, expect, it, vi } from "vitest";

const updateMany = vi.hoisted(() => vi.fn());

// why: the activity recorder's contract is its throttled, self-only database predicate.
vi.mock("~/database/db.server", () => ({
  db: { user: { updateMany } },
}));

import { recordIoioActivity } from "./activity.server";

beforeEach(() => updateMany.mockReset());

it.each([
  ["web", "ioioLastWebActiveAt"],
  ["companion", "ioioLastCompanionActiveAt"],
] as const)(
  "records throttled %s activity only for the signed-in user",
  async (source, field) => {
    await recordIoioActivity("student-1", source);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: "student-1",
        deletedAt: null,
        OR: [{ [field]: null }, { [field]: { lt: expect.any(Date) } }],
      },
      data: { [field]: expect.any(Date) },
    });
  }
);
