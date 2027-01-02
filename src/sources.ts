import { PlayerError } from './errors.ts'
import type { SoundId, SoundSource } from './types.ts'

export interface ChosenSource {
    url: string
    codec: string | null
}

const CODEC_MIME_TYPES: Readonly<Record<string, readonly string[]>> = {
    ogg: ['audio/ogg; codecs="vorbis"'],
    oga: ['audio/ogg; codecs="vorbis"'],
    mp3: ['audio/mpeg; codecs="mp3"'],
    opus: ['audio/ogg; codecs="opus"', 'audio/webm; codecs="opus"'],
    wav: ['audio/wav; codecs="1"'],
    m4a: ['audio/m4a;', 'audio/x-m4a;'],
    m4p: ['audio/m4p;', 'audio/x-m4p;'],
    caf: ['audio/x-caf;'],
    aac: ['audio/aac;'],
    weba: ['audio/webm; codecs="vorbis"'],
    webm: ['audio/webm; codecs="vorbis"'],
    flac: ['audio/flac;', 'audio/x-flac;'],
}

export function codecMimeTypes(codec: string): readonly string[] {
    const mimeTypes = Object.prototype.hasOwnProperty.call(CODEC_MIME_TYPES, codec) ? CODEC_MIME_TYPES[codec] : undefined
    if (mimeTypes === undefined) {
        throw new PlayerError('unknown_codec', `unknown codec "${codec}"`)
    }
    return mimeTypes
}

function isSupported(source: SoundSource, canPlayType: (mimeType: string) => string): boolean {
    if (source.codec === undefined) {
        return true
    }
    // canPlayType answers '', 'maybe' or 'probably' ('no' in very old browsers)
    return codecMimeTypes(source.codec).some((mimeType) => {
        const answer = canPlayType(mimeType)
        return answer !== '' && answer !== 'no'
    })
}

// the first supported source wins, unless a later supported source is marked as preferred
export function chooseSource(
    sources: readonly SoundSource[],
    baseUrl: string,
    canPlayType: (mimeType: string) => string,
    soundId: SoundId,
): ChosenSource {
    const supported = sources.filter((source) => isSupported(source, canPlayType))
    const chosen = supported.find((source) => source.isPreferred === true) ?? supported[0]
    if (chosen === undefined) {
        throw new PlayerError('no_supported_source', `none of the sources of sound "${String(soundId)}" can be played by this browser`, { soundId })
    }
    return { url: baseUrl + chosen.url, codec: chosen.codec ?? null }
}
