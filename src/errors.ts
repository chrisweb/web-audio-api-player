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
    // set here, not by passing it to Error: browsers before Safari 15 and Chrome 93 drop that option
    declare readonly cause?: unknown

    constructor(code: PlayerErrorCode, message: string, options: PlayerErrorOptions = {}) {
        super(message)
        this.name = 'PlayerError'
        this.code = code
        this.soundId = options.soundId ?? null
        if (options.cause !== undefined) {
            this.cause = options.cause
        }
    }

}

export function isAbortError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
}

// errors the modes didn't map to a PlayerError (they should not happen)
export function toPlayerError(error: unknown, soundId?: SoundId): PlayerError {
    if (error instanceof PlayerError) {
        return error
    }
    const message = error instanceof Error ? error.message : String(error)
    return new PlayerError('load_failed', message, { soundId, cause: error })
}
