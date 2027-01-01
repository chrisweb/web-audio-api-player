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
    // resolves once a resume() started the context (or dispose() ran): what waits for audio
    whenRunning(): Promise<void>
    dispose(): Promise<void>
}

const notAllowed = (): PlayerError => new PlayerError('play_not_allowed', 'the browser keeps audio locked until a user interaction')

export function createAudioGraph(environment: Environment, options: AudioGraphOptions): AudioGraph {

    let context: AudioContext | null = options.audioContext ?? null
    let masterGain: GainNode | null = null
    // after dispose() the closed context stays: a call still in flight gets it, no new one
    let disposed = false
    let gain = options.gain
    // a suspend() that hasn't finished: the state still says running (Firefox)
    let suspending: Promise<void> | null = null
    let runningWaiters: (() => void)[] = []

    const notifyRunning = (): void => {
        const waiters = runningWaiters
        runningWaiters = []
        for (const waiter of waiters) {
            waiter()
        }
    }

    const contextNow = (): AudioContext => {
        if (disposed && context !== null) {
            return context
        }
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
            notifyRunning()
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
        notifyRunning()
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
        whenRunning: () => new Promise<void>((resolve) => {
            if (context !== null && context.state === 'running' && suspending === null) {
                resolve()
            } else {
                runningWaiters.push(resolve)
            }
        }),
        dispose: async () => {
            disposed = true
            notifyRunning()
            if (masterGain !== null) {
                masterGain.disconnect()
                masterGain = null
            }
            if (context !== null && context !== options.audioContext && context.state !== 'closed') {
                await context.close()
            }
        },
    }
}

// what a channel's player mode gets: its sounds connect to their own output (a gain node for
// fades), the outputs to the channel's gain node (its volume), that one to the master gain
export interface ChannelGraph {
    getContext(): Promise<AudioContext>
    // see AudioGraph.resume()
    resume(): Promise<AudioContext>
    // the sound's output, created on first use
    getSoundOutput(sound: object): Promise<GainNode>
    // the sound left the channel
    releaseSoundOutput(sound: object): void
    // the channel's volume
    setGain(gain: number): Promise<void>
    // disconnects the channel's nodes, the context stays (other channels use it)
    dispose(): void
}

export function createChannelGraph(graph: AudioGraph, options: { gain: number, volumeTransitionTime: number }): ChannelGraph {

    let channelGain: GainNode | null = null
    let gain = options.gain
    const outputs = new Map<object, GainNode>()
    let disposed = false

    const getChannelGain = async (): Promise<GainNode | null> => {
        const context = await graph.getContext()
        const masterGain = await graph.getMasterGain()
        // a call still in flight after dispose(): nothing gets connected
        if (disposed) {
            return null
        }
        // (another call may have created it while this one awaited)
        if (channelGain === null) {
            channelGain = context.createGain()
            channelGain.gain.value = gain
            channelGain.connect(masterGain)
        }
        return channelGain
    }

    return {
        getContext: graph.getContext,
        resume: graph.resume,
        getSoundOutput: async (sound) => {
            const node = await getChannelGain()
            if (node === null) {
                // a node that goes nowhere, for a call that came in before dispose()
                return (await graph.getContext()).createGain()
            }
            let output = outputs.get(sound)
            if (output === undefined) {
                output = node.context.createGain()
                output.connect(node)
                outputs.set(sound, output)
            }
            return output
        },
        releaseSoundOutput: (sound) => {
            outputs.get(sound)?.disconnect()
            outputs.delete(sound)
        },
        setGain: async (newGain) => {
            gain = newGain
            if (channelGain !== null) {
                channelGain.gain.setTargetAtTime(newGain, channelGain.context.currentTime, options.volumeTransitionTime / 1000)
            }
        },
        dispose: () => {
            disposed = true
            for (const output of outputs.values()) {
                output.disconnect()
            }
            outputs.clear()
            channelGain?.disconnect()
            channelGain = null
        },
    }
}
