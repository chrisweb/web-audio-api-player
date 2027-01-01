import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as constants from '../../src/constants.ts'

test('constants keep the 5.x values', () => {
    assert.deepEqual({ ...constants }, {
        PLAYER_MODE_AUDIO: 'player_mode_audio',
        PLAYER_MODE_AJAX: 'player_mode_ajax',
        PLAYER_MODE_FETCH: 'player_mode_fetch',
        WHERE_IN_QUEUE_AT_START: 'prepend',
        WHERE_IN_QUEUE_AT_END: 'append',
        PLAY_SOUND_NEXT: 'next',
        PLAY_SOUND_PREVIOUS: 'previous',
        PLAY_SOUND_FIRST: 'first',
        PLAY_SOUND_LAST: 'last',
        AFTER_LOADING_SEEK: 'after_loading_seek',
        AFTER_LOADING_PLAY: 'after_loading_play',
        VISIBILITY_HIDDEN_ACTION_MUTE: 'visibility_hidden_action_mute',
        VISIBILITY_HIDDEN_ACTION_PAUSE: 'visibility_hidden_action_pause',
        SOUND_STATE_STOPPED: 'sound_state_stopped',
        SOUND_STATE_LOADING: 'sound_state_loading',
        SOUND_STATE_PLAYING: 'sound_state_playing',
        SOUND_STATE_PAUSED: 'sound_state_paused',
        SOUND_STATE_SEEKING: 'sound_state_seeking',
        // new in 6.0
        DEFAULT_CHANNEL: 'default',
        CHANNEL_KIND_QUEUE: 'channel_kind_queue',
        CHANNEL_KIND_SOUNDS: 'channel_kind_sounds',
    })
})
