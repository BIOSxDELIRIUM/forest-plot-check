import {readFile, readdir, stat} from 'node:fs/promises'
import {join} from 'node:path'
import {checkTable,open,formatResult as fmt} from './core.mjs'

const jsonFile = async path => JSON.parse(await readFile(path,'utf8'))
const request = async url => {
  const response = await fetch(url,{signal:AbortSignal.timeout(12000)})
  if (!response.ok) throw Error(String(response.status))
  return response
}

async function sources(folder) {
  if (!folder) return {
    fetchJson:async url => (await request(url)).json(),
    fetchText:async url => (await request(url)).text()
  }
  if (!(await stat(folder)).isDirectory()) throw Error('--records needs a directory')
  let index
  return {
    retries:0,
    fetchText:async () => null,
    async fetchJson(url) {
      const id = url.match(/\/(NCT\d{8})\?/)?.[1]
      if (id) return jsonFile(join(folder,id+'.json'))
      const pmid = new URL(url).searchParams.get('filter.advanced')?.split(']')[1]
      if (!pmid) return null
      if (!index) {
        index = new Map()
        for (const name of await readdir(folder)) if (/^NCT\d{8}\.json$/.test(name)) {
          const {protocolSection} = await jsonFile(join(folder,name))
          for (const ref of protocolSection?.referencesModule?.references || []) {
            if (!index.has(ref.pmid)) index.set(ref.pmid,[])
            index.get(ref.pmid).push({protocolSection:{identificationModule:protocolSection.identificationModule}})
          }
        }
      }
      return {studies:index.get(pmid) || []}
    }
  }
}

const ci = e => `${fmt(e.value)} [${fmt(e.low)}, ${fmt(e.high)}]`
function report(result,folder) {
  const {rows,proven,measure,model,entered,corrected,hinted,directionSame,significanceSame} = result
  if (result.ignored.length) console.log('Ignored lines:',result.ignored.map(x=>x.slice(0,50)).join(' / '))
  console.log(`${proven} of ${rows.length} rows with a supported correction. ${measure}, ${model}, 95% CI`)
  const look = rows.filter(open).length
  if (look) console.log(`${look} more to look at. No correction was made there.`)
  if (entered) {
    console.log('As entered:',ci(entered))
    console.log('With supported corrections:',ci(corrected))
    console.log('Direction',directionSame?'unchanged.':'changed.', 'Significance at 95%',significanceSame?'unchanged.':'changed.')
    if (hinted) console.log('\nHypothetical only — if the hinted rows are standard errors too:',ci(hinted))
  } else console.log('Fewer than two rows. No pooled result.')
  rows.forEach((r,i) => {
    const notes = [r.status,r.lost_sign && 'lost sign',r.check_sign && r.status !== 'check the sign' && 'check the sign',
      r.proven && (({confirmed:"confirmed by the trial's own comparison",interval:'rests on the interval posted for each group'}[r.record_label] || 'rests on the SD or SE label of the record')),
      r.corrected?.[0].range && 'the record is rounded, the SD may be '+r.corrected.map(a => (a.range || [a.sd,a.sd]).map(fmt).join(' to ')).join(' / '),
      r.unsettled && "the trial's own comparison fits neither SD nor SE",
      r.chance && 'few digits agree, this may be chance: is the outcome yours?',
      r.searched && 'trial found by its name or code',
      r.sizes && 'group size differs from the record by more than 10%',r.weak && 'weak size match',
      r.reversed && 'both signs reversed',r.hint && 'looks too small (hint only)']
    console.log(`\n${i+1}. ${r.label} — ${notes.filter(Boolean).join(' · ')}`)
    if (r.services) console.log('  Could not reach',folder?'local sources (offline)':r.services.join(', '))
    console.log(' ',ci(r.entered),r.proven?'→ '+ci(r.after):'')
    for (const m of [r,...(r.alternatives || [])]) if (m.pair) {
      console.log(' ',m.nct,m.outcome,'—',m.status,m !== r && m.lost_sign?'· lost sign':'')
      for (const a of m.pair) console.log(`    ${a.title} · mean ${fmt(a.mean)}, n ${a.n ?? '?'}, ${a.kind || 'spread'} ${a.spread != null ? fmt(a.spread) : a.ci ? 'half-width '+fmt(a.ci.v) : '?'}`)
      if (m.differenceHalfWidths.length) console.log('    Half of the posted 95% CI for the difference:',m.differenceHalfWidths.map(fmt).join(', '))
    }
    if (r.corrected) console.log('  Corrected mean, SD:',r.corrected.map(a=>[fmt(a.mean),fmt(a.sd)].join(', ')).join(' / '))
    for (const id of r.ncts) console.log('  https://clinicaltrials.gov/study/'+id+'?tab=results')
  })
  console.log('\nCheck outcomes and arm titles in the records. A numerical match is evidence, not proof.')
}

try {
  const [file,...args] = process.argv.slice(2)
  if (!file || file.startsWith('--')) throw Error('Usage: node check.mjs table.csv [--measure MD|SMD] [--model random|fixed] [--pmc PMC123] [--records DIR] [--no-search] [--json]')
  const opts = {}
  while (args.length) {
    const flag = args.shift()
    if (flag === '--json') opts.json = true
    else if (flag === '--no-search') opts.search = false
    else if (['--measure','--model','--pmc','--records'].includes(flag) && args[0] && !args[0].startsWith('--')) opts[flag.slice(2)] = args.shift()
    else throw Error('Unknown option or missing value: '+flag)
  }
  const result = await checkTable(await readFile(file,'utf8'),{...opts,...(opts.records && {search:false}),...await sources(opts.records)})
  if (opts.json) console.log(JSON.stringify(result,null,2))
  else report(result,opts.records)
  process.exitCode = result.proven ? 1 : 0
} catch (error) {
  console.error(error.message)
  process.exitCode = 2
}
