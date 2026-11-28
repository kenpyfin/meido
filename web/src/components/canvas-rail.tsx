import React from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { IconListTree, IconMoreVertical } from './icons'
import {
  CANVAS_MSG_STATE,
  parseCanvasBridgeMessage,
  readCanvasThemeFromDocument,
  wrapCanvasHtml,
} from '../lib/canvas-bridge'
import { canvasSrcDocKey, type PersonaCanvas } from '../lib/canvases'

const WIDTH_KEY = 'mc-canvas-rail-width'
const COLLAPSED_KEY = 'mc-canvas-rail-collapsed'
const MIN_WIDTH = 280
const DEFAULT_WIDTH = 360

export type CanvasRailProps = {
  canvases: PersonaCanvas[]
  selected: PersonaCanvas | null
  loading?: boolean
  error?: string
  onSelect: (canvasId: string) => void
  onRename: (canvasId: string, title: string) => Promise<void> | void
  onTogglePin: (canvasId: string, pinned: boolean) => Promise<void> | void
  onDelete: (canvasId: string) => Promise<void> | void
  onPatchState: (canvasId: string, state: unknown) => Promise<void> | void
  onCanvasSend: (prompt: string, payload?: unknown) => void
  className?: string
  variant?: 'rail' | 'sheet'
}

function clampWidth(px: number, maxPct: number): number {
  const max = Math.max(MIN_WIDTH, Math.floor(window.innerWidth * maxPct))
  return Math.min(Math.max(Math.round(px), MIN_WIDTH), max)
}

function readWidth(): number {
  try {
    const raw = window.localStorage.getItem(WIDTH_KEY)
    const n = raw ? Number(raw) : DEFAULT_WIDTH
    if (!Number.isFinite(n)) return DEFAULT_WIDTH
    return clampWidth(n, 0.65)
  } catch {
    return DEFAULT_WIDTH
  }
}

function CanvasStage({
  canvas,
  onPatchState,
  onCanvasSend,
  className,
}: {
  canvas: PersonaCanvas
  onPatchState: (canvasId: string, state: unknown) => Promise<void> | void
  onCanvasSend: (prompt: string, payload?: unknown) => void
  className?: string
}) {
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null)
  const srcDocKey = canvasSrcDocKey(canvas)
  const theme = React.useMemo(() => readCanvasThemeFromDocument(document), [])
  const srcDoc = React.useMemo(
    () => wrapCanvasHtml(canvas.html, canvas.state_json, theme),
    // Reload only when id/version change; state-only updates go via postMessage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [srcDocKey, theme],
  )
  const debounceRef = React.useRef<number | null>(null)
  const canvasIdRef = React.useRef(canvas.id)
  canvasIdRef.current = canvas.id

  React.useEffect(() => {
    const iframe = iframeRef.current
    if (!iframe?.contentWindow) return
    iframe.contentWindow.postMessage(
      { type: CANVAS_MSG_STATE, state: canvas.state_json ?? {} },
      '*',
    )
  }, [canvas.state_json, srcDocKey])

  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const iframe = iframeRef.current
      if (!iframe || event.source !== iframe.contentWindow) return
      const msg = parseCanvasBridgeMessage(event.data)
      if (!msg) return
      if (msg.type === 'meido:setState') {
        if (debounceRef.current) window.clearTimeout(debounceRef.current)
        debounceRef.current = window.setTimeout(() => {
          void onPatchState(canvasIdRef.current, msg.state)
        }, 250)
        return
      }
      if (msg.type === 'meido:action') {
        onCanvasSend(msg.prompt, msg.payload)
      }
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      if (debounceRef.current) window.clearTimeout(debounceRef.current)
    }
  }, [onCanvasSend, onPatchState])

  return (
    <iframe
      ref={iframeRef}
      title={canvas.title || 'Canvas'}
      className={className ?? 'mc-canvas-stage'}
      sandbox="allow-scripts"
      srcDoc={srcDoc}
    />
  )
}

