import { test } from 'node:test'
import assert from 'node:assert/strict'
import { watchVisibility } from '../../src/visibility.ts'
import { installBrowser } from './helpers/browser.ts'
import { countListeners } from './helpers/listeners.ts'

test('hidden and visible again call their callbacks, detach removes the listener', async () => {
    const browser = installBrowser()
    const document = browser.window.document as unknown as Document
    const listeners = countListeners(document)
    const calls: string[] = []
    let hidden = false
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    const detach = watchVisibility(document, () => calls.push('hidden'), () => calls.push('visible'))
    assert.equal(listeners.count('visibilitychange'), 1)
    hidden = true
    document.dispatchEvent(new browser.window.Event('visibilitychange') as unknown as Event)
    hidden = false
    document.dispatchEvent(new browser.window.Event('visibilitychange') as unknown as Event)
    assert.deepEqual(calls, ['hidden', 'visible'])
    detach()
    assert.equal(listeners.count('visibilitychange'), 0)
    await browser.restore()
})
