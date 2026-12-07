import { useEffect, useRef } from 'react'

/**
 * Microphone level lives outside React state. The transport writes it about twenty times a
 * second, and the waveform reads it on animation frames, so a call never re-renders the app.
 */
export type LevelStore = {
  set: (level: number) => void
  get: () => number
}

export function createLevelStore(): LevelStore {
  let level = 0
  return {
    set: (next) => {
      level = Number.isFinite(next) ? Math.min(1, Math.max(0, next)) : 0
    },
    get: () => level,
  }
}

const BARS = 24

/** Shape one bar from the recent level history. Pure so the mapping is testable. */
export function barHeights(history: number[]): number[] {
  return history.map((level) => 12 + Math.round(Math.sqrt(Math.min(1, Math.max(0, level))) * 88))
}

/**
 * Bars only move while `active`. The level also arrives as text for screen readers through
 * the parent's status pill, so this graphic is decorative.
 */
export function LiveWaveform({ store, active }: { store: LevelStore; active: boolean }) {
  const barsRef = useRef<Array<HTMLSpanElement | null>>([])

  useEffect(() => {
    const history = new Array<number>(BARS).fill(0)
    const paint = () => {
      const heights = barHeights(history)
      heights.forEach((height, index) => {
        const el = barsRef.current[index]
        if (el) el.style.height = `${height}%`
      })
    }
    if (!active) {
      history.fill(0)
      paint()
      return
    }
    let frame = 0
    let last = 0
    const tick = (now: number) => {
      if (now - last >= 50) {
        last = now
        history.shift()
        history.push(store.get())
        paint()
      }
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [active, store])

  return (
    <div
      aria-hidden
      className="flex h-8 items-center gap-[3px]"
      data-active={active ? 'true' : 'false'}
    >
      {Array.from({ length: BARS }, (_, index) => (
        <span
          key={index}
          ref={(el) => {
            barsRef.current[index] = el
          }}
          className="w-[3px] rounded-full bg-[color:var(--mc-accent-brass)] opacity-70 transition-[height] duration-100"
          style={{ height: '12%' }}
        />
      ))}
    </div>
  )
}
