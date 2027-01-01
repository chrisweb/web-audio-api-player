import { PlayerError } from './errors.ts'
import type { Environment } from './environment.ts'

// a fade option: milliseconds from 0
export function assertFade(fade: number, what = 'a fade'): number {
    if (!Number.isFinite(fade) || fade < 0) {
        throw new PlayerError('invalid_argument', `${what} is a number of milliseconds from 0, got ${String(fade)}`)
    }
    return fade
}

// points of a fade per second: linear ramps between them (Firefox refuses new events while a
// setValueCurveAtTime curve runs, whatever gets cancelled, so a curve could never turn around)
const POINTS_PER_SECOND = 50

// seconds: a fade starts this long after the context's time and counts as done this long after
// its end. The browser renders audio ahead in blocks (about 11 ms in Chromium and Firefox): a
// ramp from the context's time can start in the past (a jump at its start, a click), and what
// stops the sound right at the ramp's end can come a block before it
export const FADE_LEAD = 0.03

// the gains of an equal-power fade between two gains (0 to 1): the gain is sin(angle), the
// angle moves evenly; a fade in follows sin, a fade out cos, together they keep the loudness
export function equalPowerCurve(from: number, to: number, points: number): Float32Array {
    const start = Math.asin(from)
    const end = Math.asin(to)
    const curve = new Float32Array(points)
    for (let index = 0; index < points; index++) {
        curve[index] = Math.sin(start + (end - start) * index / (points - 1))
    }
    return curve
}

export interface Fade {
    // fades to the gain (0 to 1) in duration ms for a whole fade (0 to 1 or 1 to 0), less from
    // a gain in between (a fade that turns around), or exactly duration ms when not scaled;
    // resolves true once there, false when a newer to() or cancel() took over
    to(target: number, duration: number, scaled?: boolean): Promise<boolean>
    // the gain now (the browser's AudioParam value isn't reliable during a curve)
    value(): number
    // holds the gain where it is
    cancel(): void
}

interface Ramp {
    from: number
    to: number
    start: number
    end: number
    timer: number
    resolve(reached: boolean): void
}

// now: the audio context's time (seconds)
export function createFade(param: AudioParam, now: () => number, environment: Pick<Environment, 'setTimeout' | 'clearTimeout'>): Fade {

    let gain = param.value
    let ramp: Ramp | null = null

    const value = (): number => {
        if (ramp === null) {
            return gain
        }
        const progress = Math.min(1, Math.max(0, (now() - ramp.start) / (ramp.end - ramp.start)))
        return Math.sin(ramp.from + (ramp.to - ramp.from) * progress)
    }

    // ends the running ramp where it is
    const stop = (): void => {
        if (ramp !== null) {
            gain = value()
            environment.clearTimeout(ramp.timer)
            ramp.resolve(false)
            ramp = null
        }
    }

    return {
        to: (target, duration, scaled = true) => {
            const current = value()
            const time = now()
            stop()
            const from = Math.asin(current)
            const to = Math.asin(target)
            const seconds = to === from ? 0 : duration / 1000 * (scaled ? Math.abs(to - from) / (Math.PI / 2) : 1)
            param.cancelScheduledValues(time)
            if (seconds <= 0) {
                param.setValueAtTime(target, time)
                gain = target
                return Promise.resolve(true)
            }
            // the gain holds from now until the ramp starts (cancelScheduledValues(time) also
            // removed what got set for this very time, a running ramp stops where it is)
            const start = time + FADE_LEAD
            param.setValueAtTime(current, time)
            param.setValueAtTime(current, start)
            const curve = equalPowerCurve(current, target, Math.max(2, Math.ceil(seconds * POINTS_PER_SECOND)))
            for (let index = 1; index < curve.length; index++) {
                param.linearRampToValueAtTime(curve[index] as number, start + seconds * index / (curve.length - 1))
            }
            return new Promise<boolean>((resolve) => {
                // (a newer to() or cancel() clears it)
                const timer = environment.setTimeout(() => {
                    ramp = null
                    gain = target
                    resolve(true)
                }, (seconds + 2 * FADE_LEAD) * 1000)
                ramp = { from, to, start, end: start + seconds, timer, resolve }
            })
        },
        value,
        cancel: () => {
            if (ramp !== null) {
                stop()
                const time = now()
                param.cancelScheduledValues(time)
                param.setValueAtTime(gain, time)
            }
        },
    }
}
