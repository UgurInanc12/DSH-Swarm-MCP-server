import { readFileSync, writeFileSync } from 'node:fs'
import { deepStrictEqual } from 'node:assert'

const dictionaries = Object.fromEntries(['en', 'zh'].map(code => [
  code, JSON.parse(readFileSync('locale/' + code + '.json', 'utf8'))
]))
deepStrictEqual(Object.keys(dictionaries.en).sort(), Object.keys(dictionaries.zh).sort())
const source = readFileSync('src/ui.js', 'utf8').replaceAll('\r\n', '\n')
writeFileSync('client.js', source.replace('/* dictionaries */ {}', () => JSON.stringify(dictionaries)))
