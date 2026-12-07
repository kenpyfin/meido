import { beforeEach, describe, expect, it } from 'vitest'
import {
  MASCOT_STORAGE_KEY,
  clampMascotPosition,
  defaultMascotPosition,
  mascotSize,
  positionToRatio,
  ratioToPosition,
  readStoredMascotRatio,
  storeMascotRatio,
} from './mascot-position'

const viewport = { width: 1280, height: 800 }
const size = { width: 84, height: 105 }

describe('mascot position', () => {
  beforeEach(() => window.localStorage.clear())

  it('is smaller on a phone', () => {
    expect(mascotSize(1280)).toEqual({ width: 84, height: 105 })
    expect(mascotSize(390)).toEqual({ width: 72, height: 90 })
  })

  it('keeps her 12px inside every edge', () => {
    expect(clampMascotPosition({ x: -500, y: -500 }, viewport, size)).toEqual({ x: 12, y: 12 })
    expect(clampMascotPosition({ x: 9999, y: 9999 }, viewport, size)).toEqual({
      x: 1280 - 84 - 12,
      y: 800 - 105 - 12,
    })
  })

  it('rests bottom right, above the composer, by default', () => {
    const point = defaultMascotPosition(viewport, size)
    expect(point.x).toBeGreaterThan(viewport.width / 2)
    expect(point.y).toBe(800 - 105 - 148)
  })

  it('round-trips through a ratio and survives a smaller window', () => {
    const ratio = positionToRatio({ x: 300, y: 200 }, viewport, size)
    const back = ratioToPosition(ratio, viewport, size)
    expect(back.x).toBeCloseTo(300)
    expect(back.y).toBeCloseTo(200)
    const small = ratioToPosition({ xRatio: 1, yRatio: 1 }, { width: 400, height: 500 }, mascotSize(400))
    expect(small).toEqual({ x: 400 - 72 - 12, y: 500 - 90 - 12 })
  })

  it('reads back a stored spot and ignores bad data', () => {
    expect(readStoredMascotRatio()).toBeNull()
    storeMascotRatio({ xRatio: 0.25, yRatio: 0.5 })
    expect(readStoredMascotRatio()).toEqual({ xRatio: 0.25, yRatio: 0.5 })
    window.localStorage.setItem(MASCOT_STORAGE_KEY, '{"xRatio":"a","yRatio":2}')
    expect(readStoredMascotRatio()).toBeNull()
    window.localStorage.setItem(MASCOT_STORAGE_KEY, '{"xRatio":9,"yRatio":-3}')
    expect(readStoredMascotRatio()).toEqual({ xRatio: 1, yRatio: 0 })
    window.localStorage.setItem(MASCOT_STORAGE_KEY, 'not json')
    expect(readStoredMascotRatio()).toBeNull()
  })
})
