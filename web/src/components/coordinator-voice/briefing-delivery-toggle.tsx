import type { KeyboardEvent } from 'react'
import { AudioLines, Bell } from 'lucide-react'
import type { DeliveryMode } from '@/lib/coordinator-voice/types'

const OPTIONS: Array<{
  id: DeliveryMode
  label: string
  hint: string
  Icon: typeof AudioLines
}> = [
  {
    id: 'auto_speak',
    label: 'Auto-speak',
    hint: 'Headmaid reads new briefings aloud as they arrive.',
    Icon: AudioLines,
  },
  {
    id: 'chime_click',
    label: 'Chime + click',
    hint: 'A chime plays. Press Play briefing on the card when you want to hear it.',
    Icon: Bell,
  },
]

export type BriefingDeliveryToggleProps = {
  value: DeliveryMode
  onChange: (mode: DeliveryMode) => void
}

/**
 * Sliding segmented switch for briefing delivery. One control, two exclusive modes —
 * not a pair of action buttons. Pattern: iOS UISegmentedControl / Linear view toggle.
 */
export function BriefingDeliveryToggle({ value, onChange }: BriefingDeliveryToggleProps) {
  const selectedIndex = OPTIONS.findIndex((option) => option.id === value)

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const next = event.key === 'ArrowRight' ? 1 : 0
    const option = OPTIONS[next]
    if (option && option.id !== value) onChange(option.id)
  }

  return (
    <div className="mc-coord-delivery-block">
      <span className="sr-only" id="mc-coord-delivery-label">
        When a briefing arrives
      </span>
      <div
        className="mc-coord-delivery-switch"
        role="radiogroup"
        aria-labelledby="mc-coord-delivery-label"
        data-mode={value}
        onKeyDown={onKeyDown}
      >
        <span className="mc-coord-delivery-thumb" aria-hidden="true" data-index={selectedIndex} />
        {OPTIONS.map((option) => {
          const selected = option.id === value
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={selected}
              title={option.hint}
              className="mc-coord-delivery-option"
              data-selected={selected ? 'true' : 'false'}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(option.id)}
            >
              <option.Icon className="mc-coord-delivery-icon" aria-hidden />
              <span>{option.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function deliveryModeHint(value: DeliveryMode): string {
  return (OPTIONS.find((option) => option.id === value) ?? OPTIONS[1]).hint
}
