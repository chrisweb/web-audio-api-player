import { PlayerError } from './errors.ts'
import type { VolumeStorage } from './volume.ts'

// everything the player needs from the browser, in one place, so that tests can
// hand in another browser and the legacy fallbacks get resolved only here
export interface Environment {
    readonly support: {
        readonly audioContext: boolean
        readonly audioElement: boolean
    }
    createAudioContext(): AudioContext
    createAudioElement(): HTMLAudioElement
    canPlayType(mimeType: string): string
    readonly document: Document
    readonly storage: VolumeStorage | null
    requestAnimationFrame(callback: FrameRequestCallback): number
    cancelAnimationFrame(id: number): void
    readonly XMLHttpRequest: typeof XMLHttpRequest
    // shows an error in the console as uncaught, without stopping the caller
    // (exceptions of the app's callbacks, errors nobody awaits without onError)
    reportError(error: unknown): void
    setTimeout(callback: () => void, ms: number): number
    clearTimeout(id: number): void
}

interface BrowserGlobals {
    AudioContext?: typeof AudioContext
    // Safari before 14.1 only has the prefixed version
    webkitAudioContext?: typeof AudioContext
    document: Document
    localStorage: Storage
    requestAnimationFrame: typeof requestAnimationFrame
    cancelAnimationFrame: typeof cancelAnimationFrame
    XMLHttpRequest: typeof XMLHttpRequest
    // since 2021 (Chrome 95, Firefox 93, Safari 15.4)
    reportError?: (error: unknown) => void
    setTimeout: (callback: () => void, ms?: number) => number
    clearTimeout: (id: number) => void
}

function readStorage(globals: BrowserGlobals): VolumeStorage | null {
    try {
        return globals.localStorage
    } catch {
        // privacy settings can block the access to localStorage
        return null
    }
}

export function browserEnvironment(globalObject: typeof globalThis = globalThis): Environment {
    const globals = globalObject as unknown as BrowserGlobals
    const AudioContextClass = globals.AudioContext ?? globals.webkitAudioContext
    const probe = globals.document.createElement('audio')
    const hasCanPlayType = typeof probe.canPlayType === 'function'
    return {
        support: {
            audioContext: AudioContextClass !== undefined,
            audioElement: hasCanPlayType,
        },
        createAudioContext: () => {
            if (AudioContextClass === undefined) {
                throw new PlayerError('not_supported', 'this browser has no Web Audio API (AudioContext)')
            }
            return new AudioContextClass()
        },
        createAudioElement: () => globals.document.createElement('audio'),
        canPlayType: (mimeType) => hasCanPlayType ? probe.canPlayType(mimeType) : '',
        document: globals.document,
        storage: readStorage(globals),
        requestAnimationFrame: (callback) => globals.requestAnimationFrame(callback),
        cancelAnimationFrame: (id) => globals.cancelAnimationFrame(id),
        XMLHttpRequest: globals.XMLHttpRequest,
        reportError: (error) => {
            if (typeof globals.reportError === 'function') {
                globals.reportError(error)
            } else {
                globals.setTimeout(() => { throw error })
            }
        },
        setTimeout: (callback, ms) => globals.setTimeout(callback, ms),
        clearTimeout: (id) => globals.clearTimeout(id),
    }
}
