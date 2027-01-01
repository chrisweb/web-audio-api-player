import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// the README is the API documentation (CLAUDE.md): every public name appears in it in backticks
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

// the member names of an interface of src/types.ts
function members(source: string, name: string): string[] {
    const start = source.search(new RegExp(`export interface ${name}(?: extends [^{]+)? \\{`))
    assert.notEqual(start, -1, `interface ${name} not found in src/types.ts`)
    const body = source.slice(start, source.indexOf('\n}', start))
    return [...body.matchAll(/^ {4}(?:readonly )?(\w+)\??[:(]/gm)].map((match) => match[1] as string)
}

test('the README documents the public API', async () => {
    const types = read('src/types.ts')
    const errors = read('src/errors.ts')
    const readme = read('README.md')
    const names = new Set<string>(Object.keys(await import('../../src/index.ts')))
    for (const name of ['PlayerOptions', 'Player', 'QueueControls', 'ChannelBase', 'QueueChannelOptions', 'SoundsChannel', 'SoundsChannelOptions', 'ChannelSoundAttributes', 'ChannelSound', 'SoundPlayOptions', 'SoundPlay', 'SoundAttributes', 'SoundView', 'PlayOptions', 'SoundsQueueOptions', 'SoundSource']) {
        for (const member of members(types, name)) {
            names.add(member)
        }
    }
    const codes = errors.slice(errors.indexOf('export type PlayerErrorCode'), errors.indexOf('export interface PlayerErrorOptions'))
    for (const match of codes.matchAll(/\| '(\w+)'/g)) {
        names.add(match[1] as string)
    }
    assert.ok(names.size > 80, `only ${names.size} names found, the parsing of src/types.ts broke`)
    // a function may be written with its arguments: `play(playOptions?)`
    const missing = [...names].filter((name) => !readme.includes(`\`${name}\``) && !readme.includes(`\`${name}(`))
    assert.deepEqual(missing, [])
})