export function CanvasRail({
  canvases,
  selected,
  loading = false,
  error = '',
  onSelect,
  onRename,
  onTogglePin,
  onDelete,
  onPatchState,
  onCanvasSend,
  className,
  variant = 'rail',
}: CanvasRailProps) {
  const [width, setWidth] = React.useState(DEFAULT_WIDTH)
  const [collapsed, setCollapsed] = React.useState(false)
  const [expanded, setExpanded] = React.useState(false)
  const [editing, setEditing] = React.useState(false)
  const [draftTitle, setDraftTitle] = React.useState('')
  const [deleteId, setDeleteId] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const dragRef = React.useRef<{ startX: number; startWidth: number } | null>(null)

  React.useEffect(() => {
    setWidth(readWidth())
    try {
      setCollapsed(window.localStorage.getItem(COLLAPSED_KEY) === '1')
    } catch {
      setCollapsed(false)
    }
  }, [])

  const persistWidth = (next: number) => {
    setWidth(next)
    try {
      window.localStorage.setItem(WIDTH_KEY, String(next))
    } catch {
      // Width still applies for this view.
    }
  }

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      const next = !value
      try {
        window.localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0')
      } catch {
        // Collapse still applies for this view.
      }
      return next
    })
  }

  const onResizePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (variant !== 'rail' || collapsed) return
    event.preventDefault()
    dragRef.current = { startX: event.clientX, startWidth: width }
    const target = event.currentTarget
    target.setPointerCapture(event.pointerId)
  }

  const onResizePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return
    const delta = event.clientX - dragRef.current.startX
    persistWidth(clampWidth(dragRef.current.startWidth + delta, 0.65))
  }

  const onResizePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return
    dragRef.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // Ignore if capture already released.
    }
  }

  const commitRename = async () => {
    if (!selected) return
    const title = draftTitle.trim()
    if (!title || title === selected.title) {
      setEditing(false)
      return
    }
    setBusy(true)
    try {
      await onRename(selected.id, title)
      setEditing(false)
    } finally {
      setBusy(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleteId) return
    setBusy(true)
    try {
      await onDelete(deleteId)
      setDeleteId(null)
      setExpanded(false)
    } finally {
      setBusy(false)
    }
  }

  if (variant === 'rail' && collapsed) {
    return (
      <div className={`mc-canvas-rail mc-canvas-rail-collapsed ${className ?? ''}`}>
        <button
          type="button"
          className="mc-canvas-rail-collapse"
          onClick={toggleCollapsed}
          aria-expanded={false}
          aria-label="Show canvas"
          title="Show canvas"
        >
          <IconListTree />
        </button>
      </div>
    )
  }

  const stage = selected ? (
    <CanvasStage
      canvas={selected}
      onPatchState={onPatchState}
      onCanvasSend={onCanvasSend}
      className="mc-canvas-stage"
    />
  ) : (
    <div className="mc-canvas-empty">
      <p className="text-sm font-medium">Interactive canvas</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Ask the assistant to build a mini-app here — a comparison table, checklist, calculator, or
        dashboard you can click through instead of reading a long reply.
      </p>
    </div>
  )

  return (
    <div
      className={`mc-canvas-rail ${className ?? ''}`}
      style={variant === 'rail' ? { width } : undefined}
      data-variant={variant}
    >
      <div className="mc-canvas-rail-head">
        <div className="mc-canvas-rail-title">Canvas</div>
        <div className="mc-canvas-rail-actions">
          {variant === 'rail' ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="cursor-pointer"
              onClick={toggleCollapsed}
              aria-label="Hide canvas"
              title="Hide canvas"
            >
              Hide
            </Button>
          ) : null}
          {selected ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="cursor-pointer"
              onClick={() => setExpanded(true)}
            >
              Expand
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="cursor-pointer"
                aria-label="Canvas actions"
              >
                <IconMoreVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {selected ? (
                <>
                  <DropdownMenuItem
                    onClick={() => {
                      setDraftTitle(selected.title)
                      setEditing(true)
                    }}
                  >
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      void onTogglePin(selected.id, !selected.pinned)
                    }}
                  >
                    {selected.pinned ? 'Unpin' : 'Pin'}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive"
                    onClick={() => setDeleteId(selected.id)}
                  >
                    Delete canvas
                  </DropdownMenuItem>
                </>
              ) : (
                <DropdownMenuItem disabled>No canvas selected</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {canvases.length > 0 ? (
        <label className="mc-canvas-switcher">
          <span className="sr-only">Active canvas</span>
          <select
            className="mc-canvas-switcher-select"
            value={selected?.id ?? ''}
            onChange={(event) => {
              if (event.target.value) onSelect(event.target.value)
            }}
          >
            {canvases.map((canvas) => (
              <option key={canvas.id} value={canvas.id}>
                {canvas.pinned ? '★ ' : ''}
                {canvas.title || 'Untitled canvas'}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {loading ? <p className="mc-canvas-note">Loading canvases…</p> : null}
      {!loading && error ? (
        <p className="mc-canvas-note" role="alert">
          {error}
        </p>
      ) : null}

      <div className="mc-canvas-stage-wrap">{stage}</div>

      {variant === 'rail' ? (
        <div
          className="mc-canvas-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize canvas"
          onPointerDown={onResizePointerDown}
          onPointerMove={onResizePointerMove}
          onPointerUp={onResizePointerUp}
          onPointerCancel={onResizePointerUp}
        />
      ) : null}

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename canvas</DialogTitle>
            <DialogDescription>The title appears in the canvas switcher.</DialogDescription>
          </DialogHeader>
          <Input
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
            placeholder="Canvas title"
            autoFocus
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy || !draftTitle.trim()} onClick={() => void commitRename()}>
              {busy ? 'Saving…' : 'Save title'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleteId)} onOpenChange={(open) => !open && setDeleteId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete canvas</DialogTitle>
            <DialogDescription>
              This removes the mini-app and its saved state. The chat history stays.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteId(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void confirmDelete()}
            >
              {busy ? 'Deleting…' : 'Delete canvas'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="mc-canvas-expand-dialog max-w-[min(96vw,72rem)]">
          <DialogHeader>
            <DialogTitle>{selected?.title || 'Canvas'}</DialogTitle>
            <DialogDescription>
              Expanded view keeps the live bridge to chat. Close returns to the rail.
            </DialogDescription>
          </DialogHeader>
          <div className="mc-canvas-expand-stage">
            {selected ? (
              <CanvasStage
                canvas={selected}
                onPatchState={onPatchState}
                onCanvasSend={(prompt, payload) => {
                  onCanvasSend(prompt, payload)
                  setExpanded(false)
                }}
                className="mc-canvas-stage mc-canvas-stage-expanded"
              />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
