// a player with the real audio mode (two audio elements per channel) on happy-dom: its elements
// finish loading on their own (canplaythrough a moment after load()), play() and pause() work
import { createPlayerWithEnvironment } from '../../../src/player.ts'
import { browserEnvironment } from '../../../src/environment.ts'
import type { PlayerOptions, SoundView } from '../../../src/types.ts'
import { installBrowser } from './browser.ts'

// players a failed assertion left open keep the process alive: afterEach(cleanupAudioModePlayers)
const open = new Set<{ restore(): Promise<void> }>()

export async function cleanupAudioModePlayers(): Promise<void> {
    for (const player of [...open]) {
        await player.restore()
    }
}

export function createAudioModePlayer(options: PlayerOptions = {}) {
    const browser = installBrowser()
    const own = browserEnvironment(browser.globals)
    const elements: HTMLAudioElement[] = []
    // every source an element got (a data: URL needs media-src data: in a Content-Security-Policy)
    const sources: string[] = []
    const environment = {
        ...own,
        isAudioAllowed: () => true,
        // the mock's clock stands still: this one runs (the fades move)
        createAudioContext: () => {
            const context = own.createAudioContext()
            const start = performance.now()
            Object.defineProperty(context, 'currentTime', { get: () => (performance.now() - start) / 1000 })
            return context
        },
        createAudioElement: () => {
            const element = own.createAudioElement()
            let paused = true
            // the time moves while the element plays, like in a browser (whenAudible() waits for it)
            let position = 0
            let playingSince = 0
            const currentTime = () => paused ? position : position + (performance.now() - playingSince) / 1000
            Object.defineProperty(element, 'paused', { get: () => paused })
            const srcProperty = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Object.getPrototypeOf(element)), 'src') ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'src')
            Object.defineProperty(element, 'src', {
                get: () => srcProperty?.get?.call(element) as string,
                set: (value: string) => {
                    sources.push(value)
                    srcProperty?.set?.call(element, value)
                },
            })
            Object.defineProperty(element, 'duration', { get: () => 10 })
            Object.defineProperty(element, 'currentTime', {
                get: currentTime,
                set: (value: number) => {
                    position = value
                    playingSince = performance.now()
                },
            })
            element.play = () => {
                if (paused) {
                    paused = false
                    playingSince = performance.now()
                }
                return Promise.resolve()
            }
            element.pause = () => {
                position = currentTime()
                paused = true
            }
            element.load = () => {
                const src = element.src
                // (the silent WAV of the warm-up loads nothing the tests wait for)
                if (!src.startsWith('data:')) {
                    setTimeout(() => {
                        if (element.src === src) {
                            element.dispatchEvent(new browser.window.Event('canplaythrough') as unknown as Event)
                        }
                    }, 1)
                }
            }
            elements.push(element)
            return element
        },
    }
    // (without the declick unless a test asks for it)
    const player = createPlayerWithEnvironment({ persistVolume: false, declickTime: 0, ...options }, environment)
    const add = (id: string): SoundView => player.addSoundToQueue({ soundAttributes: { id, source: { url: `${id}.mp3`, codec: 'mp3' } } })
    const testPlayer = {
        player,
        add,
        elements,
        sources,
        restore: async () => {
            if (!open.delete(testPlayer)) {
                return
            }
            await player.disconnect()
            await browser.restore()
        },
    }
    open.add(testPlayer)
    return testPlayer
}
