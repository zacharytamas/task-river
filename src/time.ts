export type Interval = [number, number]
export const localZone = 'America/New_York'
const formats = new Map<string, Intl.DateTimeFormat>()
const localStamp = (ms: number, zone: string) => {
  let fmt = formats.get(zone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    formats.set(zone, fmt)
  }
  return fmt.format(ms).replace(' ', 'T')
}
export const localDay = (minutes: number) =>
  localStamp(minutes * 60_000, localZone).slice(0, 10)
export const nextDay = (d: string, delta = 1) =>
  new Date(Date.parse(`${d}T12:00:00Z`) + delta * 86_400_000)
    .toISOString()
    .slice(0, 10)
export const instant = (stamp: string, zone: string) => {
  if (/(?:Z|[+-]\d\d:\d\d)$/u.test(stamp)) {
    const t = Date.parse(stamp)
    if (!Number.isFinite(t)) {
      throw new TypeError('Invalid instant')
    }
    return t / 60_000
  }
  const wall =
    stamp.length === 10 ? `${stamp}T00:00:00` : stamp.replace(/\.0+$/u, '')
  const target = Date.parse(`${wall}Z`)
  if (!Number.isFinite(target)) {
    throw new TypeError(`Invalid local calendar time: ${stamp}`)
  }
  const offset = (ms: number) => Date.parse(`${localStamp(ms, zone)}Z`) - ms
  const solutions = [
    ...new Set([offset(target - 86_400_000), offset(target + 86_400_000)]),
  ]
    .map((o) => target - o)
    .filter((t) => localStamp(t, zone) === wall)
  const [solution, ...others] = solutions
  if (solution === undefined || others.length > 0) {
    throw new Error(`Ambiguous or invalid calendar time: ${stamp} ${zone}`)
  }
  return solution / 60_000
}
export type EventRow = [string, string, string | null, boolean]
export const interval = ([
  start,
  duration,
  zone,
  allDay,
]: EventRow): Interval => {
  const tz = zone || localZone
  const day = start.slice(0, 10)
  const a = instant(allDay ? day : start, tz)
  const parts =
    /^P(?:(?<w>\d+)W)?(?:(?<d>\d+)D)?(?:T(?:(?<h>\d+)H)?(?:(?<m>\d+)M)?(?:(?<s>\d+(?:\.\d+)?)S)?)?$/u.exec(
      duration
    )?.groups
  if (!parts) {
    throw new Error(`Unsupported event duration ${duration}`)
  }
  const days = 7 * Number(parts.w || 0) + Number(parts.d || 0)
  const mins =
    60 * Number(parts.h || 0) + Number(parts.m || 0) + Number(parts.s || 0) / 60
  if (allDay && (days === 0 || mins)) {
    throw new Error(`Unsupported all-day interval ${duration}`)
  }
  const b = days
    ? instant(
        nextDay(day, days) +
          (allDay ? 'T00:00:00' : localStamp(a * 60_000, tz).slice(10)),
        tz
      ) + mins
    : a + mins
  return [a, b]
}
