import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { CoordinatorVoiceState } from '@/lib/coordinator-voice/types'
import type { LevelStore } from './live-waveform'
import { MASCOT_ID_PREFIX, MASCOT_SVG } from './meido-mascot-svg'
import {
  MASCOT_DRAG_THRESHOLD,
  MASCOT_NUDGE,
  clampMascotPosition,
  defaultMascotPosition,
  mascotSize,
  positionToRatio,
  ratioToPosition,
  readStoredMascotRatio,
  storeMascotRatio,
  type MascotAnchor,
  type MascotPoint,
  type MascotRatio,
} from './mascot-position'

export type CoordinatorMascotProps = {
  /** The tray is open. Drives `aria-pressed` and keeps the tray following a drag. */
  open: boolean
  voiceState: CoordinatorVoiceState
  connected: boolean
  /** A briefing is being read aloud. */
  briefingPlaying: boolean
  unreadCount: number
  levelStore: LevelStore
  onToggle: () => void
  /** Called on mount, resize, drag end, and during a drag while the tray is open. */
  onAnchorChange?: (anchor: MascotAnchor) => void
}

const P = MASCOT_ID_PREFIX
const MOUTH_CLOSED = 'M 365 534 C 384 544, 416 544, 435 534'
const MOUTH_HAPPY = 'M 360 531 C 382 549, 418 549, 440 531'

const STATE_WORDS: Record<CoordinatorVoiceState, string | null> = {
  idle: null,
  connecting: 'Connecting',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  error: 'Error',
}

/** The word on her name plate. Null while she is idle, so color never carries the state alone. */
export function mascotStatusWord(
  voiceState: CoordinatorVoiceState,
  connected: boolean,
  briefingPlaying: boolean,
): string | null {
  if (briefingPlaying) return 'Speaking'
  if (voiceState === 'idle' && connected) return 'Listening'
  return STATE_WORDS[voiceState]
}

export function mascotLabel(unreadCount: number, word: string | null): string {
  const parts = ['Coordinator']
  if (unreadCount > 0) parts.push(`${unreadCount} new ${unreadCount === 1 ? 'briefing' : 'briefings'}`)
  if (word) parts.push(word)
  return parts.join(', ')
}

/** Mouth curve for an openness between 0 (closed smile) and 1 (talking). */
export function mouthPath(openness: number): string {
  const m = Math.min(1, Math.max(0, openness))
  if (m < 0.02) return MOUTH_CLOSED
  const dip = (544 + m * 16).toFixed(1)
  return `M ${(365 + m * 3).toFixed(1)} 534 C 384 ${dip}, 416 ${dip}, ${(435 - m * 3).toFixed(1)} 534`
}

