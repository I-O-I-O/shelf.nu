/** Synthetic values shared by Settings preview, test send, and the audit gallery. */
export function sampleEmailValues(organizationName: string) {
  return {
    organizationName,
    displayName: "Alex Student",
    studentName: "Alex Student",
    studentEmail: "alex@example.test",
    approvalYear: "2026-2027",
    bookingName: "Interaction Design workshop",
    assetCount: 3,
    startDate: "20 Sep 2026 at 10:00",
    endDate: "25 Sep 2026 at 16:00",
    itemName: "Makey Makey Kit",
    unitNumber: " #003",
    dueDate: "25 Sep 2026 at 16:00",
    ioioOpeningHours: "Monday–Friday, 09:00–16:00",
    pickupLocation: "IOIO Lab collection desk",
    pickupHours: "Monday–Friday, 09:00–16:00",
    staffComment: "\n\nStaff note: Contact the lab desk if you have questions.",
    bookingUrl: "https://ioio.example.test/ioio/loans",
  };
}
