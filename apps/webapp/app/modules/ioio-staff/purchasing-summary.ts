export function formatPurchasingMoney(
  value: string | number,
  currency = "SEK"
) {
  const amount = Number(value);
  const normalizedAmount = Number.isFinite(amount) ? amount : 0;
  const hasMinorUnits = Math.abs(normalizedAmount % 1) > 0.000001;
  const formattedAmount = new Intl.NumberFormat("sv-SE", {
    minimumFractionDigits: hasMinorUnits ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(normalizedAmount);
  return `${formattedAmount} ${currency}`;
}

export function getPurchasingSummaryCards({
  amount,
  spent,
  reserved,
  available,
  openRequests,
  currency,
}: {
  amount: string;
  spent: string;
  reserved: string;
  available: string;
  openRequests: number;
  currency: string;
}) {
  return [
    { label: "Annual budget", value: formatPurchasingMoney(amount, currency) },
    { label: "Spent", value: formatPurchasingMoney(spent, currency) },
    { label: "Reserved", value: formatPurchasingMoney(reserved, currency) },
    {
      label: "Available",
      value: formatPurchasingMoney(available, currency),
      prominent: true,
      negative: Number(available) < 0,
    },
    { label: "Open requests", value: String(openRequests) },
  ];
}
