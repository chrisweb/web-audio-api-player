import type { Environment } from './environment.ts'

export interface SilentModeOptions {
    playInSilentMode: boolean
}

// what the silent switch of iOS does to the player
export interface SilentMode {
    // a sound starts playing, maybe in a user interaction; usesWebAudio: ajax and fetch mode, a
    // sounds channel (an audio element already plays like media)
    play(usesWebAudio: boolean): void
    // no sound plays anymore
    pause(): void
    // during a user interaction, without playing
    unlock(usesWebAudio: boolean): void
    dispose(): void
}

export function createSilentMode(environment: Pick<Environment, 'setAudioSessionType' | 'isAppleMobile' | 'createAudioElement'>, options: SilentModeOptions): SilentMode {

    let element: SilentElement | null = null

    // Safari 16.4 has an audio session, iOS before it gets the silent element
    const declare = (usesWebAudio: boolean): SilentElement | null => {
        const hasAudioSession = environment.setAudioSessionType(options.playInSilentMode ? 'playback' : 'ambient')
        if (hasAudioSession || !(options.playInSilentMode && usesWebAudio && environment.isAppleMobile)) {
            return null
        }
        element ??= createSilentElement(environment)
        return element
    }

    return {
        play: (usesWebAudio) => {
            declare(usesWebAudio)?.start()
        },
        pause: () => {
            element?.stop()
        },
        unlock: (usesWebAudio) => {
            declare(usesWebAudio)?.unlock()
        },
        dispose: () => {
            element?.dispose()
            element = null
        },
    }
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function base64(bytes: readonly number[]): string {
    let encoded = ''
    for (let index = 0; index < bytes.length; index += 3) {
        const count = Math.min(3, bytes.length - index)
        const triple = ((bytes[index] as number) << 16) | ((bytes[index + 1] ?? 0) << 8) | (bytes[index + 2] ?? 0)
        for (let char = 0; char < 4; char++) {
            encoded += char <= count ? BASE64.charAt((triple >> (18 - (char * 6))) & 63) : '='
        }
    }
    return encoded
}

// CD quality, like unmute.js: iOS mixes the sound of Web Audio to the format of the audio
// element that plays with it, a low quality element would lower the music's quality
const SAMPLE_RATE = 44100
const CHANNELS = 2
const BYTES_PER_SAMPLE = 2
const SECONDS = 0.1

// a tenth of a second of silence as a WAV data URL
export function silentWavUrl(): string {
    const frameSize = CHANNELS * BYTES_PER_SAMPLE
    const dataSize = Math.round(SAMPLE_RATE * SECONDS) * frameSize
    const bytes: number[] = []
    const text = (value: string): void => {
        for (const char of value) {
            bytes.push(char.charCodeAt(0))
        }
    }
    const uint16 = (value: number): void => { bytes.push(value & 255, (value >> 8) & 255) }
    const uint32 = (value: number): void => { bytes.push(value & 255, (value >> 8) & 255, (value >> 16) & 255, (value >>> 24) & 255) }
    text('RIFF')
    uint32(36 + dataSize)
    text('WAVE')
    text('fmt ')
    uint32(16)
    // PCM
    uint16(1)
    uint16(CHANNELS)
    uint32(SAMPLE_RATE)
    uint32(SAMPLE_RATE * frameSize)
    uint16(frameSize)
    uint16(BYTES_PER_SAMPLE * 8)
    text('data')
    uint32(dataSize)
    for (let index = 0; index < dataSize; index++) {
        bytes.push(0)
    }
    return `data:audio/wav;base64,${base64(bytes)}`
}

export interface SilentElement {
    // in a user interaction (iOS plays an audio element only then)
    start(): void
    stop(): void
    // in a user interaction: an element that played once may play later without one
    unlock(): void
    dispose(): void
}

// iOS before 16.4 (no Audio Session API): its silent switch mutes Web Audio, which plays like the
// ringer, but not an <audio> element; while one plays, the page's Web Audio plays like media too.
// So during playback a silent element plays in a loop (the idea of unmute.js)
export function createSilentElement(environment: Pick<Environment, 'createAudioElement'>): SilentElement {

    let element: HTMLAudioElement | null = null
    let playing = false

    const start = (): void => {
        if (element === null) {
            element = environment.createAudioElement()
            element.loop = true
            element.src = silentWavUrl()
        }
        playing = true
        // without it the music plays like the ringer: no reason to stop the player
        element.play().catch(() => {})
    }
    const stop = (): void => {
        playing = false
        element?.pause()
    }

    return {
        start,
        stop,
        unlock: () => {
            // one that plays is unlocked
            if (!playing) {
                start()
                stop()
            }
        },
        dispose: () => {
            playing = false
            if (element !== null) {
                element.pause()
                element.removeAttribute('src')
                element.load()
                element = null
            }
        },
    }
}
