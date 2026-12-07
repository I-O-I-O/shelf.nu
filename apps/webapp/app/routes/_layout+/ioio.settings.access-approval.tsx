import { AnnualAccessApproval } from "./ioio.access-approval";

export { action, loader, meta } from "./ioio.access-approval";

export const handle = { breadcrumb: () => "Access approval" };

export default function AccessApprovalSettings() {
  return <AnnualAccessApproval inSettings />;
}
