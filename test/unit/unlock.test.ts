import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attachUnlockListeners } from '../../src/unlock.ts'
import { PlayerError } from '../../src/errors.ts'
import { installBrowser } from './helpers/browser.ts'
import { countListeners } from './helpers/listeners.ts'

const EVENTS = ['keydown', 'mousedown', 'pointerdown', 'pointerup', 'touchend']
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

test('the listeners go after the first successful unlock', async () => {
    const browser = installBrowser()
    const document = browser.window.document as unknown as Document
    const listeners = countListeners(document)
    let calls = 0
    attachUnlockListeners(document, async () => { calls += 1 }, () => {})
    assert.deepEqual(EVENTS.map((type) => listeners.count(type)), [1, 1, 1, 1, 1])
    document.dispatchEvent(new browser.window.Event('mousedown') as unknown as Event)
    await settle()
    assert.deepEqual(EVENTS.map((type) => listeners.count(type)), [0, 0, 0, 0, 0])
    document.dispatchEvent(new browser.window.Event('keydown') as unknown as Event)
    await settle()
    assert.equal(calls, 1)
    await browser.restore()
})

test('a failed unlock reaches onError and the listeners stay', async () => {
    const browser = installBrowser()
    const document = browser.window.document as unknown as Document
    const listeners = countListeners(document)
    const errors: PlayerError[] = []
    attachUnlockListeners(document, () => Promise.reject(new Error('NotAllowedError')), (error) => errors.push(error))
    document.dispatchEvent(new browser.window.Event('touchend') as unknown as Event)
    await settle()
    assert.equal(errors.length, 1)
    assert.equal(errors[0]?.code, 'play_not_allowed')
    assert.deepEqual(EVENTS.map((type) => listeners.count(type)), [1, 1, 1, 1, 1])
    const notAllowed = new PlayerError('play_not_allowed', 'locked')
    attachUnlockListeners(document, () => Promise.reject(notAllowed), (error) => errors.push(error))
    document.dispatchEvent(new browser.window.Event('keydown') as unknown as Event)
    await settle()
    assert.ok(errors.includes(notAllowed))
    await browser.restore()
})

test('events during a running unlock are ignored, detach removes everything', async () => {
    const browser = installBrowser()
    const document = browser.window.document as unknown as Document
    const listeners = countListeners(document)
    let calls = 0
    let finish = () => {}
    const detach = attachUnlockListeners(document, () => new Promise<void>((resolve) => { calls += 1; finish = resolve }), () => {})
    document.dispatchEvent(new browser.window.Event('pointerdown') as unknown as Event)
    document.dispatchEvent(new browser.window.Event('pointerup') as unknown as Event)
    assert.equal(calls, 1)
    detach()
    assert.deepEqual(EVENTS.map((type) => listeners.count(type)), [0, 0, 0, 0, 0])
    finish()
    await settle()
    detach()
    await browser.restore()
})
