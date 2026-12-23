import type { LabStatus } from "./lab-status.server";

const widgets = [
  {
    id: "overdue",
    label: "Overdue loans",
    count: (status: LabStatus) => status.overdueLoans,
  },
  {
    id: "returns",
    label: "Returns to check",
    count: (status: LabStatus) => status.returnChecks,
  },
  {
    id: "reported-issues",
    label: "Reported issues",
    count: (status: LabStatus) =>
      status.unresolvedReports +
      status.incompleteKits +
      status.generalReports +
      status.returnedWithIssues,
  },
  {
    id: "to-prepare",
    label: "Items to prepare",
    count: (status: LabStatus) =>
      status.preparationTasks + status.pendingBorrowingApprovals,
  },
  {
    id: "cancelled-pickups",
    label: "Cancelled pickups",
    count: (status: LabStatus) => status.cancelledPickups,
  },
  {
    id: "ready-for-pickup",
    label: "Ready for pickup",
    count: (status: LabStatus) => status.readyForPickup,
  },
  {
    id: "access-approvals",
    label: "Student access approvals",
    count: (status: LabStatus) => status.annualAccessApprovals,
  },
  {
    id: "handbook-reviews",
    label: "Handbook reviews",
    count: (_status: LabStatus, pendingHandbookReviews: number | null) =>
      pendingHandbookReviews,
    href: "/handbook/review",
  },
] as const;

export const labStatusWidgets = widgets.map(({ id, label, ...widget }) => ({
  id,
  label,
  href: "href" in widget ? widget.href : `/operations?view=${id}`,
  external: "href" in widget,
}));

export const labStatusOperationViews = widgets.flatMap((widget) =>
  "href" in widget ? [] : [widget.id]
);

export function getLabStatusSummary(
  status: LabStatus,
  pendingHandbookReviews: number | null
) {
  return Object.fromEntries(
    widgets.flatMap(({ id, count }) => {
      const value = count(status, pendingHandbookReviews);
      return value === null ? [] : [[id, value] as const];
    })
  );
}

export function getVisibleLabStatusWidgets(
  summary: ReturnType<typeof getLabStatusSummary>
) {
  return labStatusWidgets.flatMap(({ id, label, href, external }) =>
    external && summary[id] === undefined
      ? []
      : [{ id, label, href, count: summary[id] ?? 0 }]
  );
}
