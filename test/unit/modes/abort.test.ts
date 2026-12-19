import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abortReason, throwIfAborted } from '../../../src/modes/abort.ts'

test('the signal reason when the browser has one', () => {
    const controller = new AbortController()
    controller.abort(new Error('stopped'))
    assert.throws(() => throwIfAborted(controller.signal), { message: 'stopped' })
    assert.doesNotThrow(() => throwIfAborted(new AbortController().signal))
})

test('an AbortError for browsers without AbortSignal.reason', () => {
    const oldSignal = { aborted: true, reason: undefined } as unknown as AbortSignal
    const reason = abortReason(oldSignal)
    assert.ok(reason instanceof DOMException)
    assert.equal((reason as DOMException).name, 'AbortError')
})
