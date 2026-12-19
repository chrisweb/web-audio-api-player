import type { SoundId } from './types.ts'

export type PlayerErrorCode =
    // no Web Audio API or no audio element in this browser (createPlayer throws it)
    | 'not_supported'
    // none of the sound's sources has a codec the browser plays
    | 'no_supported_source'
    | 'unknown_codec'
    // network or HTTP error
    | 'load_failed'
    // buffer modes
    | 'decode_failed'
    // NotAllowedError: audio is locked until a user interaction (mobile)
    | 'play_not_allowed'
    // for example setPosition(150)
    | 'invalid_argument'
    // any call on a player after disconnect()
    | 'disconnected'

export interface PlayerErrorOptions {
    soundId?: SoundId
    cause?: unknown
}

// the one class of the API, so that users can check errors with instanceof
export class PlayerError extends Error {

    readonly code: PlayerErrorCode
    readonly soundId: SoundId | null

    constructor(code: PlayerErrorCode, message: string, options: PlayerErrorOptions = {}) {
        super(message, options.cause === undefined ? undefined : { cause: options.cause })
        this.name = 'PlayerError'
        this.code = code
        this.soundId = options.soundId ?? null
    }

}
