import { db } from "~/database/db.server";

export async function recordIoioActivity(
  userId: string,
  source: "web" | "companion"
) {
  const field =
    source === "web" ? "ioioLastWebActiveAt" : "ioioLastCompanionActiveAt";
  const now = new Date();
  await db.user.updateMany({
    where: {
      id: userId,
      deletedAt: null,
      OR: [
        { [field]: null },
        { [field]: { lt: new Date(now.getTime() - 3_600_000) } },
      ],
    },
    data: { [field]: now },
  });
}
