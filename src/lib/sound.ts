// The site's own notification sound: three rising notes (E, B, high E), soft and short. Made with Web Audio, so there is no audio file to download.
// Browsers only allow sound after the person touched the page once; unlockAudio() is called on the first tap.
const KEY = 'hn_sound'
let ctx: AudioContext | null = null

type AudioCtor = typeof AudioContext
const ctor = (): AudioCtor | undefined => window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext

export function soundOn(): boolean {
  try { return localStorage.getItem(KEY) !== 'off' } catch { return true }
}
export function setSound(on: boolean): void {
  try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* private mode: the choice just is not remembered */ }
}

function context(): AudioContext | null {
  const C = ctor()
  if (!C) return null
  ctx ??= new C()
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
  return ctx
}

/** Call from a tap or click so later sounds are allowed to play. */
export function unlockAudio(): void {
  try { context() } catch { /* no audio on this device */ }
}

const NOTES = [659.25, 987.77, 1318.51] // E5, B5, E6

/** Plays the chime. `force` plays even when the person muted the site (used by the "test sound" button). */
export function playChime(force = false): void {
  if (!force && !soundOn()) return
  try {
    const c = context()
    if (!c) return
    const start = c.currentTime + 0.02
    NOTES.forEach((freq, i) => {
      const t = start + i * 0.12
      const osc = c.createOscillator()
      const gain = c.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, t)
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38)
      osc.connect(gain).connect(c.destination)
      osc.start(t)
      osc.stop(t + 0.4)
    })
  } catch { /* a missing sound must never break the page */ }
}
