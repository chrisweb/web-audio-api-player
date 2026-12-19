import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PlayerError } from '../../src/errors.ts'

test('PlayerError carries code, sound id and cause', () => {
    const cause = new Error('network down')
    const error = new PlayerError('load_failed', 'could not load', { soundId: 'song1', cause })
    assert.ok(error instanceof PlayerError)
    assert.ok(error instanceof Error)
    assert.equal(error.name, 'PlayerError')
    assert.equal(error.message, 'could not load')
    assert.equal(error.code, 'load_failed')
    assert.equal(error.soundId, 'song1')
    assert.equal(error.cause, cause)
})

test('PlayerError without options has no sound id and no cause', () => {
    const error = new PlayerError('disconnected', 'the player is disconnected')
    assert.equal(error.soundId, null)
    assert.equal(error.cause, undefined)
})

test('the cause is an own property set by PlayerError itself (Error has no cause option before Safari 15)', () => {
    const cause = new Error('network down')
    const error = new PlayerError('load_failed', 'could not load', { cause })
    assert.equal(Object.getOwnPropertyDescriptor(error, 'cause')?.value, cause)
    assert.equal(Object.prototype.hasOwnProperty.call(new PlayerError('load_failed', 'no cause'), 'cause'), false)
})
