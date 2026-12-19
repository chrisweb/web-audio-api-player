import type { Environment } from './environment.ts'

export type AnimationFrames = Pick<Environment, 'requestAnimationFrame' | 'cancelAnimationFrame'>

// calls tick at most every intervalTime ms, on animation frames (a busy browser calls it
// less often), from the first frame on; the returned function stops the loop for good
export function startProgressLoop(frames: AnimationFrames, intervalTime: number, tick: () => void): () => void {

    let running = true
    let lastTick = Number.NEGATIVE_INFINITY
    let frameId = 0

    const onFrame = (timestamp: number): void => {
        if (timestamp - lastTick >= intervalTime) {
            lastTick = timestamp
            tick()
        }
        // tick() can stop the loop
        if (running) {
            frameId = frames.requestAnimationFrame(onFrame)
        }
    }

    frameId = frames.requestAnimationFrame(onFrame)

    return () => {
        running = false
        frames.cancelAnimationFrame(frameId)
    }
}
