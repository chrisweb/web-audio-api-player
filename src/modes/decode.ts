import { PlayerError } from '../errors.ts'
import type { SoundId } from '../types.ts'

// a PlayerError of a loader gets the id of the sound it loaded
export function withSoundId(error: unknown, soundId: SoundId): unknown {
    if (error instanceof PlayerError && error.soundId === null) {
        return new PlayerError(error.code, error.message, { soundId, cause: error.cause })
    }
    return error
}

// decodeAudioData returns a promise only since Safari 14.1 (iOS 14.5), the browsers with only
// webkitAudioContext (environment.ts) need its callbacks; newer ones may also settle the promise
export function decode(context: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
    return new Promise<AudioBuffer>((resolve, reject) => {
        const returned: Promise<AudioBuffer> | undefined = context.decodeAudioData(data, resolve, reject)
        returned?.then(resolve, reject)
    })
}
