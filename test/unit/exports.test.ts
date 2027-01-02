import { test } from 'node:test'
import assert from 'node:assert/strict'

test('should expose the public api', async () => {
    assert.deepEqual(Object.keys(await import('../../src/index.ts')).sort(), [
        'AFTER_LOADING_PLAY',
        'AFTER_LOADING_SEEK',
        'CHANNEL_KIND_QUEUE',
        'CHANNEL_KIND_SOUNDS',
        'DEFAULT_CHANNEL',
        'PLAYER_MODE_AJAX',
        'PLAYER_MODE_AUDIO',
        'PLAYER_MODE_FETCH',
        'PLAY_SOUND_FIRST',
        'PLAY_SOUND_LAST',
        'PLAY_SOUND_NEXT',
        'PLAY_SOUND_PREVIOUS',
        'PlayerError',
        'SOUND_STATE_LOADING',
        'SOUND_STATE_PAUSED',
        'SOUND_STATE_PLAYING',
        'SOUND_STATE_SEEKING',
        'SOUND_STATE_STOPPED',
        'VISIBILITY_HIDDEN_ACTION_MUTE',
        'VISIBILITY_HIDDEN_ACTION_PAUSE',
        'WHERE_IN_QUEUE_AT_END',
        'WHERE_IN_QUEUE_AT_START',
        'createPlayer',
        'isSupported',
    ])
})
