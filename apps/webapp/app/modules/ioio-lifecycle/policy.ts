/** Add UTC calendar months, clamping to the last day of the target month. */
export const INACTIVITY_WARNING_MONTHS = 23;
export const INACTIVITY_REMOVAL_MONTHS = 24;

export function addCalendarMonths(date: Date, months: number) {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const last = new Date(result);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  result.setUTCDate(Math.min(day, last.getUTCDate()));
  return result;
}

export function inactivityDates({
  createdAt,
  observedFrom,
  activity,
  warningSentAt,
}: {
  createdAt: Date;
  observedFrom: Date;
  activity: (Date | null)[];
  warningSentAt?: Date | null;
}) {
  const baseline = new Date(
    Math.max(
      createdAt.getTime(),
      observedFrom.getTime(),
      ...activity.flatMap((date) => (date ? [date.getTime()] : []))
    )
  );
  const threshold = addCalendarMonths(baseline, INACTIVITY_REMOVAL_MONTHS);
  const warnAt = addCalendarMonths(baseline, INACTIVITY_WARNING_MONTHS);
  const removeAt = new Date(
    Math.max(
      threshold.getTime(),
      warningSentAt ? addCalendarMonths(warningSentAt, 1).getTime() : 0
    )
  );
  return { baseline, warnAt, removeAt };
}
