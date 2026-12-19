import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextState } from '../../src/sound-state.ts'
import type { SoundEvent } from '../../src/sound-state.ts'
import {
    SOUND_STATE_STOPPED as STOPPED,
    SOUND_STATE_LOADING as LOADING,
    SOUND_STATE_PLAYING as PLAYING,
    SOUND_STATE_PAUSED as PAUSED,
    SOUND_STATE_SEEKING as SEEKING,
} from '../../src/constants.ts'
import type { SoundState } from '../../src/types.ts'

// the transition table of plan A, task 6
const TABLE: [SoundState, SoundEvent, SoundState][] = [
    [STOPPED, 'load', LOADING],
    [LOADING, 'loaded', STOPPED],
    [LOADING, 'loadFailed', STOPPED],
    [LOADING, 'stop', STOPPED],
    [STOPPED, 'start', PLAYING],
    [PAUSED, 'start', PLAYING],
    [PLAYING, 'pause', PAUSED],
    [SEEKING, 'pause', PAUSED],
    [PLAYING, 'seek', SEEKING],
    [SEEKING, 'seeked', PLAYING],
    [SEEKING, 'stop', STOPPED],
    [PLAYING, 'stop', STOPPED],
    [PAUSED, 'stop', STOPPED],
    [PLAYING, 'end', STOPPED],
    [STOPPED, 'stop', STOPPED],
]

for (const [from, event, to] of TABLE) {
    test(`${from} + ${event} → ${to}`, () => {
        assert.equal(nextState(from, event), to)
    })
}

test('events outside the table are bugs and throw', () => {
    for (const [from, event] of [[STOPPED, 'pause'], [LOADING, 'start'], [PAUSED, 'end']] as [SoundState, SoundEvent][]) {
        assert.throws(() => nextState(from, event), /invalid sound state transition/, `${from} + ${event}`)
    }
})
