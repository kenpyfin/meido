import { describe, expect, it } from 'vitest'
import {
  escapeScriptJson,
  parseCanvasBridgeMessage,
  stripConflictingDocumentTags,
  wrapCanvasHtml,
} from './canvas-bridge'

describe('canvas-bridge', () => {
  it('escapes script-breaking sequences in JSON', () => {
    const encoded = escapeScriptJson({ evil: '</script><script>alert(1)' })
    expect(encoded).toContain('\\u003c')
    expect(encoded).not.toContain('</script>')
  })

  it('strips conflicting CSP meta and base tags', () => {
    const cleaned = stripConflictingDocumentTags(
      '<meta http-equiv="Content-Security-Policy" content="default-src *"><base href="https://evil.example/"><p>ok</p>',
    )
    expect(cleaned).not.toMatch(/content-security-policy/i)
    expect(cleaned).not.toMatch(/<base\b/i)
    expect(cleaned).toContain('<p>ok</p>')
  })

  it('wraps fragment HTML with host CSP and window.meido', () => {
    const doc = wrapCanvasHtml('<button id="go">Go</button>', {
      note: '</script>',
      score: 2,
    })
    expect(doc).toContain("Content-Security-Policy")
    expect(doc).toContain("default-src 'none'")
    expect(doc).toContain('window.meido=')
    expect(doc).toContain('window.meidoHelpers')
    expect(doc).toContain('meido:setState')
    expect(doc).toContain('<button id="go">Go</button>')
    expect(doc).toContain('\\u003c')
    expect(doc).not.toMatch(/<\/script><script>/i)
  })

  it('injects into a full HTML document without keeping a conflicting CSP', () => {
    const doc = wrapCanvasHtml(
      '<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"></head><body><h1>Hi</h1></body></html>',
      { a: 1 },
    )
    expect(doc).toContain("default-src 'none'")
    expect(doc).not.toContain('default-src *')
    expect(doc).toContain('<h1>Hi</h1>')
    expect(doc).toContain('window.meido=')
  })

  it('parses bridge messages and rejects empty actions', () => {
    expect(parseCanvasBridgeMessage({ type: 'meido:setState', state: { x: 1 } })).toEqual({
      type: 'meido:setState',
      state: { x: 1 },
    })
    expect(
      parseCanvasBridgeMessage({ type: 'meido:action', prompt: ' Compare ', payload: { id: 3 } }),
    ).toEqual({
      type: 'meido:action',
      prompt: 'Compare',
      payload: { id: 3 },
    })
    expect(parseCanvasBridgeMessage({ type: 'meido:action', prompt: '   ' })).toBeNull()
    expect(parseCanvasBridgeMessage({ type: 'other' })).toBeNull()
  })
})
