import { describe, expect, it } from "vitest";
import { addCalendarMonths, inactivityDates } from "./policy";

const date = (value: string) => new Date(value + "T00:00:00Z");
describe("IOIO inactivity calendar", () => {
  it("uses calendar months including leap years and shorter months", () => {
    expect(addCalendarMonths(date("2028-02-29"), 24)).toEqual(
      date("2030-02-28")
    );
    expect(addCalendarMonths(date("2026-01-31"), 1)).toEqual(
      date("2026-02-28")
    );
  });
  it("gives existing accounts with missing history a full observation period", () => {
    const dates = inactivityDates({
      createdAt: date("2020-06-01"),
      observedFrom: date("2027-01-01"),
      activity: [null, null],
    });
    expect(dates.warnAt).toEqual(date("2028-12-01"));
    expect(dates.removeAt).toEqual(date("2029-01-01"));
  });
  it("starts from creation for unused new accounts and resets on genuine use", () => {
    const input = {
      createdAt: date("2027-05-01"),
      observedFrom: date("2027-01-01"),
    };
    expect(inactivityDates({ ...input, activity: [null] }).removeAt).toEqual(
      date("2029-05-01")
    );
    expect(
      inactivityDates({ ...input, activity: [date("2028-04-15"), null] })
        .removeAt
    ).toEqual(date("2030-04-15"));
  });
  it("gives a full month after a late warning", () => {
    expect(
      inactivityDates({
        createdAt: date("2027-05-01"),
        observedFrom: date("2027-01-01"),
        activity: [],
        warningSentAt: date("2029-05-15"),
      }).removeAt
    ).toEqual(date("2029-06-15"));
  });
});
