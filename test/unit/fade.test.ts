import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFade, equalPowerCurve } from '../../src/fade.ts'

const last = <T>(items: readonly T[]): T => items[items.length - 1] as T
const near = (actual: number, expected: number, message?: string) => assert.ok(Math.abs(actual - expected) < 1e-6, message ?? `${actual} is not ${expected}`)

// an AudioParam that records what gets scheduled, a clock and timers the test moves
function setup(initial = 0) {
    const calls: unknown[][] = []
    const param = {
        value: initial,
        cancelScheduledValues: (time: number) => { calls.push(['cancel', time]) },
        setValueAtTime: (value: number, time: number) => { calls.push(['set', value, time]) },
        linearRampToValueAtTime: (value: number, time: number) => { calls.push(['ramp', value, time]) },
    }
    let time = 0
    let nextId = 1
    const timers = new Map<number, { at: number, callback: () => void }>()
    const environment = {
        setTimeout: (callback: () => void, ms: number) => {
            timers.set(nextId, { at: time + ms / 1000, callback })
            return nextId++
        },
        clearTimeout: (id: number) => { timers.delete(id) },
    }
    const fade = createFade(param as unknown as AudioParam, () => time, environment)
    return {
        fade,
        calls,
        // the clock moves on, the timers that are due run
        advance: async (seconds: number) => {
            time += seconds
            for (const [id, timer] of [...timers]) {
                if (timer.at <= time + 1e-9) {
                    timers.delete(id)
                    timer.callback()
                }
            }
            await new Promise((resolve) => { setTimeout(resolve, 0) })
        },
        timers,
    }
}

test('equalPowerCurve(0, 1) follows sin, (1, 0) follows cos, the two together keep the loudness (sin² + cos² = 1)', () => {
    const fadeIn = equalPowerCurve(0, 1, 5)
    const fadeOut = equalPowerCurve(1, 0, 5)
    assert.equal(fadeIn.length, 5)
    for (let index = 0; index < 5; index++) {
        const angle = index / 4 * Math.PI / 2
        near(fadeIn[index] as number, Math.sin(angle))
        near(fadeOut[index] as number, Math.cos(angle))
        near((fadeIn[index] as number) ** 2 + (fadeOut[index] as number) ** 2, 1)
    }
    // from where a fade is, on the same path
    const rest = equalPowerCurve(Math.sin(Math.PI / 4), 1, 3)
    near(rest[0] as number, Math.sin(Math.PI / 4))
    near(rest[1] as number, Math.sin(3 * Math.PI / 8))
    near(rest[2] as number, 1)
})

// the ramps scheduled since the last setValueAtTime: [gain, time]
const ramps = (calls: unknown[][]) => {
    const start = calls.map((call) => call[0]).lastIndexOf('set')
    return calls.slice(start + 1).filter((call) => call[0] === 'ramp').map((call) => [call[1] as number, call[2] as number])
}

test('to() schedules linear ramps along the curve from the current gain, resolves true once reached, value() follows the curve', async () => {
    const t = setup(0)
    const done = t.fade.to(1, 1000)
    assert.deepEqual(t.calls.slice(0, 2), [['cancel', 0], ['set', 0, 0]])
    const points = ramps(t.calls)
    // about 50 points per second, on the sin path
    assert.equal(points.length, 49)
    for (const [gain, time] of points) {
        near(gain, Math.sin(time * Math.PI / 2), `${gain} at ${time}`)
    }
    near(last(points)[1], 1)
    await t.advance(0.5)
    near(t.fade.value(), Math.sin(Math.PI / 4))
    await t.advance(0.5)
    assert.equal(await done, true)
    assert.equal(t.fade.value(), 1)
})

test('a fade turned around halfway starts from the current gain and takes half the time back', async () => {
    const t = setup(0)
    const first = t.fade.to(1, 1000)
    await t.advance(0.5)
    const back = t.fade.to(0, 1000)
    // the newer to() takes over
    assert.equal(await first, false)
    const set = t.calls.filter((call) => call[0] === 'set').pop() as unknown[]
    near(set[1] as number, Math.sin(Math.PI / 4))
    assert.equal(set[2], 0.5)
    // half the time back, on the same path
    const points = ramps(t.calls)
    near(last(points)[0], 0)
    near(last(points)[1], 1)
    near(points[0]?.[0] as number, Math.sin(Math.PI / 4 - (Math.PI / 4) / (points.length)))
    await t.advance(0.25)
    near(t.fade.value(), Math.sin(Math.PI / 8))
    await t.advance(0.25)
    assert.equal(await back, true)
    assert.equal(t.fade.value(), 0)
    // the timer of the first fade doesn't fire later
    assert.equal(t.timers.size, 0)
})

test('duration 0 or the gain that is already there sets the target at once', async () => {
    const t = setup(1)
    assert.equal(await t.fade.to(0.25, 0), true)
    assert.deepEqual(last(t.calls), ['set', 0.25, 0])
    assert.equal(t.fade.value(), 0.25)
    assert.equal(await t.fade.to(0.25, 1000), true)
    assert.equal(t.timers.size, 0)
})

test('cancel() holds the gain where the fade is, the pending to() resolves false', async () => {
    const t = setup(1)
    const out = t.fade.to(0, 1000)
    await t.advance(0.5)
    t.fade.cancel()
    assert.equal(await out, false)
    near(t.fade.value(), Math.cos(Math.PI / 4))
    assert.deepEqual(t.calls.slice(-2).map((call) => call[0]), ['cancel', 'set'])
    near(last(t.calls)[1] as number, Math.cos(Math.PI / 4))
    assert.equal(t.timers.size, 0)
    // nothing to cancel
    t.fade.cancel()
})
