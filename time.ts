export type Interval = [number, number]
export const localZone = 'America/New_York'
const formats = new Map<string, Intl.DateTimeFormat>()
function localStamp(ms: number, zone: string) {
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
export const localDay = (minutes: number) => localStamp(minutes * 60000, localZone).slice(0, 10)
export const nextDay = (d: string, delta = 1) =>
  new Date(Date.parse(d + 'T12:00:00Z') + delta * 86400000).toISOString().slice(0, 10)
export function instant(stamp: string, zone: string) {
  if (/(?:Z|[+-]\d\d:\d\d)$/.test(stamp)) {
    const t = Date.parse(stamp)
    if (!Number.isFinite(t)) throw Error('Invalid instant')
    return t / 60000
  }
  const wall = stamp.length === 10 ? stamp + 'T00:00:00' : stamp.replace(/\.0+$/, '')
  const target = Date.parse(wall + 'Z')
  if (!Number.isFinite(target)) throw Error('Invalid local calendar time: ' + stamp)
  const offset = (ms: number) => Date.parse(localStamp(ms, zone) + 'Z') - ms
  const solutions = [...new Set([offset(target - 86400000), offset(target + 86400000)])]
    .map((o) => target - o)
    .filter((t) => localStamp(t, zone) === wall)
  if (solutions.length !== 1)
    throw Error('Ambiguous or invalid calendar time: ' + stamp + ' ' + zone)
  return solutions[0]! / 60000
}
export type EventRow = [string, string, string | null, boolean]
export function interval([start, duration, zone, allDay]: EventRow): Interval {
  const tz = zone || localZone,
    day = start.slice(0, 10),
    a = instant(allDay ? day : start, tz)
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(
    duration,
  )
  if (!m) throw Error('Unsupported event duration ' + duration)
  const days = 7 * Number(m[1] || 0) + Number(m[2] || 0)
  const mins = 60 * Number(m[3] || 0) + Number(m[4] || 0) + Number(m[5] || 0) / 60
  if (allDay && (days === 0 || mins)) throw Error('Unsupported all-day interval ' + duration)
  const b = days
    ? instant(
        nextDay(day, days) + (allDay ? 'T00:00:00' : localStamp(a * 60000, tz).slice(10)),
        tz,
      ) + mins
    : a + mins
  return [a, b]
}
