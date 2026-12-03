/**
 * Days in a time zone. Analytics dashboards count days in the viewer's time zone, so
 * KeepStat stores each site's days in its own zone (sites.timezone), not UTC.
 * Pure functions on Intl; safe in the browser and on the server.
 */

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function parts(t: number, tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

export function validZone(tz: string | null | undefined): string {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** How far the zone is ahead of UTC at instant t, in ms (e.g. -8h for Los Angeles in winter). */
export function zoneOffset(t: number, tz: string): number {
  const p = parts(t, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
}

/** The instant (ms) a YYYY-MM-DD day starts in the zone. Handles daylight-saving changes. */
export function zonedMidnight(date: string, tz: string): number {
  const guess = Date.parse(date + "T00:00:00Z");
  let t = guess - zoneOffset(guess, tz);
  const second = guess - zoneOffset(t, tz);
  if (second !== t) t = second;
  return t;
}

/** Today in the zone (offset 0), yesterday (-1), etc., as YYYY-MM-DD. */
export function zonedDay(tz: string, offset = 0, now = Date.now()): string {
  const p = parts(now, tz);
  return new Date(Date.UTC(p.y, p.mo - 1, p.d + offset)).toISOString().slice(0, 10);
}

/** [start, end] in ms for whole days from..to (inclusive) in the zone. */
export function zonedRange(from: string, to: string, tz: string): [number, number] {
  const next = new Date(Date.parse(to + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);
  return [zonedMidnight(from, tz), zonedMidnight(next, tz) - 1];
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from + "T00:00:00Z"), end = Date.parse(to + "T00:00:00Z"); t <= end; t += 864e5)
    out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
