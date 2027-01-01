import {readFile,writeFile} from 'node:fs/promises'

const here = path => new URL(path,import.meta.url)
const read = path => readFile(here(path),'utf8')
const embed = data => JSON.stringify(data).replaceAll('<','\\u003c')
const example = await read('examples/example_planted.csv')
// Bundle the example's outcome data, excluding unrelated protocol and contact details.
const snapshots = {}
for (const id of new Set(example.match(/NCT\d{8}/g))) {
  const {resultsSection:{outcomeMeasuresModule}} = JSON.parse(await read('examples/records/'+id+'.json'))
  snapshots[id] = {resultsSection:{outcomeMeasuresModule}}
}
const readCore = await read('core.mjs')
const page = (await read('page.src.html'))
  .replace('/* CORE */',() => readCore)
  .replace('/* EXAMPLE */',() => embed({example,snapshots}))
await writeFile(here('index.html'),page)
