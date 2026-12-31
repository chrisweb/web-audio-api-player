// compiled (not run) by npm run typecheck against the bundled dist/index.d.ts:
// the "after" code of MIGRATION.md, so the guide can't drift from the API
import {
    createPlayer,
    isSupported,
    PlayerError,
    PLAY_SOUND_NEXT,
    SOUND_STATE_PLAYING,
} from '../../dist/index.js'
import type {
    Player,
    PlayerOptions,
    SoundAttributes,
    SoundView,
    PlayOptions,
    SoundsQueueOptions,
    SoundSource,
} from '../../dist/index.js'

const options: PlayerOptions = {
    onError: (error) => { console.log(error.code, error.message) },
}
const player: Player = createPlayer(options)

const source: SoundSource = { url: 'a.mp3', codec: 'mp3' }
const attributes: SoundAttributes = { source }
const queueOptions: SoundsQueueOptions = { soundAttributes: attributes }
const sound: SoundView = player.addSoundToQueue(queueOptions)
const playOptions: PlayOptions = { whichSound: PLAY_SOUND_NEXT }

export async function migrated(): Promise<boolean> {
    await player.play(playOptions)
    if (sound.state === SOUND_STATE_PLAYING) {
        sound.setLoop(true)
    }
    try {
        await player.play()
    } catch (error) {
        if (error instanceof PlayerError) {
            console.log(error.code)
        }
    }
    await player.resetQueue()
    // CURRENT_SOUND and setPositionInSeconds(seconds, sound) are gone
    await player.play()
    await player.play({ whichSound: sound.id, playTimeOffset: 30 })
    const muted: boolean = player.isMuted()
    return muted && isSupported()
}
