import { organizationRolesMap } from "~/utils/organization-roles";

export function ioioRoleLabel(role: string) {
  return organizationRolesMap[role] ?? "Unassigned";
}
