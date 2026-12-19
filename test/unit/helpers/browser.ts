// a browser for unit tests: a happy-dom window with the Web Audio API of standardized-audio-context-mock
import { Window } from 'happy-dom'
import { AudioContext as MockAudioContext } from 'standardized-audio-context-mock'

export interface InstallBrowserOptions {
    // only the prefixed webkitAudioContext (Safari before 14.1)
    webkitOnly?: boolean
    // an AudioContext without resume() and suspend() (very old browsers)
    withoutResume?: boolean
    // no AudioContext at all
    withoutWebAudio?: boolean
    // happy-dom answers '' for every type, tests decide what the browser plays
    canPlayType?: (mimeType: string) => string
}

export interface InstalledBrowser {
    window: Window
    globals: typeof globalThis
    restore(): Promise<void>
}

function contextWithoutResume(): typeof MockAudioContext {
    return function AudioContextWithoutResume() {
        const context = new MockAudioContext()
        Object.defineProperty(context, 'resume', { value: undefined })
        Object.defineProperty(context, 'suspend', { value: undefined })
        return context
    } as unknown as typeof MockAudioContext
}

export const playsEverything = (): string => 'maybe'

export function installBrowser(options: InstallBrowserOptions = {}): InstalledBrowser {
    const window = new Window({ url: 'http://localhost/' })
    const AudioContextClass = options.withoutResume === true ? contextWithoutResume() : MockAudioContext
    const target = window as unknown as Record<string, unknown>
    if (options.withoutWebAudio === true) {
        target.AudioContext = undefined
    } else if (options.webkitOnly === true) {
        target.AudioContext = undefined
        target.webkitAudioContext = AudioContextClass
    } else {
        target.AudioContext = AudioContextClass
    }
    const canPlayType = options.canPlayType ?? playsEverything
    window.HTMLMediaElement.prototype.canPlayType = canPlayType
    return {
        window,
        globals: window as unknown as typeof globalThis,
        restore: () => window.happyDOM.close(),
    }
}
