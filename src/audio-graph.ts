import { PlayerError } from './errors.ts'
import type { Environment } from './environment.ts'

export interface AudioGraphOptions {
    // an AudioContext of the app (custom audio graph): used, never closed
    audioContext?: AudioContext
    // the gain of the master gain node when it gets created
    gain: number
    // ms
    volumeTransitionTime: number
}

// the AudioContext and the player's master gain node: every sound connects to it
export interface AudioGraph {
    getContext(): Promise<AudioContext>
    getMasterGain(): Promise<GainNode>
    setGain(gain: number): Promise<void>
    freeze(): Promise<void>
    unlock(): Promise<void>
    dispose(): Promise<void>
}

export function createAudioGraph(environment: Environment, options: AudioGraphOptions): AudioGraph {

    let context: AudioContext | null = options.audioContext ?? null
    let masterGain: GainNode | null = null
    let gain = options.gain

    const getContext = async (): Promise<AudioContext> => {
        if (context === null || context.state === 'closed') {
            context = environment.createAudioContext()
            masterGain = null
        }
        // browsers without resume() run their context right away
        if (context.state === 'suspended' && typeof context.resume === 'function') {
            await context.resume()
        }
        return context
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
        getMasterGain,
        setGain: async (newGain) => {
            gain = newGain
            if (masterGain !== null && context !== null) {
                masterGain.gain.setTargetAtTime(newGain, context.currentTime, options.volumeTransitionTime / 1000)
            }
        },
        freeze: async () => {
            if (context !== null && context.state === 'running' && typeof context.suspend === 'function') {
                await context.suspend()
            }
        },
        unlock: async () => {
            const audioContext = await getContext()
            // still suspended after resume(): locked (a context without resume() runs right away)
            if (audioContext.state === 'suspended' && typeof audioContext.resume === 'function') {
                throw new PlayerError('play_not_allowed', 'the browser keeps audio locked until a user interaction')
            }
            // playing a silent sample during a user interaction unlocks audio on iOS
            const source = audioContext.createBufferSource()
            source.buffer = audioContext.createBuffer(1, 1, 22050)
            source.connect(audioContext.destination)
            source.start(0)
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
