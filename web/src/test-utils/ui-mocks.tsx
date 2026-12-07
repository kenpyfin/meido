/**
 * Plain-DOM stand-ins for the Radix-backed UI primitives, so component tests can drive
 * selects, switches, and inputs in happy-dom without pointer-event emulation.
 */
import React from 'react'

type SelectProps = {
  value?: string
  onValueChange?: (value: string) => void
  disabled?: boolean
  children?: React.ReactNode
}

function findTriggerLabel(children: React.ReactNode): string | undefined {
  let label: string | undefined
  React.Children.forEach(children, (child) => {
    if (label || !React.isValidElement(child)) return
    const props = child.props as { 'aria-label'?: string; children?: React.ReactNode }
    if (child.type === SelectTrigger) {
      label = props['aria-label']
      return
    }
    label = findTriggerLabel(props.children)
  })
  return label
}

export function Select({ value, onValueChange, disabled, children }: SelectProps) {
  return (
    <select
      aria-label={findTriggerLabel(children)}
      value={value ?? ''}
      disabled={disabled}
      onChange={(event) => onValueChange?.(event.target.value)}
    >
      {value === undefined || value === '' ? <option value="">Select</option> : null}
      {children}
    </select>
  )
}
export function SelectTrigger(_props: { 'aria-label'?: string; className?: string; children?: React.ReactNode }) {
  return null
}
export function SelectValue(_props: { placeholder?: string }) {
  return null
}
export function SelectContent({ children }: { children?: React.ReactNode }) {
  return <>{children}</>
}
export function SelectItem({ value, children, disabled }: { value: string; children?: React.ReactNode; disabled?: boolean }) {
  return (
    <option value={value} disabled={disabled}>
      {children}
    </option>
  )
}
export const selectModule = { Select, SelectTrigger, SelectValue, SelectContent, SelectItem }

export function Switch({
  checked,
  onCheckedChange,
  disabled,
  ...rest
}: {
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
  disabled?: boolean
  'aria-label'?: string
}) {
  return (
    <input
      type="checkbox"
      role="switch"
      aria-label={rest['aria-label']}
      checked={checked ?? false}
      disabled={disabled}
      onChange={(event) => onCheckedChange?.(event.target.checked)}
    />
  )
}
export const switchModule = { Switch }

export function Button({
  children,
  variant,
  size: _size,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string }) {
  return (
    <button data-variant={variant} {...props}>
      {children}
    </button>
  )
}
export const buttonModule = { Button }

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} />
}
export const inputModule = { Input }

export const dialogModule = {
  Dialog: ({ children, open }: { children: React.ReactNode; open?: boolean }) =>
    open === false ? null : <div>{children}</div>,
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
}

export function setInputValue(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

export function chooseOption(el: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
  setter?.call(el, value)
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

export function buttonByText(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)
}

export const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
