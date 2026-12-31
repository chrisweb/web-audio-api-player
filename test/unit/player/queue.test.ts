import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createTestPlayer, cleanupPlayers, settle } from '../helpers/player.ts'
import { PlayerError } from '../../../src/errors.ts'
import { SOUND_STATE_STOPPED as STOPPED, SOUND_STATE_PLAYING as PLAYING, WHERE_IN_QUEUE_AT_START } from '../../../src/constants.ts'
import type { SoundView } from '../../../src/types.ts'


afterEach(cleanupPlayers)

test('the end of a sound plays the next one', async () => {
    const t = createTestPlayer()
    const ended: boolean[] = []
    const a = t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' }, onEnded: (willPlayNext) => ended.push(willPlayNext) } })
    const b = t.add('b')
    await t.player.play()
    t.control.end('a')
    await settle()
    assert.deepEqual(ended, [true])
    assert.equal(a.state, STOPPED)
    assert.equal(b.state, PLAYING)
    assert.equal(t.player.getCurrentSound(), b)
    await t.restore()
})

test('the end of the last sound: stopped, onEnded(false), play works again', async () => {
    const t = createTestPlayer()
    const ended: boolean[] = []
    const a = t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' }, onEnded: (willPlayNext) => ended.push(willPlayNext) } })
    await t.player.play()
    t.control.end('a')
    await settle()
    assert.deepEqual(ended, [false])
    assert.equal(a.state, STOPPED)
    t.control.end('a')
    await t.player.play()
    assert.equal(a.state, PLAYING)
    await t.restore()
})

test('playNextOnEnded false: onEnded(false) and nothing else plays', async () => {
    const t = createTestPlayer({ playNextOnEnded: false })
    const ended: boolean[] = []
    t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' }, onEnded: (willPlayNext) => ended.push(willPlayNext) } })
    const b = t.add('b')
    await t.player.play()
    t.control.end('a')
    await settle()
    assert.deepEqual(ended, [false])
    assert.equal(b.state, STOPPED)
    await t.restore()
})

test('loopQueue: a single sound starts again, the last sound continues with the first', async () => {
    const t = createTestPlayer({ loopQueue: true })
    let started = 0
    const a = t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' }, onStarted: () => { started += 1 } } })
    await t.player.play()
    t.control.end('a')
    await settle()
    assert.equal(a.state, PLAYING)
    assert.equal(started, 2)
    assert.equal(t.player.getLoopQueue(), true)
    t.player.setLoopQueue(false)
    assert.equal(t.player.getLoopQueue(), false)
    await t.restore()
})

test('an error of the automatic next play reaches onError', async () => {
    const errors: PlayerError[] = []
    const t = createTestPlayer({ onError: (error) => errors.push(error) })
    t.add('a')
    t.add('b')
    await t.player.play()
    t.control.nextLoadError = new PlayerError('load_failed', 'HTTP 500', { soundId: 'b' })
    t.control.end('a')
    await settle()
    assert.equal(errors[0]?.code, 'load_failed')
    await t.restore()
})

test('without onError, errors nobody awaits get reported to the browser', async () => {
    const reported: unknown[] = []
    const t = createTestPlayer({}, {}, (environment) => ({ ...environment, reportError: (error) => reported.push(error) }))
    t.add('a')
    t.add('b')
    await t.player.play()
    t.control.nextLoadError = new Error('not a PlayerError')
    t.control.end('a')
    await settle()
    assert.ok(reported[0] instanceof PlayerError)
    assert.equal((reported[0] as PlayerError).code, 'load_failed')
    await t.restore()
})

test('addSoundsToQueue, insert after a sound, prepend, queue and current sound callbacks', async () => {
    const queues: string[][] = []
    const changes: string[] = []
    const name = (sound: SoundView | null) => sound === null ? 'null' : String(sound.id)
    const t = createTestPlayer({
        onQueueChange: (queue) => queues.push(queue.map((sound) => String(sound.id))),
        onCurrentSoundChange: (sound, previous) => changes.push(`${name(previous)} → ${name(sound)}`),
    })
    const added = t.player.addSoundsToQueue([
        { soundAttributes: { id: 'a', source: { url: 'a.mp3' } } },
        { soundAttributes: { id: 'c', source: { url: 'c.mp3' } } },
    ])
    assert.deepEqual(added.map((sound) => sound.id), ['a', 'c'])
    t.player.addSoundToQueue({ soundAttributes: { id: 'b', source: { url: 'b.mp3' } }, whereInQueue: { afterSoundId: 'a' } })
    t.player.addSoundToQueue({ soundAttributes: { id: 'z', source: { url: 'z.mp3' } }, whereInQueue: WHERE_IN_QUEUE_AT_START })
    assert.deepEqual(t.player.getQueue().map((sound) => sound.id), ['z', 'a', 'b', 'c'])
    await t.player.next()
    await t.player.first()
    await t.player.last()
    await t.player.previous()
    assert.deepEqual(queues, [['a', 'c'], ['a', 'b', 'c'], ['z', 'a', 'b', 'c']])
    assert.deepEqual(changes, ['null → a', 'a → b', 'b → z', 'z → c', 'c → b'])
    assert.throws(() => t.player.addSoundToQueue({ soundAttributes: { id: 'a' } }), { name: 'PlayerError', code: 'invalid_argument' })
    await t.restore()
})

