import { useMemo, useState } from 'react'
import { input } from './ui'

const pad = (n: number) => String(n).padStart(2, '0')
const MINUTES = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55']

/** "YYYY-MM-DDTHH:mm" (the browser's own time zone) from the menus, or '' while one is still empty. */
export function whenValue(day: string, hour: string, minute: string, ampm: string): string {
  if (!day || !hour || !minute || !ampm) return ''
  const h = (Number(hour) % 12) + (ampm === 'PM' ? 12 : 0)
  return `${day}T${pad(h)}:${minute}`
}

/** What the person picked, in words, so a day/month mix-up is impossible: "Sunday, December 6, 2026 at 10:00 AM". */
export function whenWords(value: string): string {
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const uniq = (l: number[]) => [...new Set(l)]

/**
 * Date and time as menus instead of a browser date box. The browser box shows 06/12/2026 either as June 12 or December 6 depending
 * on the phone, and refuses to post with a message nobody sees. Here every box says what it is (Day, Month, Year, Hour, Minute, AM / PM),
 * the month is a name, only days inside the allowed window can be chosen (today plus 29 days), and the choice is read back in words.
 */
export default function WhenPicker({ id, onChange, days = 29 }: { id: string; onChange: (value: string) => void; days?: number }) {
  const dates = useMemo(() => {
    const now = new Date()
    return Array.from({ length: days + 1 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i))
  }, [days])
  const years = uniq(dates.map((d) => d.getFullYear()))
  const [parts, setParts] = useState({ day: '', month: '', year: years.length === 1 ? String(years[0]) : '', hour: '', minute: '00', ampm: '' })

  const inYear = (y: string) => dates.filter((d) => !y || d.getFullYear() === Number(y))
  const monthsFor = (y: string) => uniq(inYear(y).map((d) => d.getMonth() + 1))
  const daysFor = (y: string, m: string) => uniq(inYear(y).filter((d) => !m || d.getMonth() + 1 === Number(m)).map((d) => d.getDate()))

  const set = (patch: Partial<typeof parts>) => {
    const next = { ...parts, ...patch }
    if (next.month && !monthsFor(next.year).includes(Number(next.month))) next.month = '' // that year has no such month in the window
    if (next.day && !daysFor(next.year, next.month).includes(Number(next.day))) next.day = '' // and no such day in that month
    setParts(next)
    const day = next.year && next.month && next.day ? `${next.year}-${pad(Number(next.month))}-${pad(Number(next.day))}` : ''
    onChange(whenValue(day, next.hour, next.minute, next.ampm))
  }
  return (
    <div className="space-y-2" role="group" aria-label="Date and time">
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor={`${id}-day`} className="mb-1 block text-xs text-mu">Day</label>
          <select id={`${id}-day`} className={input} value={parts.day} onChange={(e) => set({ day: e.target.value })}>
            <option value="">Day</option>
            {daysFor(parts.year, parts.month).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-month`} className="mb-1 block text-xs text-mu">Month</label>
          <select id={`${id}-month`} className={input} value={parts.month} onChange={(e) => set({ month: e.target.value })}>
            <option value="">Month</option>
            {monthsFor(parts.year).map((m) => <option key={m} value={m}>{MONTHS[m - 1]}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-year`} className="mb-1 block text-xs text-mu">Year</label>
          <select id={`${id}-year`} className={input} value={parts.year} onChange={(e) => set({ year: e.target.value })}>
            <option value="">Year</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor={`${id}-hour`} className="mb-1 block text-xs text-mu">Hour</label>
          <select id={`${id}-hour`} className={input} value={parts.hour} onChange={(e) => set({ hour: e.target.value })}>
            <option value="">Hour</option>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{h}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-minute`} className="mb-1 block text-xs text-mu">Minute</label>
          <select id={`${id}-minute`} className={input} value={parts.minute} onChange={(e) => set({ minute: e.target.value })}>
            {MINUTES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-ampm`} className="mb-1 block text-xs text-mu">AM / PM</label>
          <select id={`${id}-ampm`} className={input} value={parts.ampm} onChange={(e) => set({ ampm: e.target.value })}>
            <option value="">AM / PM</option>
            <option value="AM">AM</option>
            <option value="PM">PM</option>
          </select>
        </div>
      </div>
    </div>
  )
}
