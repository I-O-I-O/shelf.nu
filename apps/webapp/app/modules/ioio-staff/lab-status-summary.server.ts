import type { Organization, OrganizationRoles } from "@prisma/client";
import { countPendingHandbookReviews } from "~/modules/ioio-handbook/service.server";

export async function getLabStatusHandbookReviewCount({
  organizationId,
  role,
  currentOrganization,
}: {
  organizationId: string;
  role: OrganizationRoles;
  currentOrganization: Pick<Organization, "type">;
}) {
  if (
    (role !== "ADMIN" && role !== "OWNER") ||
    currentOrganization.type === "PERSONAL"
  ) {
    return null;
  }
  return countPendingHandbookReviews(organizationId);
}
