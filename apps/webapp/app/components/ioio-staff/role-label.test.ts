import { OrganizationRoles } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { ioioRoleLabel } from "./role-label";

describe("ioioRoleLabel", () => {
  it("presents Shelf self-service accounts as Student", () => {
    expect(ioioRoleLabel(OrganizationRoles.SELF_SERVICE)).toBe("Student");
  });

  it("displays Owner and legacy Base distinctly from Staff", () => {
    expect(ioioRoleLabel(OrganizationRoles.ADMIN)).toBe("Staff");
    expect(ioioRoleLabel(OrganizationRoles.BASE)).toBe("Base (legacy)");
    expect(ioioRoleLabel(OrganizationRoles.OWNER)).toBe("Owner");
  });
});
