import { describe, expect, it } from 'vitest'
import { asEngineId, ENGINE_OPTIONS, engineLabel } from './agent-engine'

describe('agent-engine', () => {
  it('includes antigravity in ENGINE_OPTIONS', () => {
    expect(ENGINE_OPTIONS.some((o) => o.id === 'antigravity')).toBe(true)
    expect(engineLabel('antigravity')).toBe('Antigravity')
  })

  it('parses antigravity engine id', () => {
    expect(asEngineId('antigravity')).toBe('antigravity')
    expect(asEngineId('cursor')).toBe('cursor')
    expect(asEngineId('unknown')).toBe('classic')
  })
})
