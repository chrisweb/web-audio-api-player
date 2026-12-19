import { PlayerError } from './errors.ts'

const UNLOCK_EVENTS = ['keydown', 'mousedown', 'pointerdown', 'pointerup', 'touchend'] as const

// mobile browsers only play audio after a user interaction: unlock it on the first one,
// returns a function that removes the listeners (they also go after a successful unlock)
export function attachUnlockListeners(document: Document, unlock: () => Promise<void>, onError: (error: PlayerError) => void): () => void {

    let unlocking = false
    let attached = true

    const detach = (): void => {
        if (!attached) {
            return
        }
        attached = false
        for (const type of UNLOCK_EVENTS) {
            document.removeEventListener(type, listener)
        }
    }

    function listener(): void {
        if (unlocking) {
            return
        }
        unlocking = true
        unlock().then(detach, (error: unknown) => {
            onError(error instanceof PlayerError ? error : new PlayerError('play_not_allowed', 'unlocking audio failed', { cause: error }))
        }).finally(() => {
            unlocking = false
        })
    }

    for (const type of UNLOCK_EVENTS) {
        document.addEventListener(type, listener)
    }

    return detach
}
