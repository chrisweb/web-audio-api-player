import { PlayerError } from './errors.ts'
import type { VolumeStorage } from './volume.ts'

// everything the player needs from the browser, in one place, so that tests can
// hand in another browser and the legacy fallbacks get resolved only here
export interface Environment {
    readonly support: {
        readonly audioContext: boolean
        readonly audioElement: boolean
        readonly fetch: boolean
    }
    createAudioContext(): AudioContext
    createAudioElement(): HTMLAudioElement
    canPlayType(mimeType: string): string
    readonly document: Document
    readonly storage: VolumeStorage | null
    requestAnimationFrame(callback: FrameRequestCallback): number
    cancelAnimationFrame(id: number): void
    readonly XMLHttpRequest: typeof XMLHttpRequest
    // only called when support.fetch is true
    fetch(input: string, init: RequestInit): Promise<Response>
    // shows an error in the console as uncaught, without stopping the caller
    // (exceptions of the app's callbacks, errors nobody awaits without onError)
    reportError(error: unknown): void
    setTimeout(callback: () => void, ms: number): number
    clearTimeout(id: number): void
    // whether the browser lets audio start right now, null when it can't tell
    isAudioAllowed(): boolean | null
    // the type of the page's audio session (Safari 16.4): 'playback' plays in the silent mode of
    // iOS, 'ambient' doesn't; false where the browser has none. A type of the app for something
    // else stays ('play-and-record': WebKit refuses the microphone while the type is another one)
    setAudioSessionType(type: 'playback' | 'ambient'): boolean
    // iPhone, iPad and iPod (iPads also say they are a Mac, with a touch screen): the silent switch exists there
    readonly isAppleMobile: boolean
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
    fetch?: typeof fetch
    // since 2021 (Chrome 95, Firefox 93, Safari 15.4)
    reportError?: (error: unknown) => void
    setTimeout: (callback: () => void, ms?: number) => number
    clearTimeout: (id: number) => void
    navigator?: {
        // Firefox 112
        getAutoplayPolicy?: (type: 'audiocontext') => string
        // Chrome 72, Firefox 120, Safari 16.4
        userActivation?: { readonly isActive: boolean }
        // Safari 16.4
        audioSession?: { type: string }
        userAgent?: string
        maxTouchPoints?: number
    }
}

// the types a player sets, and the one of a page that set none
const PLAYER_SESSION_TYPES: readonly string[] = ['auto', 'playback', 'ambient']

function readStorage(globals: BrowserGlobals): VolumeStorage | null {
    try {
        return globals.localStorage
    } catch {
        // privacy settings can block the access to localStorage
        return null
    }
}

function isAppleMobile(globals: BrowserGlobals): boolean {
    const userAgent = globals.navigator?.userAgent ?? ''
    return /iPad|iPhone|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && (globals.navigator?.maxTouchPoints ?? 0) > 1)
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
            fetch: typeof globals.fetch === 'function',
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
        // called on globals: browsers throw "Illegal invocation" for a fetch without its window
        fetch: (input, init) => (globals.fetch as typeof fetch).call(globals, input, init),
        reportError: (error) => {
            if (typeof globals.reportError === 'function') {
                globals.reportError(error)
            } else {
                globals.setTimeout(() => { throw error })
            }
        },
        setTimeout: (callback, ms) => globals.setTimeout(callback, ms),
        clearTimeout: (id) => globals.clearTimeout(id),
        isAudioAllowed: () => {
            const navigator = globals.navigator
            const policy = navigator?.getAutoplayPolicy?.('audiocontext')
            if (policy === 'allowed' || policy === 'disallowed') {
                return policy === 'allowed'
            }
            // during a user interaction audio is always allowed
            return navigator?.userActivation?.isActive === true ? true : null
        },
        setAudioSessionType: (type) => {
            const audioSession = globals.navigator?.audioSession
            if (audioSession === undefined) {
                return false
            }
            // (setting it again does nothing)
            if (audioSession.type !== type && PLAYER_SESSION_TYPES.includes(audioSession.type)) {
                audioSession.type = type
            }
            return true
        },
        isAppleMobile: isAppleMobile(globals),
    }
}
