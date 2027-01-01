import type { Environment } from '../environment.ts'
import type { AudioGraph } from '../audio-graph.ts'
import type { SilentMode } from '../silent-mode.ts'
import type { Channel, FadeOptions } from '../types.ts'

// what the channels of a player share
export interface ChannelContext {
    readonly environment: Environment
    readonly graph: AudioGraph
    readonly silentMode: SilentMode
    // to onError of the player, else to the browser
    reportError(error: unknown): void
    // runs a callback of the app: an exception in it must not break the player
    safely(callback: () => void): void
    // throws disconnected after disconnect()
    ensureConnected(): void
    isDisconnected(): boolean
    // a sound of a channel stopped playing: once no channel plays anymore, the silent
    // element of older iOS versions pauses
    pauseSilentModeWhenIdle(): void
    // once no channel plays anymore, the audio context gets suspended too
    freezeWhenIdle(): Promise<void>
    // during a user interaction: the audio elements of every channel (iOS warms them then)
    unlockChannels(): void
}

// what the player needs from each of its channels
export interface ChannelInternal {
    // what the app gets
    readonly channel: Channel
    // ajax and fetch mode, sounds channels: the silent element of older iOS versions
    readonly usesWebAudio: boolean
    // a sound of the channel plays
    isPlaying(): boolean
    // the page got hidden (visibility watch, pause action): pauses what plays
    hide(): void
    // the page shows again: plays what hide() paused, unless the app acted on this channel meanwhile
    show(): void
    // during a user interaction (the audio elements of iOS)
    unlock(): void
    stop(options?: FadeOptions): Promise<void>
    // stops everything, frees the channel's nodes; afterwards its functions throw disconnected
    dispose(): void
}
