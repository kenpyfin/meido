/**
 * Where the floating Coordinator mascot sits. Pure helpers, so the geometry is testable
 * without a DOM. The stored value is a ratio of the free range, which keeps her on screen
 * when the window is resized or the page opens on a smaller display.
 */

export type MascotViewport = { width: number; height: number }
export type MascotSize = { width: number; height: number }
export type MascotPoint = { x: number; y: number }
/** Fixed-position box of the mascot, in viewport pixels. */
export type MascotAnchor = { left: number; top: number; width: number; height: number }
export type MascotRatio = { xRatio: number; yRatio: number }

export const MASCOT_STORAGE_KEY = 'meido.coordinator.mascotPos'
/** Space she keeps from every viewport edge. */
export const MASCOT_MARGIN = 12
/** Default rest spot clears the composer and its Send button. */
export const MASCOT_BOTTOM_RESERVE = 148
/** Movement below this many pixels is a tap, not a drag. */
export const MASCOT_DRAG_THRESHOLD = 6
/** One Alt + Arrow press moves her this far. */
export const MASCOT_NUDGE = 24

export function mascotSize(viewportWidth: number): MascotSize {
  return viewportWidth < 768 ? { width: 72, height: 90 } : { width: 84, height: 105 }
}

function freeRange(viewport: MascotViewport, size: MascotSize) {
  return {
    x: Math.max(0, viewport.width - size.width - MASCOT_MARGIN * 2),
    y: Math.max(0, viewport.height - size.height - MASCOT_MARGIN * 2),
  }
}

export function clampMascotPosition(
  point: MascotPoint,
  viewport: MascotViewport,
  size: MascotSize,
): MascotPoint {
  const range = freeRange(viewport, size)
  return {
    x: Math.min(MASCOT_MARGIN + range.x, Math.max(MASCOT_MARGIN, point.x)),
    y: Math.min(MASCOT_MARGIN + range.y, Math.max(MASCOT_MARGIN, point.y)),
  }
}

export function positionToRatio(
  point: MascotPoint,
  viewport: MascotViewport,
  size: MascotSize,
): MascotRatio {
  const range = freeRange(viewport, size)
  const clamped = clampMascotPosition(point, viewport, size)
  return {
    xRatio: range.x > 0 ? (clamped.x - MASCOT_MARGIN) / range.x : 1,
    yRatio: range.y > 0 ? (clamped.y - MASCOT_MARGIN) / range.y : 1,
  }
}

export function ratioToPosition(
  ratio: MascotRatio,
  viewport: MascotViewport,
  size: MascotSize,
): MascotPoint {
  const range = freeRange(viewport, size)
  return clampMascotPosition(
    { x: MASCOT_MARGIN + ratio.xRatio * range.x, y: MASCOT_MARGIN + ratio.yRatio * range.y },
    viewport,
    size,
  )
}

/** Bottom right, above the composer. */
export function defaultMascotPosition(viewport: MascotViewport, size: MascotSize): MascotPoint {
  return clampMascotPosition(
    {
      x: viewport.width - size.width - MASCOT_MARGIN - 4,
      y: viewport.height - size.height - MASCOT_BOTTOM_RESERVE,
    },
    viewport,
    size,
  )
}

export function readStoredMascotRatio(): MascotRatio | null {
  try {
    const raw = window.localStorage.getItem(MASCOT_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<MascotRatio> | null
    const { xRatio, yRatio } = parsed ?? {}
    if (typeof xRatio !== 'number' || typeof yRatio !== 'number') return null
    if (!Number.isFinite(xRatio) || !Number.isFinite(yRatio)) return null
    return { xRatio: Math.min(1, Math.max(0, xRatio)), yRatio: Math.min(1, Math.max(0, yRatio)) }
  } catch {
    return null
  }
}

export function storeMascotRatio(ratio: MascotRatio): void {
  try {
    window.localStorage.setItem(MASCOT_STORAGE_KEY, JSON.stringify(ratio))
  } catch {
    // Private mode. The spot lasts for this tab.
  }
}
