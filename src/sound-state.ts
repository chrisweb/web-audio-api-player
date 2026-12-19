import {
    SOUND_STATE_STOPPED,
    SOUND_STATE_LOADING,
    SOUND_STATE_PLAYING,
    SOUND_STATE_PAUSED,
    SOUND_STATE_SEEKING,
} from './constants.ts'
import type { SoundState } from './types.ts'

export type SoundEvent = 'load' | 'loaded' | 'loadFailed' | 'start' | 'pause' | 'seek' | 'seeked' | 'stop' | 'end'

// the only allowed state changes of a sound; a seek while paused or stopped
// doesn't change the state, the player only stores the new position
const TRANSITIONS: Readonly<Record<SoundState, Partial<Record<SoundEvent, SoundState>>>> = {
    [SOUND_STATE_STOPPED]: { load: SOUND_STATE_LOADING, start: SOUND_STATE_PLAYING, stop: SOUND_STATE_STOPPED },
    [SOUND_STATE_LOADING]: { loaded: SOUND_STATE_STOPPED, loadFailed: SOUND_STATE_STOPPED, stop: SOUND_STATE_STOPPED },
    [SOUND_STATE_PLAYING]: { pause: SOUND_STATE_PAUSED, seek: SOUND_STATE_SEEKING, stop: SOUND_STATE_STOPPED, end: SOUND_STATE_STOPPED },
    [SOUND_STATE_PAUSED]: { start: SOUND_STATE_PLAYING, stop: SOUND_STATE_STOPPED },
    [SOUND_STATE_SEEKING]: { pause: SOUND_STATE_PAUSED, seeked: SOUND_STATE_PLAYING, stop: SOUND_STATE_STOPPED },
}

// an event outside the table is a bug in the player, never a user error
export function nextState(state: SoundState, event: SoundEvent): SoundState {
    const next = TRANSITIONS[state][event]
    if (next === undefined) {
        throw new Error(`invalid sound state transition: ${state} + ${event}`)
    }
    return next
}
