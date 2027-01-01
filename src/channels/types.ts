import type { Environment } from '../environment.ts'
import type { AudioGraph } from '../audio-graph.ts'
import type { SilentMode } from '../silent-mode.ts'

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
}