test('resetQueue with stopOnReset stops and empties the queue', async () => {
    const changes: string[] = []
    const t = createTestPlayer({ onCurrentSoundChange: (sound) => changes.push(sound === null ? 'null' : String(sound.id)) })
    const stopped: number[] = []
    const a = t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' }, onStopped: (time) => stopped.push(time) } })
    t.add('b')
    await t.player.play()
    await t.player.resetQueue()
    assert.equal(a.state, STOPPED)
    assert.deepEqual(stopped, [0])
    assert.deepEqual(t.player.getQueue(), [])
    assert.equal(t.player.getCurrentSound(), null)
    assert.deepEqual(changes, ['a', 'null'])
    await t.player.resetQueue()
    await t.restore()
})

test('resetQueue without stopOnReset keeps only the playing sound', async () => {
    const t = createTestPlayer({ stopOnReset: false })
    t.add('a')
    const b = t.add('b')
    await t.player.next()
    await t.player.resetQueue()
    assert.equal(b.state, PLAYING)
    assert.deepEqual(t.player.getQueue(), [b])
    assert.equal(t.player.getCurrentSound(), b)
    await t.player.stop()
    await t.player.resetQueue()
    assert.deepEqual(t.player.getQueue(), [])
    await t.restore()
})

test('loadSound loads, plays or seeks', async () => {
    const t = createTestPlayer()
    const a = t.add('a', { seekPercentage: 40 })
    const b = t.add('b')
    assert.equal(await t.player.loadSound('b'), b)
    assert.equal(b.state, STOPPED)
    assert.equal(await t.player.loadSound(a, 'after_loading_seek'), a)
    assert.equal(a.getCurrentTime(), 4)
    assert.equal(await t.player.loadSound(b, 'after_loading_seek'), b)
    assert.equal(b.getCurrentTime(), 0)
    assert.equal(await t.player.loadSound('b', 'after_loading_play'), b)
    assert.equal(b.state, PLAYING)
    await assert.rejects(t.player.loadSound('missing'), { name: 'PlayerError', code: 'invalid_argument' })
    await t.restore()
})

test('a sound view of another player is not in this queue', async () => {
    const t = createTestPlayer()
    const other = createTestPlayer()
    const foreign = other.add('a')
    t.add('a')
    await assert.rejects(t.player.loadSound(foreign), { code: 'invalid_argument' })
    await other.restore()
    await t.restore()
})

test('setLoop and setGain reach the mode, an invalid gain is refused', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    a.setLoop(true)
    a.setGain(0.5)
    assert.equal(a.loop, true)
    assert.equal(a.gain, 0.5)
    assert.throws(() => a.setGain(-1), { name: 'PlayerError', code: 'invalid_argument' })
    assert.deepEqual(t.control.calls, ['settings a', 'settings a'])
    await t.restore()
})

test('sounds added right after resetQueue() belong to the new queue', async () => {
    for (const stopOnReset of [true, false]) {
        const t = createTestPlayer({ stopOnReset })
        const stopped: number[] = []
        t.add('a', { onStopped: (position: number) => stopped.push(position) })
        await t.player.play()
        void t.player.resetQueue()
        const b = t.add('b')
        await t.player.play({ whichSound: 'b' })
        await settle()
        assert.deepEqual(t.player.getQueue().map((sound) => sound.id), stopOnReset ? ['b'] : ['a', 'b'], `stopOnReset ${String(stopOnReset)}`)
        assert.equal(b.state, 'sound_state_playing')
        assert.deepEqual(stopped, stopOnReset ? [0] : [])
        await t.restore()
    }
})

test('resetQueue() lets the mode release the sounds it removes', async () => {
    const keeping = createTestPlayer({ stopOnReset: false })
    keeping.add('a')
    keeping.add('b')
    await keeping.player.play()
    await keeping.player.resetQueue()
    assert.deepEqual(keeping.control.calls.filter((call) => call.startsWith('release')), ['release b'])
    await keeping.restore()
    const stopping = createTestPlayer({ stopOnReset: true })
    stopping.add('a')
    stopping.add('b')
    await stopping.player.play()
    await stopping.player.resetQueue()
    assert.deepEqual(stopping.control.calls.filter((call) => call.startsWith('release')), ['release a', 'release b'])
    await stopping.restore()
})

test('a batch added at the start keeps its order', async () => {
    const t = createTestPlayer()
    t.add('x')
    t.player.addSoundsToQueue([
        { soundAttributes: { id: 'a', source: { url: 'a.mp3' } }, whereInQueue: WHERE_IN_QUEUE_AT_START },
        { soundAttributes: { id: 'b', source: { url: 'b.mp3' } }, whereInQueue: WHERE_IN_QUEUE_AT_START },
    ])
    assert.deepEqual(t.player.getQueue().map((sound) => sound.id), ['a', 'b', 'x'])
    // mixed positions keep their meaning
    t.player.addSoundsToQueue([
        { soundAttributes: { id: 'c', source: { url: 'c.mp3' } }, whereInQueue: WHERE_IN_QUEUE_AT_START },
        { soundAttributes: { id: 'd', source: { url: 'd.mp3' } } },
    ])
    assert.deepEqual(t.player.getQueue().map((sound) => sound.id), ['c', 'a', 'b', 'x', 'd'])
    // a single prepend still goes first
    t.player.addSoundToQueue({ soundAttributes: { id: 'e', source: { url: 'e.mp3' } }, whereInQueue: WHERE_IN_QUEUE_AT_START })
    assert.equal(t.player.getQueue()[0]?.id, 'e')
    await t.restore()
})
