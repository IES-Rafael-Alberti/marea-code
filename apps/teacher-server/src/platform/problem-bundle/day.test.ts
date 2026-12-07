import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bundleDay, localDay, localZone, shiftDay } from "./day.js";

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Madrid";
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

describe("server-local days", () => {
  it("names the local day of an instant with padded fields", () => {
    expect(localDay(new Date("2026-03-04T22:59:59.999Z"))).toBe("2026-03-04");
    expect(localDay(new Date("2026-03-04T23:00:00.000Z"))).toBe("2026-03-05");
    expect(localDay(new Date("2026-11-30T12:00:00.000Z"))).toBe("2026-11-30");
  });

  it("bounds a day by its local midnights, also across daylight-saving changes", () => {
    expect(bundleDay("2026-12-06", new Date(0), "Europe/Madrid")).toEqual({
      day: "2026-12-06",
      zone: "Europe/Madrid",
      from: "2026-12-05T23:00:00.000Z",
      to: "2026-12-06T23:00:00.000Z",
    });
    expect(bundleDay("2026-03-29", new Date(0), "z")).toMatchObject({
      from: "2026-03-28T23:00:00.000Z",
      to: "2026-03-29T22:00:00.000Z",
    });
    expect(bundleDay("2026-10-25", new Date(0), "z")).toMatchObject({
      from: "2026-10-24T22:00:00.000Z",
      to: "2026-10-25T23:00:00.000Z",
    });
  });

  it("defaults to the day of now and to the process zone", () => {
    expect(bundleDay(undefined, new Date("2026-12-06T23:30:00.000Z"))).toEqual({
      day: "2026-12-07",
      zone: localZone(),
      from: "2026-12-06T23:00:00.000Z",
      to: "2026-12-07T23:00:00.000Z",
    });
    expect(localZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it("refuses anything but a real YYYY-MM-DD date", () => {
    for (const day of [
      "2026-02-29",
      "2026-13-01",
      "2026-00-10",
      "2026-04-31",
      // `Date` reads a two-digit year as 19xx.
      "0099-01-01",
      "2026-4-01",
      "2026-04-01x",
      "x2026-04-01",
      "26-04-01",
      "",
    ])
      expect(bundleDay(day, new Date(0))).toBeUndefined();
    expect(bundleDay("2028-02-29", new Date(0))?.day).toBe("2028-02-29");
  });

  it("moves between days in the local calendar", () => {
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2026-12-06", -30)).toBe("2026-11-06");
    expect(() => shiftDay("2026-02-30", 1)).toThrow(new RangeError("Invalid day."));
  });
});
