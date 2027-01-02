[![npm version](https://img.shields.io/npm/v/web-audio-api-player.svg?style=flat)](https://www.npmjs.com/package/web-audio-api-player)
[![GitHub license](https://img.shields.io/github/license/chrisweb/web-audio-api-player?style=flat)](https://github.com/chrisweb/web-audio-api-player/blob/main/LICENSE)

# web audio API player

<p align="center"><img width="202" height="225" src="./assets/web_audio_api_player_logo_small.png" alt="web audio API player logo"></p>

## About this project

🎶 An open source audio player for the browser, written in TypeScript, built on the Web Audio API and HTML5 audio elements. It has no UI of its own: it is the core you build your player on, a music player, a podcast app, or the music and sound effects of a game.

What it does:

* a **queue** of songs: play, pause, stop, next, previous, seek, loop, with callbacks for the loading and playing progress
* three **player modes**: it streams through an audio element, or loads and decodes the whole file with XMLHttpRequest or fetch
* **channels**: music, ambient loops and voices play at the same time, each with its own queue and volume under the master volume
* **sounds channels** for effects: sounds that overlap, fire and forget, with a limit per sound
* **crossfade** between songs with equal power curves, that turn around when the listener goes back
* **no click** on pause, resume, seek and a switch to the next song: a short fade you can turn on (experimental)
* the things browsers make hard: audio that stays locked until the first click, the silent switch of iPhones, pages that get hidden, unlocking on mobile
* its types included, no dependencies, it runs in browsers back to Chrome 71 and Safari 12.1 (iOS 12.2)

> [!IMPORTANT]  
> version 6 is a rewrite with a new API, if you come from version 5 read the [migration guide](MIGRATION.md)

To get started, try the [demo page](https://chrisweb.github.io/web-audio-api-player/), read the [quick start](#quick-start) and the [guide to building a simple audio player UI](#guide-to-building-a-simple-audio-player-ui), or go straight to the [player options](#player-options) and [functions](#player-functions). The [simple player example](examples/simple-player) in this repository is a complete player with a UI.

If you found a bug or want a new feature, please open an issue on the [issues page](https://github.com/chrisweb/web-audio-api-player/issues), for questions there is the [discussions page](https://github.com/chrisweb/web-audio-api-player/discussions). Contributions are welcome, also to the documentation: the [TODOs](#todos-ideas-for-future-improvements) list ideas, the [CONTRIBUTING.md](CONTRIBUTING.md) guide explains how to start.

### Contents

* [demo](#demo), [installation](#installation), [quick start](#quick-start), [examples](#examples)
* documentation: [guide to building a simple audio player UI](#guide-to-building-a-simple-audio-player-ui), [player options](#player-options), [player functions](#player-functions), [channels](#channels), [sounds channels](#sounds-channels), [crossfade](#crossfade), [no click on pause and resume](#no-click-on-pause-and-resume-experimental), [sound attributes](#sound-attributes), [sounds](#sounds), [errors](#errors)
* the browser: [locked audio (autoplay and mobile)](#locked-audio-autoplay-and-mobile), [the silent switch of iOS](#the-silent-switch-of-ios), [player modes explained](#player-modes-explained), [browser support](#browser-support), [advanced usage](#advanced-usage)
* the project: [development](#development), [changelog](#changelog), [bug reports, ideas and contributing](#bug-reports-ideas-and-contributing), [TODOs](#todos-ideas-for-future-improvements)

### Demo

Try the player on the **[demo page](https://chrisweb.github.io/web-audio-api-player/)**: a playlist in the three player modes, the loading and playing progress, a waveform you can click to seek, the volume, a crossfade between the songs, an effects pad that plays over the music in a sounds channel, and the code for the settings you pick

I also use the player on my personal blog [chris.lu](https://chris.lu), there is a **"jukebox"** in the header on the top right. The **source code** for my blog is on GitHub in the [chris.lu repository](https://github.com/chrisweb/chris.lu), the [player UI](https://github.com/chrisweb/chris.lu/blob/main/components/neonRoad/player/UI.tsx) is a React component in which I use the **web audio API player**

### related projects

* [waveform-visualizer](https://github.com/chrisweb/waveform-visualizer) draws the peaks of a song on a canvas and lets people seek in them, the demo page uses it ([its demo page](https://chrisweb.github.io/waveform-visualizer/))
* [waveform-data-generator](https://github.com/chrisweb/waveform-data-generator) computes those peaks from an audio file, on the server (Node.js) ([its demo page](https://chrisweb.github.io/waveform-data-generator/))

## installation

web audio API player is published to the [npm registry](https://npm.im/web-audio-api-player) so you can install it with either [npm](https://www.npmjs.com/get-npm) or [yarn](https://yarnpkg.com)  

version 6 is a beta for now:

`npm i web-audio-api-player@beta`  

or with yarn:

`yarn add web-audio-api-player@beta`  

it has no dependencies, it is an ES module (`import`), with its types included

## quick start

```ts
import { createPlayer } from 'web-audio-api-player'

const player = createPlayer()
player.addSoundToQueue({ soundAttributes: { source: { url: '/music/song.mp3', codec: 'mp3' } } })

// browsers only play audio after a user interaction: play from a click
document.querySelector('#play').addEventListener('click', () => {
    player.play().catch(console.error)
})
```

a sound effect on top of the music:

```ts
const effects = player.addSoundsChannel({ name: 'effects' })
effects.addSound({ id: 'click', source: { url: '/sounds/click.mp3', codec: 'mp3' } })

document.querySelector('#button').addEventListener('click', () => {
    effects.play('click')
})
```

## examples

the best way to get started is the [demo page](https://chrisweb.github.io/web-audio-api-player/) (its source is in [examples/demo](examples/demo)), and the source of the [simple player example](examples/simple-player) if you want to see how to build a fully working player with UI elements of a basic audio player

## documentation

### guide to building a simple audio player UI

in this chapter I will try to explain how to set up the most important parts of a player, but I also recommend you have a look at the [simple player example](examples/simple-player) which is an HTML / Javascript client and has an express.js server, to demonstrate how to build an UI, you can explore and run the example locally if you want to know more about how to use this package and see a working example

> [!NOTE]  
> I will use **Typescript** in this example (in the code examples below); if you prefer to write **Javascript**, then ignore the types I import and use, meaning the `import { createPlayer, type PlayerOptions, type SoundAttributes } from 'web-audio-api-player'` import below would become `import { createPlayer } from 'web-audio-api-player'` and later the `const options: PlayerOptions = {` options code would become `const options = {`

After having [installed](#installation) the package you need to import it, like so:

```ts
import { createPlayer, type PlayerOptions, type SoundAttributes } from 'web-audio-api-player'
```

what you must import is `createPlayer`, the two types `PlayerOptions` and `SoundAttributes` are optional, I import those two because I write my code using typescript and want the player and sound / song options types

first we define some options for our player:

```ts
const options: PlayerOptions = {
    soundsBaseUrl: '/assets/songs/',
    loopQueue: true,
}
```

> [!NOTE]  
> the `soundsBaseUrl` is the first option we set, it will tell the player what the full URL for the songs source is (for example <https://www.example.com/songs/>) or if the player and songs are hosted on the same domain the path is enough, `loopQueue` by default is set to false, I enable it here, this means that at the end of a queue (a playlist) the player won't stop but instead go back to the first song and play that song
>
> for a full list of all available player options check out the [player options chapter](#player-options)

next we create the player using our options object:

```ts
const player = createPlayer(options)
```

> [!TIP]  
> `createPlayer()` throws a `not_supported` [error](#errors) in a browser without the Web Audio API, to check before, for example to hide your player UI, use `isSupported()`:

```ts
import { isSupported } from 'web-audio-api-player'

if (isSupported()) {
    // create the player and show its UI
}
```

now we are going to create our first song:

```ts
const firstSongAttributes: SoundAttributes = {
    source: [
        {
            url: 'mp3/song1.mp3',
            codec: 'mp3',
        },
        {
            url: 'ogg/song1.ogg',
            codec: 'ogg',
            isPreferred: true,
        }
    ],
    id: 1,
}
```

the only attribute a sound needs is its source (or an `arrayBuffer` / `audioBuffer` in the buffer modes), the source only needs one entry but for demonstration purposes I added two here, the first one is the song encoded as an mp3 and the second source is the same song but this time it has is encoded using the ogg codec, the option `isPreferred` tells the player that if the browser has support for both codecs, it should preferably use ogg over mp3. The `id` is optional (the player creates one if you don't set it), it can be any number or string, it can be useful if you have additional song data stored somewhere, for example if you have the related band name info, the songs music genre and so on, for example stored in a database and want to display that data in the UI while the song is being played

> [!TIP]  
> for a full list of all available sound attributes check out the [sound attributes chapter](#sound-attributes)

after we have set the attributes for our first song we pass these attributes to the player queue, what you get back is a [sound](#sounds), a read-only view of the song that always shows its current state:

```ts
const firstSong = player.addSoundToQueue({ soundAttributes: firstSongAttributes })
```

if you want to you can add callbacks via the songs attributes, these callbacks will get triggered by the player when an internal event happens to let your code adapt the UI based on them, I'm going to use those callbacks with a console.log inside to demonstrate their use as I add a second song to queue:

```ts
const secondSongAttributes: SoundAttributes = {
    source: [
        {
            url: 'mp3/song2.mp3',
            codec: 'mp3',
        },
        {
            url: 'ogg/song2.ogg',
            codec: 'ogg',
            isPreferred: true,
        }
    ],
    id: 2,
    onLoading: (loadingPercentage, total, loaded) => {
        console.log('onLoading (loadingPercentage, total, loaded): ', loadingPercentage, total, loaded)
    },
    onPlaying: (playingPercentage, duration, playTime) => {
        console.log('onPlaying (playingPercentage, duration, playTime): ', playingPercentage, duration, playTime)
    },
    onStarted: (playTimeOffset) => {
        console.log('onStarted (playTimeOffset): ', playTimeOffset)
    },
    onPaused: (playTime) => {
        console.log('onPaused (playTime): ', playTime)
    },
    onStopped: (playTime) => {
        console.log('onStopped (playTime): ', playTime)
    },
    onResumed: (playTime) => {
        console.log('onResumed (playTime): ', playTime)
    },
    onEnded: (willPlayNext) => {
        console.log('onEnded (willPlayNext): ', willPlayNext)
    },
    onSeeking: (seekingPercentage, duration, playTime) => {
        console.log('onSeeking (seekingPercentage, duration, playTime): ', seekingPercentage, duration, playTime)
    },
}
```

after we have set the attributes for our second song we pass these attributes to the player queue too, which means we now have a queue with two songs:

```ts
const secondSong = player.addSoundToQueue({ soundAttributes: secondSongAttributes })
```

some player options can be changed even after the player got created, for example if you want to adjust the volume, you could do this:

```ts
await player.setVolume(90)
```

or you want to player to pause playing (or mute depending on what action you chose) the current song when the browser / app gets put into the background, then you can enable the option like this:

```ts
player.setVisibilityWatch(true)
```

to change what happens when the visibility API detects that the player is hidden, you can use the following setter:

```ts
import { VISIBILITY_HIDDEN_ACTION_PAUSE } from 'web-audio-api-player'

player.setVisibilityHiddenAction(VISIBILITY_HIDDEN_ACTION_PAUSE) // or VISIBILITY_HIDDEN_ACTION_MUTE
```

or you want the queue to make a loop when the last song in the player queue (your playlist) finishes playing, then you would enable / disable it like this:

```ts
player.setLoopQueue(true)
```

> [!NOTE]  
> all of these setters have a corresponding getter, so if you want to now what the current value is, for example if you want to know what the current volume is set to:

```ts
const volume = player.getVolume()
```

now it is time to build your player UI, if you want a good example of such an UI check out the [simple player example](examples/simple-player)

first thing we need is an play button (of course you can use any element you want, you just need to attach an onclick to it), in this example we will use an HTML button element:

```html
<button id="playButton" class="button">
    <span id="play-icon">&gt;</span>
</button>
```

and then you listen for the click, when the click happens you tell the player to start playing (if nothing is defined it will play the first song in the queue by default), `play()` returns a promise that resolves once the song really plays, and rejects with a [player error](#errors) when it can't:

```ts
const playButton = document.getElementById('playButton')
playButton.addEventListener('click', (event) => {
    event.preventDefault()
    player.play().catch((error) => {
        console.error(error.code, error.message)
    })
})
```

> [!IMPORTANT]  
> browsers only start audio after the user interacted with the page, so call `play()` from a click (or another user interaction), see [locked audio](#locked-audio-autoplay-and-mobile)

here is another example from a react component I use for my blog [chris.lu source on github](https://github.com/chrisweb/chris.lu):

```ts
<button onClick={onClickPlayHandler} className={styles.play}>
    <FontAwesomeIcon icon={faPlay} size="2x" color='white' />
</button>
```

and here is the click handler I have in my react component, which tells the player to play the first song from the queue:

```ts
const onClickPlayHandler = () => {
    player.play().catch(console.error)
}
```

One last tip, when you want to change the position of the song, for example when someone uses the range slider of your player UI, then it is best to not stop (or pause) the song and then use play() to resume playing at a certain position, instead the easiest way is just to call the `setPosition` method of the player:

```ts
const onChangePositionHandler = (positionInPercent: number): void => {
    player.setPosition(positionInPercent).catch(console.error)
}
```

and when the component goes away (in react: when it unmounts), call `disconnect()` to stop the player and remove everything it added to the page:

```ts
await player.disconnect()
```

### player options

> [!TIP]  
> if you use typescript, import the `PlayerOptions` type, this makes it a lot easier to see what player options are available and what the type of each value is

* `volume`: [number] (default: 80) the playback volume, from 0 to 100
* `loopQueue`: [boolean] (default: false) after the last sound in the queue has finished to play should the player do a loop and continue to play by playing the first sound or stop playing
* `soundsBaseUrl`: [string] (default: '') the base url for the location of the sounds, it gets put in front of the url of every source
* `playingProgressIntervalTime`: [number] (default: 200) the interval in milliseconds at which the player should trigger a sounds `onPlaying` callback which will tell you the playing progress in percent, this value is a minimum value because the player uses the [requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/window/requestAnimationFrame) internally, meaning that if the browser is very busy it might take a bit longer than the defined interval time before the progress value is being reported, this helps to prevent that your UI uses resources that are needed more urgently somewhere else
* `playNextOnEnded`: [boolean] (default: true) when a sound or song finishes playing should the player play the next sound that is in the queue or just stop playing
* `fade`: [number] (default: 0) the crossfade in milliseconds of `play()`, `next()`, `previous()`, `first()` and `last()` when they don't get a fade of their own, see ["crossfade"](#crossfade)
* `declickTime`: [number] (default: 0, off) **experimental**, a short fade in milliseconds against the click of a sound that stops or starts in the middle of its wave, `25` for example: `pause()`, `stop()`, a start or resume, a seek while the sound plays and a switch to another sound without a crossfade take it, see ["no click on pause and resume"](#no-click-on-pause-and-resume-experimental)
* `stopOnReset`: [boolean] (default: true) when the queue gets reset (`resetQueue()`) and a sound is currently being played, should the player stop it, or continue playing it as the only sound of the new queue
* `visibilityWatch`: [boolean] (default: false) if a sound is playing and the page gets hidden (the browser tab goes to the background, the phone gets locked), the sound gets paused or muted (depending on `visibilityHiddenAction`), and played or unmuted again when the page becomes visible, uses the [Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API). A `play()` whose sound still loads when the page gets hidden waits: its promise resolves, and the sound starts once the page is visible again (if the browser refuses that, `onError` gets a `play_not_allowed`). When your app plays, pauses, stops, mutes or unmutes while the page is hidden, the player doesn't undo that when the page shows again: a `play()` in a hidden page plays
* `visibilityHiddenAction`: (default: `VISIBILITY_HIDDEN_ACTION_PAUSE`) what happens when the page gets hidden, `VISIBILITY_HIDDEN_ACTION_PAUSE` pauses the sound, `VISIBILITY_HIDDEN_ACTION_MUTE` lets it play muted
* `unlockAudioOnFirstUserInteraction`: [boolean] (default: false) this tells the player to unlock audio on the first user interaction it notices in the page, so that you can call `play()` programmatically later, if you prefer to do it yourself use the [player function](#player-functions) `manuallyUnlockAudio()`, for more info check out the chapter ["locked audio"](#locked-audio-autoplay-and-mobile)
* `playInSilentMode`: [boolean] (default: true) the player plays like a music app, also when the switch of an iPhone or iPad is on silent, in every player mode; set it to false and the switch silences the player, like the sounds of a game, for more info read the chapter ["the silent switch of iOS"](#the-silent-switch-of-ios)
* `persistVolume`: [boolean] (default: true) the player saves the volume in the browser's localstorage (the key is `WebAudioAPIPlayerVolume`), when the page gets reloaded or the user comes back later, the player starts with that volume
* `loadPlayerMode`: (default: `PLAYER_MODE_AUDIO`) how sounds get loaded and played: `PLAYER_MODE_AUDIO`, `PLAYER_MODE_AJAX` or `PLAYER_MODE_FETCH`, for more info read the [player modes explained](#player-modes-explained) chapter
* `audioContext`: [AudioContext] (default: none) your own [AudioContext](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext), the player uses it instead of creating one and never suspends or closes it (the other sounds of your app on it keep playing), see [advanced usage](#advanced-usage)
* `addAudioElementsToDom`: [boolean] (default: false) in audio mode, the player's audio elements (up to two per channel) are by default not added to the DOM, set this option to true to add them (the first one of the default channel has the id `web-audio-api-player`)
* `volumeTransitionTime`: [number] (default: 100) value in milliseconds, a volume change doesn't jump from the old value to the new one, it fades over this time
* `crossOrigin`: [string] (default: 'anonymous') the [crossorigin](https://developer.mozilla.org/en-US/docs/Web/HTML/Attributes/crossorigin) setting for sounds on another domain: `'anonymous'` (no cookies) or `'use-credentials'` (sends cookies), it applies to the audio element, to `XMLHttpRequest` (`withCredentials`) and to fetch (`credentials`), the server of the sounds needs to answer with the matching CORS headers
* `onError`: [function] (optional) `(error: PlayerError) => void`, gets the [errors](#errors) that happen outside of a call you await, for example when the player plays the next song after the end of one, or plays again when the page becomes visible
* `onVolumeChange`: [function] (optional) `(volume: number, isMuted: boolean) => void`, called after `setVolume()`, `mute()` and `unMute()`
* `onCurrentSoundChange`: [function] (optional) `(sound, previousSound) => void`, called when another sound becomes the current one (`sound` is null when the queue got empty)
* `onQueueChange`: [function] (optional) `(queue) => void`, called with the sounds of the queue when sounds get added or the queue gets reset

### player functions

> [!TIP]  
> the functions that change the playback return a promise, it resolves once the change has happened and rejects with a [player error](#errors) when it can't, I recommend to await it in a try catch or to use promise.catch, like so:

```ts
async function foo(): Promise<void> {
    try {
        await player.play()
    } catch (error) {
        console.error(error)
    }
}
foo()
```

or like so:

```ts
function bar(): void {
    player.play().catch((error) => {
        console.error(error)
    })
}
bar()
```

when a newer call takes over before an older one has finished (a `next()` while the previous song still loads), the older promise resolves without doing anything, the last call wins (also a `setPosition()` while `play({ playTimeOffset })` still loads the sound)

* `isSupported(loadPlayerMode?)` (a function you import, not a player function) is false where `createPlayer()` would throw a `not_supported` error (no Web Audio API, no audio element in audio mode, no fetch in fetch mode) and where there is no browser at all (server side rendering), `loadPlayerMode` is `PLAYER_MODE_AUDIO` by default; with your own `audioContext` a player works without the Web Audio check

* `play(playOptions?)` **starts playback** of a sound, resolves with the sound once it really plays (null when the queue is empty), the play options are all optional:
  * `whichSound`: the id of a sound in the queue, or one of the constants `PLAY_SOUND_NEXT`, `PLAY_SOUND_PREVIOUS`, `PLAY_SOUND_FIRST`, `PLAY_SOUND_LAST` (by default the current sound)
  * `playTimeOffset`: the time at which you want the sound to start (in seconds), usually the song would start at zero, or where it got paused, but if you set this it will start at playTimeOffset
  * `fade`: a [crossfade](#crossfade) in milliseconds: the sound fades in and the one that played fades out (by default the channel's fade, 0: no fade)

> [!NOTE]  
> the playTimeOffset (if set) will always get honored, so if you want to resume after a pause don't set the playTimeOffset, if playTimeOffset is set the song will start at the specified position, if no playTimeOffset is set the player will use the songs position, which is 0 for a song that gets played for the first time or a value > 0 for a song that was paused

* `pause(options?)` **pauses playback**, resolves with the current sound; `pause({ fade: 1500 })` fades out first (the sound plays until the fade ended)
* `stop(options?)` **stops playback**, resolves with the current sound; `stop({ fade: 1500 })` fades out first
* `setFade(fade)` and `getFade()` change and read the `fade` option: the crossfade (ms) of `play()`, `next()`, `previous()`, `first()` and `last()` without a fade of their own
* `next()` plays the **next** sound of the queue, resolves with that sound (null at the end of the queue, unless `loopQueue` is on)
* `previous()` plays the **previous** sound of the queue, resolves with that sound (null at the start of the queue, unless `loopQueue` is on)
* `first()` plays the **first** sound of the queue, resolves with that sound
* `last()` plays the **last** sound of the queue, resolves with that sound
* `setPosition(percent)` moves the position of the current sound, in percent (0 to 100), when the duration of the sound isn't known yet (no `duration` attribute, not loaded yet) the sound gets loaded first, resolves when the position is set
* `setPositionInSeconds(seconds)` moves the position of the current sound, in seconds, resolves when the position is set
* `addSoundToQueue(soundsQueueOptions)` adds a sound to the queue and returns it (a [sound](#sounds)), the options:
  * `soundAttributes`: the [sound attributes](#sound-attributes)
  * `whereInQueue` (optional): `WHERE_IN_QUEUE_AT_END` (default), `WHERE_IN_QUEUE_AT_START`, or `{ afterSoundId: id }` to put it after another sound

```ts
const mySoundAttributes = {
    source: [{ url: 'https://example.com/mySound.mp3', codec: 'mp3' }],
}

player.addSoundToQueue({ soundAttributes: mySoundAttributes })
```

* `addSoundsToQueue(soundsQueueOptionsList)` adds several sounds at once (in their order, also at the start of the queue), returns them, if one of them is invalid none gets added
* `resetQueue()` removes all sounds from the queue (with `stopOnReset` set to false, a sound that plays keeps playing as the only sound of the new queue), sounds you add right after the call belong to the new queue
* `getQueue()` returns the sounds of the queue
* `getCurrentSound()` returns the current sound, or null, useful if you want to do things in your UI like `getCurrentSound()?.getLoop()` to check if the loop feature is on or off for the current song
* `loadSound(sound, afterLoadingAction?)` loads a sound (a sound or its id) without playing it, useful to know its duration early, `afterLoadingAction` (optional) is `AFTER_LOADING_PLAY` (play it once loaded) or `AFTER_LOADING_SEEK` (go to its `seekPercentage`), in audio mode a channel has two audio elements: loading another sound while one plays lets it play on, a third sound takes the element of a sound that doesn't play
* `setVolume(volume)` sets the master volume in percent (0 to 100), every [channel](#channels) plays under it, resolves with the new volume, while muted the new volume gets saved and applies when you unmute
* `getVolume()` returns the volume (also while muted, use `isMuted()` to know whether it is muted)
* `mute()` mutes the player (every channel)
* `unMute()` unmutes the player, at the volume it has
* `isMuted()` true if the player is muted
* `setLoopQueue(loopQueue)` and `getLoopQueue()` change and read the `loopQueue` option
* `setVisibilityWatch(visibilityWatch)` and `getVisibilityWatch()` change and read the `visibilityWatch` option
* `setVisibilityHiddenAction(action)` and `getVisibilityHiddenAction()` change and read the `visibilityHiddenAction` option
* `getAudioContext()` returns the [AudioContext](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext) of the player (it creates it when there is none yet), before the first user interaction it can still be suspended
* `manuallyUnlockAudio()` unlocks audio, call it inside an event handler of a user interaction (a click for example), see ["locked audio"](#locked-audio-autoplay-and-mobile)
* `addQueueChannel(options)` adds a [queue channel](#channels): another queue that plays at the same time as the player's own, returns the channel
* `addSoundsChannel(options)` adds a [sounds channel](#sounds-channels): sounds that overlap (effects, loops), returns the channel
* `getChannel(name?)` returns the channel with that name, or `null`; without a name: the default channel, the one the player's queue functions use
* `getChannels()` returns every channel, the default channel first, in the order they were added
* `removeChannel(name)` stops the sounds of a channel and frees them, its functions throw a `disconnected` error afterwards, the default channel can't be removed
* `stopAll(options?)` stops every channel, `stopAll({ fade: 1500 })` fades them out first
* `disconnect()` stops the player, removes every listener it added to the page and frees its resources, call it when you don't need the player anymore (in react: when the component unmounts), calling it again does nothing; afterwards the functions that act (`play()`, `setVolume()`, `addSoundToQueue()`, ...) reject or throw a `disconnected` error, the getters (`getQueue()`, `getVolume()`, ...) keep answering

### channels

A player can play several things at the same time, each in its own channel: the music, an ambient loop, a voice. Every channel has its own queue and its own volume, all of them play under the master volume of the player, share its audio context and get unlocked together.

The player's own queue functions (`play()`, `addSoundToQueue()`, ...) use the default channel, its name is `DEFAULT_CHANNEL` ('default'): a player without other channels works as before. Add more with `addQueueChannel()`:

```ts
import { createPlayer, PLAYER_MODE_AUDIO, PLAYER_MODE_AJAX } from 'web-audio-api-player'

const player = createPlayer({ loadPlayerMode: PLAYER_MODE_AUDIO })
player.addSoundToQueue({ soundAttributes: { source: { url: '/music/song.mp3', codec: 'mp3' } } })

// the rain of a scene, at the same time as the music
const ambient = player.addQueueChannel({ name: 'ambient', loadPlayerMode: PLAYER_MODE_AJAX, loopQueue: true, volume: 60 })
ambient.addSoundToQueue({ soundAttributes: { source: { url: '/sounds/rain.mp3', codec: 'mp3' }, loop: true } })

await player.play()
await ambient.play()
// a volume slider for the ambient sounds
await ambient.setVolume(40)
```

A queue channel (its `kind` is `CHANNEL_KIND_QUEUE`) has the queue and playback functions of the player: `play()`, `pause()`, `stop()`, `next()`, `previous()`, `first()`, `last()`, `setPosition()`, `setPositionInSeconds()`, `loadSound()`, `addSoundToQueue()`, `addSoundsToQueue()`, `resetQueue()`, `getQueue()`, `getCurrentSound()`, `setLoopQueue()`, `getLoopQueue()`, `setFade()` and `getFade()` (the `QueueControls` type), plus what every channel has (the `ChannelBase` type):

* `name` the channel's name
* `kind` what kind of channel it is
* `setVolume(volume)`, `getVolume()`, `mute()`, `unMute()` and `isMuted()`: the channel's own volume (0 to 100, default 100, not saved in the browser), muting the player doesn't change it and the reverse
* `isPlaying()` true while a sound of the channel plays

The options of `addQueueChannel()` (the `QueueChannelOptions` type): `name` (required, unique, not `DEFAULT_CHANNEL`), `loadPlayerMode`, `volume`, `loopQueue`, `soundsBaseUrl` (default: the player's), `playingProgressIntervalTime`, `playNextOnEnded`, `stopOnReset`, `fade` (the [crossfade](#crossfade) of the channel, default 0), `declickTime` (experimental, default: the player's, see [no click on pause and resume](#no-click-on-pause-and-resume-experimental)), `crossOrigin` (default: the player's), `addAudioElementsToDom`, and the callbacks `onVolumeChange`, `onCurrentSoundChange` and `onQueueChange` of the channel. The `Channel` type is any channel. Errors of every channel go to the player's `onError`, the visibility watch pauses (or mutes) every channel and plays each one again, and the audio context gets suspended only when no channel plays anymore.

### sounds channels

A sounds channel plays sounds that overlap: the effects of a game, a click in an interface, the same footstep several times at once. Its sounds have no queue: a `play()` starts right away (the sound is decoded once, every play gets its own source node) and returns a handle you can keep or forget.

```ts
const effects = player.addSoundsChannel({ name: 'effects', volume: 80 })
const step = effects.addSound({ id: 'step', source: { url: '/sounds/step.mp3', codec: 'mp3' }, maxPlays: 4 })
// download and decode it now, so that the first play starts at once
await effects.loadSound(step)

// fire and forget
effects.play('step')
// or keep the handle
const engine = effects.play('engine', { loop: true, gain: 0.5, fade: 500 })
engine.setGain(0.8, { fade: 300 })
engine.stop({ fade: 1000 })

// a sound that plays once and gets removed
effects.playOnce({ source: { url: '/sounds/explosion.mp3', codec: 'mp3' } })
```

A sounds channel (its `kind` is `CHANNEL_KIND_SOUNDS`) has what every channel has (`name`, `kind`, its own volume and mute, `isPlaying()`) and:

* `addSound(attributes)` adds a sound, returns it
* `getSound(id)` and `getSounds()` return a sound of the channel (or `null`) and all of them
* `loadSound(sound)` downloads and decodes a sound ahead (a sound or its id), a play of a sound that isn't loaded starts once it is
* `removeSound(sound)` stops its plays and frees its decoded buffer
* `play(sound, options?)` plays a sound (a sound or its id), returns a play right away; a sound that isn't in the channel throws an `invalid_argument` [error](#errors), a sound that fails to load or decode goes to `onError`
* `playOnce(attributes, options?)` adds a sound, plays it and removes it when the play ended
* `stopSound(sound, options?)` stops every play of a sound, `stop(options?)` every play of the channel, both fade out first with `{ fade: 1500 }`
* `pause()` and `resume()` pause and resume every play of the channel, each one continues where it was, one whose sound still loads starts after the `resume()` (the visibility watch uses them too)

The attributes of a sound (the `ChannelSoundAttributes` type): `id` (optional, unique in the channel), `source` (one or several, like the sources of a queue sound), `arrayBuffer` or `audioBuffer` (instead of a source), `gain` (from 0, default 1), `loop` (default false), `maxPlays` (how many plays of the sound at the same time, at the limit the oldest one stops, default: no limit). A sound (the `ChannelSound` type) tells its `id`, `gain`, `loop`, `maxPlays`, `duration` (null until decoded), `audioBuffer`, `isLoaded` and `playing` (how many of its plays haven't ended), `setGain(gain)` changes its gain.

The options of a play (the `SoundPlayOptions` type): `gain` (0 to 1, default 1), `loop` (default: the sound's), `fade` (ms, it fades in), `offset` (seconds into the sound), `onEnded` (called when the play reached its end by itself). A play (the `SoundPlay` type) has its `sound`, `ended` (true once it is over), `stop(options?)` and `setGain(gain, options?)`. The loudness of a play is its gain × the gain of its sound × the volume of the channel × the master volume.

The options of `addSoundsChannel()` (the `SoundsChannelOptions` type): `name`, `loadPlayerMode` (`PLAYER_MODE_FETCH` by default or `PLAYER_MODE_AJAX`: the sounds get decoded), `volume`, `soundsBaseUrl`, `crossOrigin` (default: the player's) and `onVolumeChange`. While the browser keeps audio locked (before the first user interaction) a play that doesn't loop is lost without an error, a looping one starts once audio runs. A sounds channel never suspends the audio context: its plays start at once.

### crossfade

When a channel switches to another sound with a fade, both play for a moment: the new sound fades in while the one that played fades out, with equal power curves (the loudness doesn't dip in the middle). At the end of the fade the old sound stops.

```ts
// 1.5 seconds for every switch of the queue (next(), previous(), play() of another sound)
const player = createPlayer({ fade: 1500 })
// or only this once
await player.play({ whichSound: 'forest', fade: 3000 })
// the music fades out, then pauses
await player.pause({ fade: 1500 })
```

* nothing plays: the sound fades in from silence
* the sound that already plays: nothing changes
* going back to the sound that fades out turns both fades around from where they are: no jump, no restart
* a `play()` during `pause({ fade })` or `stop({ fade })` fades the sound in again, it doesn't pause
* the last call wins, also while the new sound still loads (the old one plays on until the new one starts)
* the next sound that plays on its own at the end of a sound (`playNextOnEnded`) doesn't fade

A fade starts about 30 ms after the call, and a `pause({ fade })` or `stop({ fade })` takes effect about 30 ms after the fade ended: browsers render audio ahead in blocks, see ["when it takes effect"](#when-it-takes-effect).

In `PLAYER_MODE_AUDIO` the two sounds play in two audio elements, in ajax and fetch mode both are decoded (a crossfade to a sound that isn't loaded yet starts once it is). On iOS the second audio element has to be unlocked during a click: once a channel can crossfade (its `fade` option, or a `play()` with a fade) the player unlocks it in the next click with a moment of silence, a `data:` URL. If your page has a Content-Security-Policy, it needs `media-src data:` for it (the same goes for a song loaded while another one plays).

### no click on pause and resume (experimental)

> [!NOTE]  
> This feature is experimental and opt in: it is off by default, and how it works can still change in a 6.x release.

#### why you hear a click

A sound is a wave. Stop it in the middle of the wave and the signal jumps from where the wave was to silence, from one sample to the next; start it in the middle and it jumps back. Each jump is a small click, the bigger the jump the louder: a quiet passage hardly clicks, a loud bass note does. Without a fade this happens on `pause()` and on the resume, on `stop()`, on a seek while the sound plays and on a switch to another song, in every player mode and every browser.

Measured on [chris.lu](https://chris.lu) in `PLAYER_MODE_AUDIO` with a pure tone: the largest jump per pause or resume, six of each, as a share of the height of the wave (100%: as high as the tone itself):

| | without the fade | `declickTime: 25` |
| --- | --- | --- |
| Chromium, pause | 28 to 95% | 0% |
| Chromium, resume | 28 to 95% | 0% |
| Firefox, pause | 8 to 100% | 0% |
| Firefox, resume | 68 to 100% | 0%, once 5% |

On an iPhone, by ear, pause and play make no noise with the fade on. The browser tests of this repository (`test/browser/declick.test.js`) record the wave of every player mode in Chromium and Firefox and fail on a jump around a pause, a resume, a seek or `next()`.

#### turn it on

The `declickTime` option is the duration of the fade in milliseconds, `0` (the default) turns it off:

```ts
const player = createPlayer({ declickTime: 25 })
// a queue channel has the one of the player, unless it sets its own
const ambient = player.addQueueChannel({ name: 'ambient', declickTime: 50 })
```

25 ms is the duration that got tested: too short to hear as a fade. A longer one softens more, but you start to hear the fade, and a pause takes longer. To hear the difference, the [demo page](https://chrisweb.github.io/web-audio-api-player/) has a switch for it in its Timing settings.

#### what it does

* `pause()` and `stop()` fade the sound out first, then it pauses or stops
* every start and resume fades in; in `PLAYER_MODE_AUDIO` the fade in waits until the sound of the audio element reaches the player (in Firefox it comes some 20 ms after the element's `play()` resolved, the player waits until the element's time moves, at most 300 ms)
* a seek while the sound plays fades out, jumps, fades in again (a seek while the sound is paused or stopped has nothing to fade)
* a switch to another song without a [crossfade](#crossfade) (`next()`, `previous()`, `first()`, `last()`, a `play()` of another sound) fades the song that played out, then the new one loads and fades in; in audio mode a playlist so keeps playing in one audio element
* the next song that plays on its own at the end of one (`playNextOnEnded`) fades in, the song that ended has nothing to fade

#### when it takes effect

Browsers render audio ahead, in blocks of about 11 ms (Chromium and Firefox): a fade that starts at the audio clock's current time could start in the past, with a jump, and a stop right at its end could come a block before it. So every fade of a sound (this one, a [crossfade](#crossfade), `pause({ fade })`, the fades of a sounds channel) starts about 30 ms after the call, and the sound pauses or stops about 30 ms after the fade ended: with `declickTime: 25` a `pause()` takes effect about 85 ms after the call. Until then the sound plays (its `state`, `getCurrentTime()` moves on), then it changes its state, calls `onPaused` and the promise of `pause()` resolves. The same goes for `stop()`. A seek reports its target at once (`onSeeking`, `getCurrentTime()`), the sound jumps once it faded out.

#### when calls overlap

* a fade of your own wins: `pause({ fade: 1500 })` fades over 1.5 seconds, `pause({ fade: 0 })` still takes the short fade
* a `play()` during the fade of a `pause()` makes the sound play on (no `onPaused`, no `onResumed`)
* a `play()` during the fade of a `stop()` waits for it, then plays the sound again from the start, as without the fade: `stop()` then `play()` starts over (a `stop({ fade })` of your own turns around instead, see [crossfade](#crossfade))
* a `pause()` during the fade of a seek pauses at the seek target, a `stop()` stops
* a second seek during the fade of the first one: the newest position wins
* going back to the song that fades out in a switch turns its fade around, it plays on

#### what it leaves alone

* sounds channels: an effect starts at once, with the attack it has, and a play stops at once unless you give its `stop()` a fade
* `resetQueue()`, `removeChannel()` and `disconnect()` stop at once, and so does a `loadSound()` that takes the audio element of the sound that plays
* the volume: it has its own transition (`volumeTransitionTime`)

#### on iPhones

With the fade on, pause and play make no noise on an iPhone (tested by ear). Apart from the fade, iOS has its own behaviour in `PLAYER_MODE_AUDIO`: it reports the position of an audio element a moment late while it plays. Until 6.0.0-beta.8 the player seeked back to that position on a resume, and the first milliseconds played twice. Since then a resume continues where the element stopped; now and then a moment can still repeat. If a resume has to be exact on iPhones, use `PLAYER_MODE_AJAX` or `PLAYER_MODE_FETCH`: they take the position from the audio clock, not from an audio element.

If you hear a click with the fade on, or a fade you don't want, please tell us in an [issue](https://github.com/chrisweb/web-audio-api-player/issues/new/choose): the browser, the device and the player mode help.

### sound attributes

> [!TIP]  
> if you use typescript, import the `SoundAttributes` type, this makes it a lot easier to see what sound attributes are available and what the type of each value is

**sound options:**

* `source`: (needed, unless you give an `arrayBuffer` or an `audioBuffer` in a buffer mode) a single sound source or an array of sound sources, a source has 3 values:
  * `url` [string] the url of the sound, `soundsBaseUrl` gets put in front of it, the player uses it to load the sound when needed
  * `codec` [string] (optional) the codec of the sound file, one of `mp3`, `ogg`, `oga`, `opus`, `wav`, `aac`, `m4a`, `m4p`, `caf`, `webm`, `weba`, `flac`, the player asks the browser whether it can play it, a source without codec counts as playable
  * `isPreferred` [boolean] (optional) the player takes the first source that the browser can play, unless another playable source is marked as `isPreferred`
* `id`: [number | string] (optional, the player creates one if you don't set it) a unique id for the sound, use it to play a sound by its id, or to link it to your own data (for example the id of the song in your database)
* `loop`: [boolean] (optional, default false) if the sound should start again when it reaches its end
* `gain`: [number] (optional, default 1) the loudness of this sound on top of the player volume, 1 changes nothing, 0.5 is half as loud
* `audioBuffer`: [AudioBuffer] (optional, buffer modes) an [AudioBuffer](https://developer.mozilla.org/en-US/docs/Web/API/AudioBuffer) you decoded yourself, the player plays it without loading anything
* `arrayBuffer`: [ArrayBuffer] (optional, buffer modes) an [ArrayBuffer](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/ArrayBuffer) of the sound file you loaded yourself, the player decodes it
* `duration`: [number] (optional) the duration in seconds, if you know it, the player uses it instead of waiting for the sound to load
* `seekPercentage`: [number] (optional) the position (in percent) `loadSound(sound, AFTER_LOADING_SEEK)` goes to once the sound is loaded

**sound callbacks:**

* `onLoading(loadingPercentage, total, loaded)`: [function] (optional) called while the sound loads, `loadingPercentage` goes from 0 to 100
  * in audio mode `total` is the duration of the sound in seconds and `loaded` the end of the buffered part in seconds, the element keeps loading after it can play, so the callback reports until the whole file is there; for the exact buffered ranges read `sound.audioElement.buffered`
  * in ajax and fetch mode `total` is the size of the file in bytes and `loaded` the bytes loaded so far, the last call reports 100%; in fetch mode, when the server compresses the transfer, the browser counts the decompressed bytes, which are more than the `Content-Length` says: then `loaded` is bigger than `total` and the percentage stays at 100
* `onPlaying(playingPercentage, duration, playTime)`: [function] (optional) called at intervals (`playingProgressIntervalTime`) while the sound plays, `playingPercentage` from 0 to 100, `duration` and `playTime` in seconds
* `onSeeking(seekingPercentage, duration, playTime)`: [function] (optional) called when the position of the sound changes (`setPosition()`, `setPositionInSeconds()`, a `playTimeOffset` while the sound plays)
* `onStarted(playTimeOffset)`: [function] (optional) called when the sound starts playing (for the first time, or again after it got stopped or reached its end; after a pause `onResumed` gets called instead)
* `onPaused(playTime)`: [function] (optional) called when the sound gets paused, `playTime` is the position in seconds. In `PLAYER_MODE_AUDIO` also when something else than your app pauses it: a phone call, unplugged headphones, a headset button, the lock screen. The player doesn't play it again on its own, the next `play()` resumes it
* `onResumed(playTime)`: [function] (optional) called when the sound plays again after a pause (not after a seek), in `PLAYER_MODE_AUDIO` also when the browser plays it again, for example after a phone call
* `onStopped(playTime)`: [function] (optional) called when the sound gets stopped while it played, was paused or seeking (switching to another sound doesn't call it)
* `onEnded(willPlayNext)`: [function] (optional) called when the sound reaches its end, `willPlayNext` is true when the player will play the next sound of the queue

an exception thrown by one of your callbacks doesn't break the player, it shows up in the console like an uncaught error

### sounds

`addSoundToQueue()`, `getQueue()`, `getCurrentSound()` and the playback functions give you sounds: read-only views that always show the current state of the sound, you can keep them, they update themselves

* `id` the id of the sound
* `state` one of `SOUND_STATE_STOPPED`, `SOUND_STATE_LOADING`, `SOUND_STATE_PLAYING`, `SOUND_STATE_PAUSED`, `SOUND_STATE_SEEKING`
* `source` the sources of the sound
* `url` and `codec` the source the player chose, once the sound loads
* `duration` the duration in seconds, null until it is known
* `loadingProgress` and `playedTimePercentage` from 0 to 100
* `loop` and `gain` their current values
* `audioBuffer` the decoded sound in the buffer modes (to reuse or cache it), null in audio mode
* `audioElement` the audio element in audio mode (for its buffered ranges), null in the buffer modes

and their functions:

* `getCurrentTime()` the position in seconds
* `getDuration()` the duration in seconds, or null
* `setDuration(duration)` sets the duration, if you know it before the sound loads
* `setLoop(loop)` and `getLoop()` change and read the loop of the sound, also while it plays
* `setGain(gain)` changes the loudness of the sound, also while it plays

assigning a value to a sound (`sound.loop = true`) throws a TypeError (in strict mode code, which ES modules always are), use the functions

### errors

the player rejects promises (and calls `onError`) with a `PlayerError`, a class you can import to check errors with instanceof, it has a `code`, a `message`, the `soundId` of the sound it is about (or null) and the original error as `cause`:

```ts
import { PlayerError } from 'web-audio-api-player'

try {
    await player.play()
} catch (error) {
    if (error instanceof PlayerError && error.code === 'play_not_allowed') {
        // show a play button, audio starts after a click
    }
}
```

* `not_supported` the browser has no Web Audio API (or no audio element in audio mode, no fetch in fetch mode), `createPlayer()` throws it
* `no_supported_source` none of the sources of a sound has a codec the browser can play
* `unknown_codec` a source has a codec the player doesn't know
* `load_failed` loading the sound failed (network error, HTTP error, a missing file)
* `decode_failed` the browser couldn't decode the sound (ajax and fetch mode)
* `play_not_allowed` the browser doesn't allow audio before a user interaction, see ["locked audio"](#locked-audio-autoplay-and-mobile)
* `invalid_argument` a wrong value, for example `setPosition(150)` or a sound that isn't in the queue
* `disconnected` a call that acts on a player after `disconnect()`

### locked audio (autoplay and mobile)

Browsers don't start audio before the user interacted with the page: desktop browsers have autoplay policies, phones are stricter. When you call `play()` from a click, audio plays just fine. When you call it before any user interaction (for example right after the page loaded), `play()` rejects with a `play_not_allowed` [error](#errors): show a play button, and play when it gets clicked.

The player starts the audio context within the click that calls `play()`, even when the sound still needs to load (Safari only allows it during the click). It also plays a very short silent sound within that click: iOS only sends the sound of the Web Audio API to the speaker once a sound started during a user interaction.

If you want to call `play()` programmatically later, for example from a timer, audio has to be unlocked by a user interaction first, the player has two ways:

* solution 1: the [player option](#player-options) `unlockAudioOnFirstUserInteraction`, set it to true and the player listens for the first user interaction in the page and unlocks audio then
* solution 2: the [player function](#player-functions) `manuallyUnlockAudio()`, call it inside an event handler of a user interaction, for example "click", "keydown" (excluding the Escape key and possibly some keys reserved by the browser or OS), "mousedown", "pointerdown" or "pointerup" (but only if the pointerType is "mouse") and "touchend"

### the silent switch of iOS

The switch on the side of iPhones and iPads (silent mode) silences ringtones, alerts and the sounds of games, but not music or videos the user started. Safari counts an audio element as media, but the Web Audio API as the sound of a game: without help, `PLAYER_MODE_AJAX` and `PLAYER_MODE_FETCH` would play without sound while the switch is on silent (the time runs, nothing can be heard).

With the [player option](#player-options) `playInSilentMode` (default: true) the player plays like a music app, in every player mode:

* Safari 16.4 and newer (iOS 16.4): when a sound plays, the player sets the [audio session](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/audioSession) of the page to `'playback'`
* older iOS versions don't have an audio session: in ajax and fetch mode the player plays a short silent audio element in a loop while a sound plays, it starts within the click that calls `play()` (or `manuallyUnlockAudio()`); its sound is a `data:` URL, if your page has a Content-Security-Policy it needs `media-src data:` for it

With `playInSilentMode: false` the player sets the audio session to `'ambient'`, and the switch silences the player in every mode. Before iOS 16.4 the audio mode still plays while the switch is on silent, a page can't change that.

No browser tells a page whether the switch is on silent (the audio context even says it is running), so the player can't tell you either: pick the behaviour that fits your app. The audio session belongs to the page, the one the player sets also applies to the other sounds of your page.

To record with the microphone while the player plays, set the audio session before you ask for the microphone: Safari refuses `getUserMedia({ audio: true })` with an `InvalidStateError` while the session has the type of the player. The player leaves the types it doesn't use itself (`'play-and-record'`, `'transient'`, `'transient-solo'`) alone, also when another sound starts meanwhile:

```ts
const session = navigator.audioSession // Safari 16.4 and newer
const type = session?.type
if (session) {
    session.type = 'play-and-record'
}
const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
// ... record, stop the tracks of the stream, then:
if (session) {
    session.type = type
}
```

### player modes explained

> [!NOTE]  
> You might have read (like I did) a lot of outdated web audio articles which stated the web audio element lacks a lot of features the web audio API and that hence it is not suited to create complex audio software or for example be used in games where you might want to add effects and filters to sounds. This is not true anymore and especially not true for this library. Yes the audio element if used as a standalone lacks a lot of features. But this library does combine the web audio element with the web audio API, meaning that no matter what mode you chose the sound will be converted to an AudioSourceNode.

You can chose between three player modes, the main difference is how the sound (song) gets loaded:

`PLAYER_MODE_AUDIO` uses the HTML [audio element](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/audio), then the player uses the [createMediaElementSource](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/createMediaElementSource) method of the [AudioContext](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext) to create a [MediaElementAudioSourceNode](https://developer.mozilla.org/en-US/docs/Web/API/MediaElementAudioSourceNode)

`PLAYER_MODE_AJAX` loads the whole file with an [XMLHttpRequest](https://developer.mozilla.org/en-US/docs/Web/API/XMLHttpRequest), decodes it and plays it through an [AudioBufferSourceNode](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode)

`PLAYER_MODE_FETCH` is the same as ajax mode but loads the file with [fetch](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API), the loading progress comes from reading the response as it arrives

In ajax and fetch mode a load gets cancelled when you stop the sound or play another one before it finished loading.

#### so which PLAYER_MODE should I use

If you build something like a music player, it is probably best to use `PLAYER_MODE_AUDIO` as you might want to start playing the sound (song) as quickly as possible and don't care if it has fully loaded. This mode is ideal for big files that don't get loaded all at once (streaming). The audio mode (via the audio element) has support for partial content (http code 206) this means with this mode the song will start playing as soon as enough data has been buffered even though the song has not been fully loaded yet (it will load more data from the server in the background as the song progresses). If you want to display what parts of the song have been loaded more accurately (display the time range(s) that got loaded) I recommend using a [2D canvas element](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D) and reading the [buffered](https://developer.mozilla.org/en-US/docs/Web/Guide/Audio_and_video_delivery/buffering_seeking_time_ranges) ranges of `sound.audioElement`. The audio mode has up to two audio elements per channel, reused for every sound: a playlist plays in one of them, the second one plays in a [crossfade](#crossfade) or holds a song that loads while another one plays (on iOS the player unlocks it during a click once the channel can need it).

On iPhones a resume in audio mode can now and then repeat a moment, see ["on iPhones"](#on-iphones).

Use `PLAYER_MODE_AJAX` or `PLAYER_MODE_FETCH` when it doesn't matter that a song only plays once it has been fully loaded. In these modes you can (pre-)load and cache sounds yourself: give a sound an `arrayBuffer` you loaded or an `audioBuffer` you decoded, and reuse `sound.audioBuffer` after the player decoded it. Their loading progress is the share of the file that arrived, which makes a smooth loading animation, for example with a [HTML progress element](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/progress), like in the [simple player example](./examples/simple-player/README.md). Fetch mode is the more modern of the two, ajax mode works the same way with XMLHttpRequest.

### browser support

The player supports Chrome 71, Edge 79, Firefox 65, Safari 12.1 (iOS 12.2), Samsung Internet 10, Opera 58 and newer (the full list is in [.browserslistrc](.browserslistrc)). The rule behind it: a fallback for older browsers stays as long as the browsers that need it have more than 0.05% of the global usage (caniuse data), which is why the player still works with the prefixed `webkitAudioContext` of Safari 12.1 to 14.0 (iOS 12.2 to 14.4).

### advanced usage

#### You can create and then inject your own AudioContext

You can inject your own using the `audioContext` [player option](#player-options), if you want to reuse an existing one your app already created, the player uses it and never suspends or closes it

This is especially useful if you want to add your own nodes to the AudioGraph (audio routing graph). For example you may want to add an [AnalyserNode](https://developer.mozilla.org/en-US/docs/Web/API/AnalyserNode) or a pannerNode, delayNode or any other node that is available in the web audio API.

#### Play a file the user picked

in ajax or fetch mode the player decodes an `arrayBuffer` you give it, for example a file from an `<input type="file">`:

```ts
import { createPlayer, PLAYER_MODE_FETCH } from 'web-audio-api-player'

const player = createPlayer({ loadPlayerMode: PLAYER_MODE_FETCH })
const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement

fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0]
    if (file !== undefined) {
        const sound = player.addSoundToQueue({ soundAttributes: { arrayBuffer: await file.arrayBuffer() } })
        await player.play({ whichSound: sound.id })
    }
})
```

the same way you can play a sound you cached yourself (the [Cache API](https://developer.mozilla.org/en-US/docs/Web/API/Cache), IndexedDB, ...), or give a decoded `audioBuffer`

#### types

every type of the API can be imported, for example `Player`, `PlayerOptions`, `PlayOptions`, `SoundAttributes`, `SoundSource`, `SoundView`, `SoundsQueueOptions`, `SoundId`, `SoundState`, `PlayerMode`, `WhereInQueue`, `WhichSound`, `AfterLoadingAction`, `VisibilityHiddenAction`, `CrossOrigin`, `PlayerErrorCode`, the channel types (`QueueChannel`, `SoundsChannel`, `ChannelSound`, `SoundPlay`, `FadeOptions`, ...) and the callback types (`OnPlayingCallback`, `OnErrorCallback`, ...)

## read more

* [W3C Recommendation, 17 June 2021](https://www.w3.org/TR/webaudio/)  
* [Web Audio API: Editor’s Draft, 18 July 2023](https://webaudio.github.io/web-audio-api/)  
* [MDN "Web Audio API" page](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API)  
* [MDN "The Embed Audio element" page](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/audio)
* [MDN webaudio examples repository on github](https://github.com/mdn/webaudio-examples/)
* Support tables for audio features, [caniuse: web audio API / audio element / formats ...](https://caniuse.com/#search=audio)  

## development

The tests use the [test runner of Node.js](https://nodejs.org/api/test.html): unit tests that run every part of the player in Node.js with a simulated browser, and browser tests that use the player in real browsers with [Playwright](https://playwright.dev) (install them once with `npx playwright install chromium firefox`):

* `npm run build`: builds `dist/` (it is part of the repository, the CI checks that it matches the source)
* `npm test`: builds the player, checks the types, runs the unit tests with the coverage (which has to be 100%) and the browser tests in Chromium
* `npm run lint`: ESLint, warnings fail it too
* `npm run test-demo` and `npm run test-example`: the tests of the demo page and of the simple player example

The [CONTRIBUTING.md](CONTRIBUTING.md) guide explains the rest: the setup, the browser tests in Firefox, a single test, the browser support check.

## Changelog

check out the [releases page](https://github.com/chrisweb/web-audio-api-player/releases) on github, for the changes from version 5 to version 6 read the [migration guide](MIGRATION.md)

## bug reports, ideas and contributing

If you find a bug, please open an issue with the ["Bug report"](https://github.com/chrisweb/web-audio-api-player/issues/new/choose) template: the version, the player mode, the browser and the device, and the code help the most (try it on the [demo page](https://chrisweb.github.io/web-audio-api-player/) too). For an idea there is the ["Feature request"](https://github.com/chrisweb/web-audio-api-player/issues/new/choose) template, and questions go to the [discussions page](https://github.com/chrisweb/web-audio-api-player/discussions).

Pull requests are welcome 😉, to get started check out the [CONTRIBUTING.md](CONTRIBUTING.md) guide.

## TODOs (ideas for future improvements)

the ideas for the player live in the issues, one issue per idea, so that each one can be discussed: see the open issues labelled [enhancement](https://github.com/chrisweb/web-audio-api-player/issues?q=is%3Aissue+is%3Aopen+label%3Aenhancement) and [feature request](https://github.com/chrisweb/web-audio-api-player/issues?q=is%3Aissue+is%3Aopen+label%3A%22feature+request%22), for example a [shuffle mode](https://github.com/chrisweb/web-audio-api-player/issues/46), [stereo panning](https://github.com/chrisweb/web-audio-api-player/issues/47), [more examples](https://github.com/chrisweb/web-audio-api-player/issues/48) and [what comes after the channels](https://github.com/chrisweb/web-audio-api-player/issues/45)

if you want to help 😊 pick one, say in the issue that you work on it, and read the [CONTRIBUTING.md](CONTRIBUTING.md) guide first; for an idea that isn't there yet, open an issue

## notes about problems I encountered during development

### web audio api typings notes

As of the 25.05.2019 the web audio api typings seem to be included in lib.d.ts, so removing them from package.json:  

```json
  "dependencies": {
    "@types/webaudioapi": "0.0.27"
  },
```

Unfortunately (as of 06/2019) the defined window does not have AudioContext:  

* check out [github ticket](https://github.com/microsoft/TypeScript/issues/31686)  
* the current [dom.d.ts on github](https://github.com/microsoft/TypeScript/blob/master/src/lib/dom.generated.d.ts)  

This is fixed, as of now (20.02.2023) the AudioContext is now defined properly

## License

[MIT](LICENSE)
