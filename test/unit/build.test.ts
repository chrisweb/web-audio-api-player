import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

// the source maps of the npm package (dist/): each build file references its map, the map is
// in the package and embeds the original code (the src/ files it lists are not in the package)
test('the source maps in dist are in the package and embed every source', () => {
    for (const file of ['index.js', 'index.min.js']) {
        const code = readFileSync(new URL(`../../dist/${file}`, import.meta.url), 'utf8')
        const reference = /\/\/# sourceMappingURL=(\S+)\s*$/.exec(code)?.[1]
        assert.equal(reference, `${file}.map`, file)
        const mapUrl = new URL(`../../dist/${reference}`, import.meta.url)
        assert.ok(existsSync(mapUrl), `${reference} is missing`)
        const map = JSON.parse(readFileSync(mapUrl, 'utf8')) as { sources: string[], sourcesContent?: (string | null)[] }
        assert.ok(map.sources.length > 10, file)
        const missing = map.sources.filter((_source, index) => typeof map.sourcesContent?.[index] !== 'string')
        assert.deepEqual(missing, [], `${reference} doesn't embed these sources`)
    }
})
