import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createTestPlayer, cleanupPlayers } from '../helpers/player.ts'
import { VOLUME_STORAGE_KEY } from '../../../src/volume.ts'
import type { Environment } from '../../../src/environment.ts'

// records the gain nodes the audio graph creates: the first one is the master gain
function recordGains(gains: GainNode[]) {
    return (environment: Environment): Environment => ({
        ...environment,
        createAudioContext: () => {
            const context = environment.createAudioContext()
            const createGain = context.createGain.bind(context)
            context.createGain = () => { const gain = createGain(); gains.push(gain); return gain }
            return context
        },
    })
}


afterEach(cleanupPlayers)

test('the default volume 80 gets applied when nothing is stored', async () => {
    const gains: GainNode[] = []
    const t = createTestPlayer({ persistVolume: true }, {}, recordGains(gains))
    t.add('a')
    await t.player.play()
    assert.equal(t.player.getVolume(), 80)
    assert.equal(gains[0]?.gain.value, 0.8)
    await t.restore()
})

test('a stored volume wins, setVolume stores it', async () => {
    const t = createTestPlayer({ persistVolume: true })
    await t.restore()
    const gains: GainNode[] = []
    const stored = createTestPlayer({ persistVolume: true }, {}, (environment) => {
        environment.storage?.setItem(VOLUME_STORAGE_KEY, '30')
        return recordGains(gains)(environment)
    })
    assert.equal(stored.player.getVolume(), 30)
    assert.equal(await stored.player.setVolume(60), 60)
    assert.equal(stored.environment.storage?.getItem(VOLUME_STORAGE_KEY), '60')
    await stored.restore()
})

test('setVolume refuses invalid volumes, an invalid default throws', async () => {
    const t = createTestPlayer()
    await assert.rejects(t.player.setVolume(150), { name: 'PlayerError', code: 'invalid_argument' })
    assert.throws(() => createTestPlayer({ volume: -5 }), { name: 'PlayerError', code: 'invalid_argument' })
    await t.restore()
})

test('mute and unmute: the volume stays, nothing gets stored, onVolumeChange', async () => {
    const changes: string[] = []
    const gains: GainNode[] = []
    const t = createTestPlayer({ onVolumeChange: (volume, isMuted) => changes.push(`${volume} ${isMuted}`) }, {}, recordGains(gains))
    t.add('a')
    await t.player.play()
    const master = gains[0] as GainNode
    const targets: number[] = []
    master.gain.setTargetAtTime = (value: number) => { targets.push(value); return master.gain }
    await t.player.mute()
    await t.player.mute()
    assert.equal(t.player.isMuted(), true)
    assert.equal(t.player.getVolume(), 80)
    await t.player.setVolume(50)
    await t.player.unMute()
    await t.player.unMute()
    assert.equal(t.player.isMuted(), false)
    assert.deepEqual(targets, [0, 0.5])
    assert.deepEqual(changes, ['80 true', '50 true', '50 false'])
    assert.equal(t.environment.storage?.getItem(VOLUME_STORAGE_KEY), null)
    await t.restore()
})
