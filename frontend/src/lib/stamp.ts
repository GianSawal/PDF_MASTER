/** Office stamps: presets, the Manila time line, and the stamp's text art. Pure (no DOM). */
import type { RGB, TextArt } from './marks'

export const PRESETS = ['RECEIVED', 'APPROVED', 'FOR REVIEW', 'DRAFT'] as const
export type Preset = (typeof PRESETS)[number]
export const MAX_STAMP_TEXT = 40

/** Date and time are on by default only for RECEIVED. */
export const dateByDefault = (preset: Preset | 'custom') => preset === 'RECEIVED'

export const COLORS: { id: string; name: string; rgb: RGB; css: string }[] = [
  { id: 'red', name: 'Red', rgb: [0.75, 0.1, 0.12], css: 'rgb(191 26 31)' },
  { id: 'blue', name: 'Blue', rgb: [0.1, 0.25, 0.65], css: 'rgb(26 64 166)' },
  { id: 'green', name: 'Green', rgb: [0.05, 0.45, 0.25], css: 'rgb(13 115 64)' },
  { id: 'black', name: 'Black', rgb: [0.1, 0.1, 0.12], css: 'rgb(26 26 31)' },
]

/** Stamp heights in points (width follows the text). */
export const SIZES = [
  { id: 'S', name: 'Small', h: 40 },
  { id: 'M', name: 'Medium', h: 56 },
  { id: 'L', name: 'Large', h: 80 },
] as const

/** The office time zone. The Philippines has used UTC+8 all year, with no daylight saving, since 1978. */
export const TIME_ZONE = { id: 'Asia/Manila', short: 'PHT', offset: 'UTC+8', hours: 8 }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * "15 Dec 2026, 3:45 PM PHT (UTC+8)" in Manila time, whatever the device's own time zone.
 * Computed from the fixed offset rather than Intl, so it is the same in every browser (Intl's short
 * month names vary, e.g. "Sept").
 */
export function formatStampTime(at: Date): string {
  const t = new Date(at.getTime() + TIME_ZONE.hours * 3_600_000)
  const h = t.getUTCHours()
  const hour = h % 12 || 12
  const min = String(t.getUTCMinutes()).padStart(2, '0')
  return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}, ${hour}:${min} ${h < 12 ? 'AM' : 'PM'} ${TIME_ZONE.short} (${TIME_ZONE.offset})`
}

/** Date line size relative to the stamp word. */
const DATE_SCALE = 0.42

export type StampSettings = { text: string; time: Date | null; color: RGB; opacity: number }

/** The stamp's art: the word, and below it the time if set, in a frame. */
export function stampArt(font: Uint8Array, s: StampSettings): TextArt {
  const lines = s.time ? [s.text, formatStampTime(s.time)] : [s.text]
  return { kind: 'text', font, lines, scales: s.time ? [1, DATE_SCALE] : [1], color: s.color, frame: true, opacity: s.opacity }
}

/** Text to stamp: trimmed, inner spaces collapsed. Empty means nothing to place. */
export const cleanStampText = (s: string) => s.replace(/\s+/g, ' ').trim()
