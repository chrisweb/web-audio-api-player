# migrating from version 5 to version 6

version 6 is a rewrite: the player is made of small functions instead of classes, sounds can't be changed from the outside anymore, and every action tells you when it worked or why it didn't. Most apps need a handful of changes, this guide lists all of them, with the code before and after. The full API is in the [README](README.md#documentation), and the [demo page](https://chrisweb.github.io/web-audio-api-player/) shows it at work.

## install

```shell
npm i web-audio-api-player@beta
```

## the changes you have to make

### `createPlayer()` instead of `new PlayerCore()`

```ts
// 5
import { PlayerCore } from 'web-audio-api-player'
const player = new PlayerCore(options)

// 6
import { createPlayer } from 'web-audio-api-player'
const player = createPlayer(options)
```

### the constants are named exports

they have the same values as before, so code that uses the strings keeps working:

```ts
// 5
player.play({ whichSound: PlayerCore.PLAY_SOUND_NEXT })
if (sound.state === PlayerSound.SOUND_STATE_PLAYING) { /* ... */ }

// 6
import { PLAY_SOUND_NEXT, SOUND_STATE_PLAYING } from 'web-audio-api-player'
player.play({ whichSound: PLAY_SOUND_NEXT })
if (sound.state === SOUND_STATE_PLAYING) { /* ... */ }
```

search and replace `PlayerCore.` and `PlayerSound.`, and import the constants you use

### the types lost their `I`

| 5 | 6 |
|---|---|
| `ICoreOptions` | `PlayerOptions` |
| `ISoundAttributes` | `SoundAttributes` |
| `ISound` | `SoundView` |
| `IPlayOptions` | `PlayOptions` |
| `ISoundsQueueOptions` | `SoundsQueueOptions` |
| `ISoundSource` | `SoundSource` |

and the player itself is a `Player`

### sounds are read-only views

the sounds you get from the player always show their current state, but you can't change them by assigning values anymore (in strict mode code, which ES modules always are, an assignment throws a TypeError), use their functions:

```ts
// 5
sound.loop = true

// 6
sound.setLoop(true)
```

sounds also don't take callbacks or other attributes after they got added: give them in the sound attributes of `addSoundToQueue()`. Their `source` is always an array, `playTime` is `getCurrentTime()`, and `arrayBuffer` and `seekPercentage` are attributes you give, not fields of the sound. `getQueue()` returns a frozen array.

the internal fields are gone: `sourceNode`, `gainNode`, `isReadyToPLay`, `isBuffered`, `isBuffering`, `audioBufferDate`, `firstTimePlayed`, `isConnectToPlayerGain`, `elapsedPlayTime`, `startTime`, `playTimeOffset` and `durationSetManually`. Use `state` instead of the booleans (`SOUND_STATE_LOADING` is new), and `getCurrentTime()` for the position. `id`, `state`, `source`, `url`, `codec`, `duration`, `loadingProgress`, `playedTimePercentage`, `loop`, `gain`, `audioBuffer`, `audioElement` and the functions `getCurrentTime()`, `getDuration()`, `setDuration()`, `setLoop()`, `getLoop()` stay, `setGain()` is new.

### `play()` resolves once audio plays, and rejects with a `PlayerError`

in version 5 `play()` resolved before playback started (in audio mode), a missing file did nothing and a locked phone gave an unhandled rejection. In version 6 every action resolves when it has happened and rejects with a `PlayerError` that has a `code`:

```ts
// 6
import { PlayerError } from 'web-audio-api-player'

try {
    await player.play()
} catch (error) {
    if (error instanceof PlayerError) {
        console.log(error.code) // 'load_failed', 'play_not_allowed', 'decode_failed', ...
    }
}
```

`play_not_allowed` means the browser waits for a user interaction: call `play()` from a click. The list of codes is in the [README](README.md#errors).

errors that happen outside of a call you await (playing the next song after one ended, playing again when the page becomes visible) go to the new `onError` option:

```ts
const player = createPlayer({
    onError: (error) => { console.log(error.code, error.message) },
})
```

### `CURRENT_SOUND` and the second argument of `setPositionInSeconds()` are gone

```ts
// 5
player.play({ whichSound: PlayerCore.CURRENT_SOUND })
player.setPositionInSeconds(30, sound)

// 6: no whichSound plays the current sound; setPositionInSeconds() moves the current sound
player.play()
await player.play({ whichSound: sound.id, playTimeOffset: 30 })
```

in javascript a second argument to `setPositionInSeconds()` gets ignored, it moves the current sound, not the one you give

### the classes are gone

`PlayerCore`, `PlayerSound` and their protected members don't exist anymore, a player can't be subclassed, wrap it in your own functions instead

### `reset()` is gone

```ts
// 5
player.reset()

// 6
await player.resetQueue()
```

### the `loopSong` option is gone

it never did anything, each sound has `loop` (and `setLoop()`)

### `getVolume()` keeps the volume while muted

in version 5 muting set the volume to 0, so `getVolume()` returned 0 while muted, and changing the volume while muted brought the sound back. In version 6 the volume and the mute are separate, like the `volume` and `muted` of an audio element: `getVolume()` returns the volume you chose, `isMuted()` tells whether the player is muted, and `setVolume()` while muted saves the volume for when you unmute:

```ts
// 5
const muted = player.getVolume() === 0

// 6
const muted = player.isMuted()
```

### `visibilityWatch: true` works now

in version 5 the `visibilityWatch` option had no effect unless you also called `setVisibilityWatch(true)`. In version 6 the option works: if your options already have `visibilityWatch: true`, the sound now pauses (or gets muted, `visibilityHiddenAction`) when the visitor switches to another tab or locks the phone, and plays again when the page shows again. Remove the option if you don't want that.

### other changes in behaviour

- `onResumed` only fires after a pause, not after a seek anymore
- a sound that reaches its end is `stopped` (version 5 left it `playing`, a later `play()` did nothing), and `onEnded` also fires with `playNextOnEnded: false`
- `getCurrentTime()` is always a number (version 5 returned `undefined` while paused in ajax mode)
- the default volume (80) is applied when no volume is saved (version 5 played at 100% while reporting 80)
- of several playable sources the first one wins, unless another is `isPreferred` (version 5 took the last one)
- `resetQueue()` with `stopOnReset: false` keeps the playing sound, as the only sound of the new queue
- in audio mode a channel has up to two audio elements: `loadSound()` of another sound while one plays lets it play on, a third sound takes the element of a sound that doesn't play (with `onStopped` if it was playing); a playlist without crossfades and preloads plays in one element as before. A crossfade or a preload in audio mode needs `media-src data:` in a Content-Security-Policy (the second element gets unlocked with a moment of silence on iOS)
- a load that is still running gets cancelled when the sound gets stopped or another one plays (ajax and fetch mode)
- `getAudioContext()` can return a suspended context before the first user interaction
- `disconnect()` also removes the listeners on the page, calling it twice is fine, afterwards the functions that act reject or throw a `disconnected` error (the getters keep answering)
- `createPlayer()` throws a `PlayerError` with the code `not_supported` in a browser without the Web Audio API (version 5 threw an Error with the message "audio context is not supported by this device"), the new `isSupported()` tells before
- `setVolume()`, `mute()`, `unMute()` and `resetQueue()` return promises
- the prefixed Page Visibility API (`msHidden`, `webkitHidden`) is gone, the browsers that needed it are below 0.05% of the usage
- with your own `audioContext` the player never suspends it (version 5 suspended it when a sound got stopped or the queue ended, which also stopped the other sounds of your app on it)
- on iPhones and iPads with the switch on silent, ajax mode plays with sound (version 5 played without sound), set the new `playInSilentMode` option to false for the version 5 behaviour
- `pause()`, `stop()`, a seek while a sound plays and a switch to another sound without a crossfade take a short fade against the click of a cut in the wave (the new `declickTime` option, experimental): the state changes, the callbacks fire and the promise resolves about 85 ms after the call (version 5 cut at once, and clicked); `declickTime: 0` for the version 5 behaviour

## browsers

version 6 runs in Chrome 71, Edge 79, Firefox 65, Safari 12.1 (iOS 12.2), Samsung Internet 10, Opera 58 and newer ([.browserslistrc](.browserslistrc)). Version 5 was built for ES2020 and needed Chrome 80 or Safari 13.1, so version 6 also runs in some older browsers.

## new in version 6

- `PLAYER_MODE_FETCH`: like ajax mode, but with fetch, with the loading progress of the response as it arrives
- `crossOrigin` option: `'use-credentials'` for sounds that need cookies
- per sound `gain` and `setGain()`, to make songs of a different loudness sound alike
- player-level callbacks `onError`, `onVolumeChange`, `onCurrentSoundChange`, `onQueueChange`
- `addSoundsToQueue()`, and `whereInQueue: { afterSoundId }` to put a sound after another one
- loads get cancelled when they aren't needed anymore
- `isSupported(loadPlayerMode?)`: whether the browser can run the player, before creating it (false during server side rendering too)
- `playInSilentMode` option: whether the player plays while the switch of an iPhone or iPad is on silent (default: true, like a music app)
- channels: `addQueueChannel()` adds another queue that plays at the same time as the player's own (ambient loops, voices), `addSoundsChannel()` a channel of sounds that overlap (effects), each channel with its own volume under the master volume, `getChannel()`, `getChannels()`, `removeChannel()`, `stopAll()`
- crossfade: the `fade` option, `play({ fade })`, `pause({ fade })`, `stop({ fade })`, with equal power curves that turn around from where they are
- `declickTime` option (experimental, default 25 ms): no click on pause, resume, seek and a switch to the next song
