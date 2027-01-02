import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startProgressLoop } from '../../src/progress.ts'

function manualFrames() {
    let nextId = 1
    const pending = new Map<number, FrameRequestCallback>()
    return {
        requestAnimationFrame: (callback: FrameRequestCallback) => { const id = nextId++; pending.set(id, callback); return id },
        cancelAnimationFrame: (id: number) => { pending.delete(id) },
        frame: (timestamp: number) => {
            const callbacks = [...pending.values()]
            pending.clear()
            for (const callback of callbacks) {
                callback(timestamp)
            }
        },
        get pending() { return pending.size },
    }
}

test('ticks at most every interval, from the first frame on', () => {
    const frames = manualFrames()
    let ticks = 0
    startProgressLoop(frames, 200, () => { ticks += 1 })
    frames.frame(1000)
    assert.equal(ticks, 1)
    frames.frame(1100)
    assert.equal(ticks, 1)
    frames.frame(1200)
    assert.equal(ticks, 2)
})

test('stop ends the loop for good', () => {
    const frames = manualFrames()
    let ticks = 0
    const stop = startProgressLoop(frames, 200, () => { ticks += 1 })
    frames.frame(1000)
    stop()
    assert.equal(frames.pending, 0)
    frames.frame(2000)
    assert.equal(ticks, 1)
})

test('a tick that stops the loop gets no further frames', () => {
    const frames = manualFrames()
    let ticks = 0
    let stop = () => {}
    stop = startProgressLoop(frames, 200, () => { ticks += 1; stop() })
    frames.frame(1000)
    frames.frame(2000)
    assert.equal(ticks, 1)
    assert.equal(frames.pending, 0)
})
