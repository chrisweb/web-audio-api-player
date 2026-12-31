import { PlayerError } from './errors.ts'
import type { Environment } from './environment.ts'

export interface AudioGraphOptions {
    // an AudioContext of the app (custom audio graph): used, never suspended or closed (the app
    // may play its own sounds on it)
    audioContext?: AudioContext
    // the gain of the master gain node when it gets created
    gain: number
    // ms
    volumeTransitionTime: number
    // ms: how long resume() waits for a suspended context to start, when the browser can't
    // tell whether audio is allowed
    resumeTimeout: number
}

// the AudioContext and the player's master gain node: every sound connects to it
export interface AudioGraph {
    // the context, created on first use, not started (decoding and building nodes don't need that)
    getContext(): Promise<AudioContext>
    // starts the context: rejects with play_not_allowed while the browser keeps audio locked
    resume(): Promise<AudioContext>
    getMasterGain(): Promise<GainNode>
    setGain(gain: number): Promise<void>
    freeze(): Promise<void>
    unlock(): Promise<void>
    dispose(): Promise<void>
}

const notAllowed = (): PlayerError => new PlayerError('play_not_allowed', 'the browser keeps audio locked until a user interaction')

export function createAudioGraph(environment: Environment, options: AudioGraphOptions): AudioGraph {

    let context: AudioContext | null = options.audioContext ?? null
    let masterGain: GainNode | null = null
    let gain = options.gain
    // a suspend() that hasn't finished: the state still says running (Firefox)
    let suspending: Promise<void> | null = null

    const contextNow = (): AudioContext => {
        if (context === null || context.state === 'closed') {
            context = environment.createAudioContext()
            masterGain = null
        }
        return context
    }

    const getContext = async (): Promise<AudioContext> => contextNow()

    // iOS sends Web Audio to the speaker only once a sound started during a user interaction,
    // starting the context isn't enough: a sample of silence, started right away
    const playSilentSample = (audioContext: AudioContext): void => {
        const source = audioContext.createBufferSource()
        source.buffer = audioContext.createBuffer(1, 1, 22050)
        source.connect(audioContext.destination)
        source.start(0)
    }

    // synchronous up to the resume() call: Safari only allows it during the user interaction
    const resume = async (): Promise<AudioContext> => {
        const audioContext = contextNow()
        // browsers without resume() run their context right away; a running context with a
        // pending suspend() still needs resume(), the browser runs them in order
        if ((audioContext.state === 'running' && suspending === null) || typeof audioContext.resume !== 'function') {
            return audioContext
        }
        const allowed = environment.isAudioAllowed()
        if (allowed === false) {
            throw notAllowed()
        }
        playSilentSample(audioContext)
        const resumed = audioContext.resume().catch(() => {})
        if (allowed) {
            // starting can take a while (opening the audio output), wait for it
            await resumed
        } else {
            // without a user gesture Chrome and Firefox keep resume() pending until there is
            // one, other browsers reject it: wait a moment, a context that didn't start is locked
            let timer = 0
            const timeout = new Promise<void>((resolve) => { timer = environment.setTimeout(resolve, options.resumeTimeout) })
            await Promise.race([resumed, timeout])
            environment.clearTimeout(timer)
        }
        // (the type of state doesn't know that resume() changes it)
        if ((audioContext.state as AudioContextState) !== 'running') {
            throw notAllowed()
        }
        return audioContext
    }

    const getMasterGain = async (): Promise<GainNode> => {
        const audioContext = await getContext()
        if (masterGain === null) {
            masterGain = audioContext.createGain()
            masterGain.gain.value = gain
            masterGain.connect(audioContext.destination)
        }
        return masterGain
    }

    return {
        getContext,
        resume,
        getMasterGain,
        setGain: async (newGain) => {
            gain = newGain
            if (masterGain !== null && context !== null) {
                masterGain.gain.setTargetAtTime(newGain, context.currentTime, options.volumeTransitionTime / 1000)
            }
        },
        freeze: async () => {
            if (context !== null && context !== options.audioContext && context.state === 'running' && typeof context.suspend === 'function') {
                const pending = context.suspend()
                suspending = pending
                try {
                    await pending
                } finally {
                    if (suspending === pending) {
                        suspending = null
                    }
                }
            }
        },
        unlock: async () => {
            await resume()
        },
        dispose: async () => {
            if (masterGain !== null) {
                masterGain.disconnect()
                masterGain = null
            }
            if (context !== null && context !== options.audioContext && context.state !== 'closed') {
                await context.close()
            }
            context = null
        },
    }
}