function lerp(start: number, end: number, amt: number) {
  return (1 - amt) * start + amt * end
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

type Live = { speaking: boolean; attentive: boolean; levelStore: LevelStore }

/**
 * The Coordinator as a service maid who floats over the desk. She is one button: a tap opens
 * or closes the tray, a drag moves her. Her gaze, blink, and mouth are drawn on a layered SVG
 * (the same maid as the Meido site). Every state also has a word on her name plate.
 */
export function CoordinatorMascot(props: CoordinatorMascotProps) {
  const { open, voiceState, connected, briefingPlaying, unreadCount, levelStore, onToggle, onAnchorChange } = props
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const stageRef = useRef<HTMLSpanElement | null>(null)
  const svgHostRef = useRef<HTMLSpanElement | null>(null)
  const [size, setSize] = useState(() => mascotSize(window.innerWidth))
  const posRef = useRef<MascotPoint>({ x: 0, y: 0 })
  const ratioRef = useRef<MascotRatio | null>(null)
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number; active: boolean } | null>(null)
  const suppressClickRef = useRef(false)
  const suppressTimerRef = useRef(0)
  const reactRef = useRef<(() => void) | null>(null)
  const paintStaticRef = useRef<(() => void) | null>(null)

  const word = mascotStatusWord(voiceState, connected, briefingPlaying)
  const speaking = briefingPlaying || voiceState === 'speaking'
  const attentive = word != null && !speaking
  const liveRef = useRef<Live>({ speaking, attentive, levelStore })
  liveRef.current = { speaking, attentive, levelStore }
  const openRef = useRef(open)
  openRef.current = open
  const onAnchorRef = useRef(onAnchorChange)
  onAnchorRef.current = onAnchorChange

  const place = useCallback((point: MascotPoint, box: { width: number; height: number }) => {
    posRef.current = point
    const el = buttonRef.current
    if (el) el.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`
    onAnchorRef.current?.({ left: point.x, top: point.y, width: box.width, height: box.height })
  }, [])

  // Position: stored ratio or the default spot, re-fit whenever the window changes.
  useLayoutEffect(() => {
    const fit = () => {
      const viewport = { width: window.innerWidth, height: window.innerHeight }
      const next = mascotSize(viewport.width)
      setSize((prev) => (prev.width === next.width && prev.height === next.height ? prev : next))
      const ratio = ratioRef.current ?? readStoredMascotRatio()
      const point = ratio ? ratioToPosition(ratio, viewport, next) : defaultMascotPosition(viewport, next)
      ratioRef.current = ratio ?? positionToRatio(point, viewport, next)
      place(point, next)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [place])

  useEffect(() => () => window.clearTimeout(suppressTimerRef.current), [])

  // --- animation -----------------------------------------------------------------------

  useEffect(() => {
    const host = svgHostRef.current
    if (!host) return
    const q = <T extends Element>(id: string) => host.querySelector(`#${P}${id}`) as T | null
    const qa = <T extends Element>(cls: string) => Array.from(host.querySelectorAll(`.${P}${cls}`)) as T[]
    const svgEl = q<SVGSVGElement>('character-svg')
    if (!svgEl) return

    const layerHeaddress = q<SVGGElement>('layer-headdress')
    const layerBackHair = q<SVGGElement>('layer-back-hair')
    const layerBody = q<SVGGElement>('layer-body')
    const layerHands = q<SVGGElement>('layer-hands')
    const layerHead = q<SVGGElement>('layer-head')
    const layerFeatures = q<SVGGElement>('layer-face-features')
    const layerFrontHair = q<SVGGElement>('layer-front-hair')
    const layerTopBow = q<SVGGElement>('layer-top-bow')
    const eyesBlink = q<SVGGElement>('eyes-blink-wrapper')
    const irisMovers = qa<SVGGElement>('iris-mover')
    const catchlightMovers = qa<SVGGElement>('catchlight-mover')
    const eyebrows = q<SVGGElement>('eyebrows-group')
    const mouth = q<SVGPathElement>('mouth-path')

    const reduced = prefersReducedMotion()
    const state = {
      targetX: 0,
      targetY: 0,
      currentX: 0,
      currentY: 0,
      eyeX: 0,
      eyeY: 0,
      hairX: 0,
      hairY: 0,
      reactionTilt: 0,
      reactionBounce: 0,
      mouth: 0,
      lastMoveTime: performance.now(),
      happyUntil: 0,
    }
    let blinkScaleY = 1
    let blinking = false
    let rafId = 0
    let blinkTimer = 0
    let doubleBlinkTimer = 0
    let curtsyTimer = 0
    let lastMouthD = ''

    const setMouth = (d: string) => {
      if (mouth && d !== lastMouthD) {
        mouth.setAttribute('d', d)
        lastMouthD = d
      }
    }

    // Reduced motion: no loop. State shows as a fixed mouth and brow, plus the name plate word.
    paintStaticRef.current = () => {
      const { speaking: talk, attentive: listen } = liveRef.current
      setMouth(mouthPath(talk ? 0.55 : 0))
      if (eyebrows) eyebrows.style.transform = `translate3d(0, ${listen || talk ? -3 : 0}px, 0)`
    }

    const updatePointerTarget = (clientX: number, clientY: number) => {
      const rect = svgEl.getBoundingClientRect()
      const centerX = rect.left + rect.width * 0.5
      const centerY = rect.top + rect.height * 0.42
      state.targetX = Math.max(-1.25, Math.min(1.25, (clientX - centerX) / (window.innerWidth * 0.42)))
      state.targetY = Math.max(-1.25, Math.min(1.25, (clientY - centerY) / (window.innerHeight * 0.42)))
      state.lastMoveTime = performance.now()
    }
    const onMouseMove = (e: MouseEvent) => updatePointerTarget(e.clientX, e.clientY)

    const triggerBlink = (double = false) => {
      if (blinking) return
      blinking = true
      const start = performance.now()
      const step = (now: number) => {
        const progress = Math.min(1, (now - start) / 150)
        blinkScaleY = Math.max(0.04, 1 - Math.sin(progress * Math.PI) * 0.96)
        if (progress < 1) {
          window.requestAnimationFrame(step)
        } else {
          blinkScaleY = 1
          blinking = false
          if (double) doubleBlinkTimer = window.setTimeout(() => triggerBlink(false), 90)
        }
        if (eyesBlink) {
          eyesBlink.style.transformOrigin = '400px 428px'
          eyesBlink.style.transform = `scaleY(${blinkScaleY})`
        }
      }
      window.requestAnimationFrame(step)
    }

    const scheduleBlink = () => {
      blinkTimer = window.setTimeout(() => {
        triggerBlink(Math.random() < 0.22)
        scheduleBlink()
      }, 2200 + Math.random() * 3400)
    }

    reactRef.current = () => {
      const stage = stageRef.current
      stage?.classList.add('mc-coord-mascot-stage--curtsy')
      window.clearTimeout(curtsyTimer)
      curtsyTimer = window.setTimeout(() => stage?.classList.remove('mc-coord-mascot-stage--curtsy'), 520)
      if (reduced) return
      triggerBlink(false)
      state.reactionTilt = (Math.random() > 0.5 ? 1 : -1) * 4.2
      state.reactionBounce = -10
      state.happyUntil = performance.now() + 900
    }

    const animate = (now: number) => {
      const t = now * 0.001
      const live = liveRef.current

      // Pointer idle for a while: drift gently instead of freezing.
      if (now - state.lastMoveTime > 4200) {
        state.targetX = Math.sin(t * 0.65) * 0.25
        state.targetY = Math.cos(t * 0.45) * 0.15
      }

      const lerpFactor = 0.09
      state.currentX = lerp(state.currentX, state.targetX, lerpFactor)
      state.currentY = lerp(state.currentY, state.targetY, lerpFactor)
      state.eyeX = lerp(state.eyeX, state.targetX, Math.min(0.35, lerpFactor * 2.1))
      state.eyeY = lerp(state.eyeY, state.targetY, Math.min(0.35, lerpFactor * 2.1))
      state.hairX = lerp(state.hairX, state.currentX, lerpFactor * 0.65)
      state.hairY = lerp(state.hairY, state.currentY, lerpFactor * 0.65)
      state.reactionTilt = lerp(state.reactionTilt, 0, 0.08)
      state.reactionBounce = lerp(state.reactionBounce, 0, 0.12)

      const breathY = Math.sin(t * 2.1) * 3.8
      const breathScale = 1 + Math.sin(t * 2.1) * 0.006
      const hx = state.currentX
      const hy = state.currentY

      if (layerBody) {
        layerBody.style.transformOrigin = '400px 850px'
        layerBody.style.transform = `translate3d(${hx * 4.5}px, ${hy * 2.5 + breathY}px, 0) scale(${breathScale})`
      }
      if (layerHands) {
        layerHands.style.transformOrigin = '400px 820px'
        layerHands.style.transform = `translate3d(${hx * 3.2}px, ${hy * 2.2 - breathY * 0.45 + state.reactionBounce * 0.35}px, 0)`
      }

      const backHairX = -state.hairX * 9
      const backHairY = -state.hairY * 5 + breathY * 0.6
      const headRot = hx * 4.8 + state.reactionTilt
      if (layerHeaddress) {
        layerHeaddress.style.transformOrigin = '400px 340px'
        layerHeaddress.style.transform = `translate3d(${backHairX * 1.15}px, ${backHairY}px, 0) rotate(${headRot * 0.65}deg)`
      }
      if (layerBackHair) {
        layerBackHair.style.transformOrigin = '400px 360px'
        layerBackHair.style.transform = `translate3d(${backHairX}px, ${backHairY}px, 0) rotate(${headRot * 0.55}deg)`
      }

      const headShiftX = hx * 15
      const headShiftY = hy * 11 + breathY * 0.75 + state.reactionBounce
      if (layerHead) {
        layerHead.style.transformOrigin = '400px 460px'
        layerHead.style.transform = `translate3d(${headShiftX}px, ${headShiftY}px, 0) rotate(${headRot}deg)`
      }
      if (layerFeatures) {
        layerFeatures.style.transformOrigin = '400px 440px'
        layerFeatures.style.transform = `translate3d(${hx * 11}px, ${hy * 8.5}px, 0)`
      }

      // Brows rise while she listens, thinks, or talks.
      const attentiveLift = live.attentive || live.speaking ? -4 : 0
      if (eyebrows) {
        const lift = Math.max(-5, Math.min(6, -state.eyeY * 5.5)) + state.reactionBounce * 0.3 + attentiveLift
        eyebrows.style.transform = `translate3d(${state.eyeX * 3}px, ${lift}px, 0)`
      }

      const maxEye = 14
      let ex = state.eyeX * maxEye
      let ey = state.eyeY * maxEye * 0.72
      const dist = Math.hypot(ex, ey)
      if (dist > maxEye) {
        ex = (ex / dist) * maxEye
        ey = (ey / dist) * maxEye
      }
      for (const el of irisMovers) el.style.transform = `translate3d(${ex}px, ${ey}px, 0)`
      for (const el of catchlightMovers) el.style.transform = `translate3d(${ex * 0.28}px, ${ey * 0.28}px, 0)`

      const bangsX = headShiftX + state.hairX * 13
      const bangsY = headShiftY + state.hairY * 9.5
      const bangsSway = (state.currentX - state.hairX) * 8
      if (layerFrontHair) {
        layerFrontHair.style.transformOrigin = '400px 260px'
        layerFrontHair.style.transform = `translate3d(${bangsX}px, ${bangsY}px, 0) rotate(${headRot + bangsSway}deg)`
      }
      if (layerTopBow) {
        layerTopBow.style.transformOrigin = '400px 78px'
        layerTopBow.style.transform = `translate3d(${headShiftX * 1.15 + state.hairX * 8}px, ${headShiftY * 1.05 + state.hairY * 6}px, 0) rotate(${headRot * 1.18 + bangsSway * 1.4}deg)`
      }

      // Mouth: a small smile at rest, a talking cadence while she speaks, a wide smile after a tap.
      let target = 0
      if (live.speaking) {
        const syllable = 0.28 + 0.34 * Math.abs(Math.sin(t * 11)) * (0.6 + 0.4 * Math.sin(t * 3.1))
        target = Math.max(syllable, Math.min(1, live.levelStore.get() * 1.4))
      }
      state.mouth = lerp(state.mouth, target, 0.35)
      setMouth(now < state.happyUntil ? MOUTH_HAPPY : mouthPath(state.mouth))

      rafId = window.requestAnimationFrame(animate)
    }

    if (reduced) {
      paintStaticRef.current()
    } else {
      window.addEventListener('mousemove', onMouseMove, { passive: true })
      scheduleBlink()
      rafId = window.requestAnimationFrame(animate)
    }

    return () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.cancelAnimationFrame(rafId)
      window.clearTimeout(blinkTimer)
      window.clearTimeout(doubleBlinkTimer)
      window.clearTimeout(curtsyTimer)
      reactRef.current = null
      paintStaticRef.current = null
    }
  }, [])

  // Reduced motion has no loop, so repaint the fixed expression when the state changes.
  useEffect(() => {
    paintStaticRef.current?.()
  }, [speaking, attentive])

  // --- drag and tap --------------------------------------------------------------------

  const finishDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    dragRef.current = null
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    } catch {
      // The pointer was already released.
    }
    if (!drag?.active) return
    delete event.currentTarget.dataset.dragging
    suppressClickRef.current = true
    window.clearTimeout(suppressTimerRef.current)
    suppressTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false
    }, 100)
    if (ratioRef.current) storeMascotRatio(ratioRef.current)
    place(posRef.current, sizeNow())
  }

  const sizeNow = () => mascotSize(window.innerWidth)

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    suppressClickRef.current = false
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: posRef.current.x,
      originY: posRef.current.y,
      active: false,
    }
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId)
    } catch {
      // Some browsers refuse capture for synthetic pointers. Dragging still works without it.
    }
  }

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.active) {
      if (Math.hypot(dx, dy) <= MASCOT_DRAG_THRESHOLD) return
      drag.active = true
      event.currentTarget.dataset.dragging = 'true'
    }
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    const box = sizeNow()
    const point = clampMascotPosition({ x: drag.originX + dx, y: drag.originY + dy }, viewport, box)
    ratioRef.current = positionToRatio(point, viewport, box)
    posRef.current = point
    const el = buttonRef.current
    if (el) el.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`
    // The tray follows only while it is open, so a closed mascot re-renders nothing.
    if (openRef.current) onAnchorRef.current?.({ left: point.x, top: point.y, width: box.width, height: box.height })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!event.altKey) return
    const step: Record<string, MascotPoint> = {
      ArrowLeft: { x: -MASCOT_NUDGE, y: 0 },
      ArrowRight: { x: MASCOT_NUDGE, y: 0 },
      ArrowUp: { x: 0, y: -MASCOT_NUDGE },
      ArrowDown: { x: 0, y: MASCOT_NUDGE },
    }
    const delta = step[event.key]
    if (!delta) return
    event.preventDefault()
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    const box = sizeNow()
    const point = clampMascotPosition(
      { x: posRef.current.x + delta.x, y: posRef.current.y + delta.y },
      viewport,
      box,
    )
    ratioRef.current = positionToRatio(point, viewport, box)
    storeMascotRatio(ratioRef.current)
    place(point, box)
  }

  const onClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    reactRef.current?.()
    onToggle()
  }

  const state = speaking ? 'speaking' : word ? 'attentive' : 'idle'
  const label = mascotLabel(unreadCount, word)

  return (
    <button
      ref={buttonRef}
      type="button"
      className="mc-coord-mascot"
      data-state={state}
      data-open={open ? 'true' : 'false'}
      aria-pressed={open}
      aria-label={label}
      title="Coordinator — tap to ask, drag to move, Alt + arrows to nudge"
      style={{ width: size.width, height: size.height }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onKeyDown={onKeyDown}
      onClick={onClick}
    >
      <span className="mc-coord-mascot-aura" aria-hidden />
      <span ref={stageRef} className="mc-coord-mascot-stage" aria-hidden>
        <span ref={svgHostRef} className="mc-coord-mascot-svg" dangerouslySetInnerHTML={{ __html: MASCOT_SVG }} />
      </span>
      {unreadCount > 0 ? (
        <span className="mc-badge-counter mc-coord-mascot-badge" aria-hidden>
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      ) : null}
      <span className="mc-coord-mascot-plate" data-idle={word ? 'false' : 'true'} aria-hidden>
        {word ?? 'Coordinator'}
      </span>
    </button>
  )
}
