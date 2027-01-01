// Parsing. Keep the last printed place even when a decimal ends in zero.
const unique = xs => [...new Set(xs)]
const trials = s => unique((s.match(/NCT[ -]?\d{8}(?!\d)/gi) || []).map(x => x.toUpperCase().replace(/[ -]/g, '')))
const fail = message => { throw new Error(message) }

function split(text, sep) {
  const rows = []
  let cells = [], field = '', quoted = false, line = 1, start = 1
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n'
    if (ch === '"') {
      if (quoted && text[i+1] === '"') { field += '"'; i++ }
      else if (quoted || !field.trim()) quoted = !quoted
      else field += ch
    } else if (!quoted && (ch === sep || ch === '\n')) {
      cells.push(field.trim())
      field = ''
      if (ch === '\n') {
        if (cells.length > 1 || cells[0]) rows.push({cells, line: start})
        cells = []
        start = line + 1
      }
    } else field += ch
    if (ch === '\n') line++
  }
  if (quoted) fail(`Line ${start}: unclosed quote`)
  return rows
}

function number(raw, count = false, decimal = '') {
  let s = String(raw).trim().replace(/[−–]/g, '-').replace(/^([+-])\s+/, '$1')
  // Only groups of three are thousands. When both marks occur, the last is decimal.
  if (/^[+-]?\d{1,3}([\s'’]\d{3})+([.,]\d+)?$/.test(s)) s = s.replace(/[\s'’]/g, '')
  for (const [mark, other] of [[',','.'],['.',',']]) {
    const parts = s.split(other)[0].replace(/^[+-]/,'').split(mark)
    if (parts.length > 1 && (count || s.includes(other) || parts.length > 2 || decimal === other)
        && /^[1-9]\d{0,2}$/.test(parts[0]) && parts.slice(1).every(x => /^\d{3}$/.test(x))) {
      s = s.replaceAll(mark, '')
    }
  }
  s = s.replace(',', '.')
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s) || !Number.isFinite(+s)) return null
  return {v:+s, r:0.5 * 10 ** -(s.split('.')[1]?.length || 0)}
}

const rev = ['mean1','sd1','n1','mean2','sd2','n2']
const meta = ['n1','mean1','sd1','n2','mean2','sd2']
function header(cells) {
  const seen = {}
  const names = cells.map(cell => {
    const key = cell.toLowerCase().replace(/[^a-z0-9]/g,'').replace('standarddeviation','sd').replace(/^stud(?:y|ies)orsubgroups?$|^studyid$/,'study')
    const hit = key.match(/^(mean|sd|n|total)(1|2|a|b|e|c|t|exp|experimental|treatment|control|intervention)?$/)
    if (!hit) return key
    const name = hit[1] === 'total' ? 'n' : hit[1]
    seen[name] = (seen[name] || 0) + 1
    return name + (hit[2] ? (/^(2|b|c|control)$/.test(hit[2]) ? 2 : 1) : seen[name])
  })
  if (!names.some(k => /^(mean|sd)\d$/.test(k))) return
  for (const k of rev) if (names.filter(x => x === k).length !== 1) fail('Header needs exactly one ' + k)
  return names
}

// Lines that a copied forest plot has besides the studies: summaries, tests, subgroup titles.
const summary = /^(?:sub-?\s?)?total(?:\s*[(:,].*)?$|^(?:sub-?\s?)?total\s+(?:\(|events|[\d(])|^heterogeneity\b|^tests? for\b/i
const extras = [/\s\d+(?:[.,]\d+)?\s?%\s*$/, /\s[−–-]?\d[\d.,]*\s*[[(][^\])]*[,;][^\])]*[\])]\s*$/, /\snot estimable\s*$/i]
// Text copied from a PDF has only spaces. Take the last six numbers once the weight and the
// printed effect are gone. A minus may stand apart from its number.
function words(line) {
  let s = line.replace(/(^|\s)([−–-])\s+(?=[\d.])/g,'$1$2'), before
  const ids = trials(s)
  if (ids.length) s = s.replace(/\(?NCT[ -]?\d{8}\)?/gi,' ').replace(/\s+/g,' ')
  do { before = s; for (const x of extras) s = s.replace(x,'') } while (s !== before)
  const a = s.trim().split(/\s+/), values = a.slice(-6)
  return {label:[...a.slice(0,-6),...ids].join(' '), values, found:a.filter(x => number(x)).length,
    complete:a.length+ids.length > 6 && values.length === 6 && values.every(x => number(x))}
}
// The order of the six columns, if a header without separators names them.
function spoken(line) {
  const seen = {}, order = []
  for (const [x] of line.toLowerCase().matchAll(/\b(?:mean|sd|total|n)\b/g)) {
    const name = x === 'total' ? 'n' : x
    seen[name] = (seen[name] || 0) + 1
    order.push(name+seen[name])
  }
  const six = order.slice(0,6)
  if (rev.every(k => six.includes(k))) return six
}

export function parseTable(input) {
  const text = input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
  if (!text.trim()) fail('Paste a table first')
  const bare = text.split('\n').map(l => l.replace(/"(?:[^"]|"")*"/g,'').replace(/\[[^\]]*\]/g,''))
  const sep = ['\t',';',','].find(c => bare.some(l => l.split(c).length >= 7))
  const ignored = []
  let lines = split(text, sep || '\n')
  let layout
  for (const l of lines) if (!sep || l.cells.length < 2) {
    const w = words(l.cells[0])
    l.title = w.found < 3
    if (!sep && !w.complete) layout ??= spoken(l.cells[0])
    if (!sep && w.complete) l.cells = [w.label,...w.values]
  }
  // A header may follow a line with the group names.
  const at = lines.slice(0,3).findIndex(l => l.cells.length > 1 && header(l.cells))
  const names = at < 0 ? undefined : header(lines[at].cells)
  lines = lines.slice(at+1).filter(l => {
    const six = names ? l.cells.filter((_,i) => /^(?:mean|sd|n)\d$/.test(names[i])) : l.cells.slice(1).filter(x => !/^NCT/i.test(x)).slice(0,6)
    if (six.length === 6 && six.every(x => number(x))) return true
    const empty = l.cells.length > 1 && !l.cells.some((x,i) => x && i !== Math.max(0,names?.indexOf('study') ?? 0))
    if (!summary.test(l.cells[0]) && !l.title && !empty && !(!sep && spoken(l.cells[0]))) return true
    if (!spoken(l.cells[0])) ignored.push(l.cells[0] || 'line '+l.line)
  })
  if (!lines.length) fail('No study rows')
  // Choose one layout for the whole paste. Prefer unambiguous integers over possible thousands.
  for (const {cells, line} of lines) {
    if (!names && cells.length > 7) {
      for (let i = cells.length - 1; i > 0 && cells.length > 7; i--) {
        if (/^NCT[ -]?\d{8}$/i.test(cells[i])) cells[0] += ' ' + cells.splice(i,1)[0]
      }
    }
    if (!names && cells.length > 7 && /%|\[|^$/.test(cells[7])) cells.length = 7
    if (names) while (cells.length < names.length && !/^(?:mean|sd|n)\d$/.test(names[cells.length])) cells.push('')
    if (cells.length !== (names?.length ?? 7)) fail(`Line ${line}: expected ${names?.length ?? 7} columns, got ${cells.length}`)
  }
  const nums = lines.flatMap(({cells}) => cells.filter((_,i) => names ? /^(sd|mean)\d$/.test(names[i]) : i))
  let decimal = [',','.'].find(c => nums.some(x => x.includes(c) && /^[+−–-]?\d*[.,]\d{1,2}$/.test(x)))
  const grouped = nums.find(x => /^[+−–-]?[1-9]\d{0,2}(?:,\d{3})+$/.test(x))
  if (!decimal && grouped) {
    decimal = nums.some(x => /\d\.\d/.test(x)) ? '.' : nums.some(x => /^[+−–-]?0,\d/.test(x)) ? ',' : ''
    if (!decimal) fail(`Is ${grouped} a thousand or a decimal? Write the numbers without thousands commas`)
  }
  function read({cells,line}, layout) {
    const get = k => cells[layout.indexOf(k)]
    const numeric = (key,count=false) => number(get(key).replace(/\(?NCT[ -]?\d{8}\)?/gi,''),count,decimal)
    const arms = [1,2].map(i => {
      const m = numeric('mean'+i), s = numeric('sd'+i)
      const n = numeric('n'+i,true)?.v
      if (!m) fail(`Line ${line}: invalid mean${i}`)
      if (!(s?.v > 0)) fail(`Line ${line}: sd${i} must be positive`)
      if (!Number.isSafeInteger(n) || n < 2) fail(`Line ${line}: n${i} must be an integer of at least 2`)
      return {mean:m.v, sd:s.v, n, dm:m.r, ds:s.r}
    })
    const all = cells.join(' ')
    const ncts = trials(all)
    const pmid = (get('pmid') || all.match(/PMID\s*:?\s*(\d+)/i)?.[1] || '').replace(/^PMID\s*:?\s*/i,'')
    if (pmid && !/^\d+$/.test(pmid)) fail(`Line ${line}: invalid PMID`)
    if (get('nct') && !ncts.length) fail(`Line ${line}: invalid NCT number`)
    const label = get('study') || get('label') || get('author') || get('trial') || get('id') || ncts[0] || pmid || get('doi')
    if (!label) fail(`Line ${line}: missing study label`)
    return {label, line, ncts, pmid, doi:get('doi') || '', arms}
  }
  const finish = rows => Object.defineProperty(rows,'ignored',{value:ignored})
  if (names) return finish(lines.map(l => read(l,names)))
  const options = (layout ? [layout] : [rev,meta]).map(order => {
    const rows = [], errors = []
    for (const l of lines) {
      try { rows.push(read(l,['study',...order])) } catch (e) { errors.push(e.message) }
    }
    const marked = lines.flatMap(l => order.filter((k,i) => k.startsWith('n') && /[.,]/.test(l.cells[i+1]))).length
    return {rows,errors,marked,size:rows.reduce((s,r) => s + Math.log(r.arms[0].n*r.arms[1].n),0)}
  }).sort((a,b) => b.rows.length-a.rows.length || a.marked-b.marked || b.size-a.size)
  if (options[0].errors.length) fail(options.map(o => o.errors[0]).join(' / '))
  // Whole-number means can pass for group sizes. Decide only if the other order would mean groups below five.
  const tiny = o => o.rows.every(r => r.arms.some(a => a.n < 5))
  if (options[1] && !options[1].errors.length && options[0].marked === options[1].marked && !(tiny(options[1]) && !tiny(options[0]))) {
    fail('Two column orders fit. Add a header line: study, mean, SD, n, mean, SD, n')
  }
  return finish(options[0].rows)
}

// Match values at the coarser printed precision. Signs are evaluated separately.
const eps = 1e-10
const close = (x,y,t) => Math.abs(x-y) <= t + eps
const near = (x,y,t) => y > 0 && close(x,y,t*y)
function halfWidth(low, high) {
  const l = number(low), h = number(high)
  if (l && h && h.v > l.v) return {v:(h.v-l.v)/2, r:(l.r+h.r)/2}
}

function postedArm(m, c, x) {
  const id = x.groupId, mean = number(x.value), spread = number(x.spread)
  if (!id || !mean) return
  const denoms = [...(c.denoms || []), ...(m.denoms || [])]
  const counts = denoms.filter(d => !d.units || /participant|subject|patient|people/i.test(d.units))
  const n = number((counts.length ? counts : denoms).flatMap(d => d.counts || [])
    .find(v => v.groupId === id)?.value, true)?.v
  const label = (m.dispersionType || '').replace(/_/g,' ')
  const kind = /standard error|^se[m]?$/i.test(label) ? 'SE' : /standard deviation|^sd$/i.test(label) ? 'SD' : label
  const level = Number(label.match(/\b\d+(?:\.\d+)?\b/)?.[0] ?? 95)
  const ci = [90,95,99].includes(level) && !/range|quartile|one.sided/i.test(label) ? halfWidth(x.lowerLimit,x.upperLimit) : null
  if (ci) Object.assign(ci,{level,se:ci.v/student(level,n-1),most:ci.v/quantile(level)})
  const root = Math.sqrt(n)
  const se = kind === 'SE' ? spread?.v : kind === 'SD' ? spread?.v/root : ci?.se
  // How far the rounding of the posted number lets the SD move.
  const loose = kind === 'SD' ? spread?.r : kind === 'SE' ? spread?.r*root : ci?.r*ci?.se/ci?.v*root
  return {id, title:m.groups?.find(g => g.id === id)?.title || id, n, kind,
    mean:mean.v, dm:mean.r, spread:spread?.v, ds:spread?.r, ci, se, loose, sd:kind === 'SD' ? spread?.v : se*root}
}

// Two-sided normal quantile for a stated confidence level (Abramowitz and Stegun 26.2.23, error below 0.00045).
function quantile(level) {
  const p = (1+level/100)/2, t = Math.sqrt(-2*Math.log(1-p))
  return t-(2.515517+.802853*t+.010328*t*t)/(1+1.432788*t+.189269*t*t+.001308*t**3)
}
// Student's t for the same level (Abramowitz and Stegun 26.7.5), for intervals of small groups.
function student(level, df) {
  const z = quantile(level)
  if (!(df > 0)) return z
  return z+(z**3+z)/4/df+(5*z**5+16*z**3+3*z)/96/df**2+(3*z**7+19*z**5+17*z**3-15*z)/384/df**3
    +(79*z**9+776*z**7+1482*z**5-1920*z**3-945*z)/92160/df**4
}
// The record can be wrong too. Its own comparisons of groups have a standard error,
// posted directly or as a confidence interval. Ask which reading of the posted spread,
// SE or SD, reproduces it. Adjusted analyses are more precise, so a factor of 1.6 is
// allowed; beyond that the nearer reading wins only if it is nearer by far. The label belongs to the whole outcome, so if these two groups
// were not compared, comparisons among the other groups may speak.
function evidence(m, [a,b], arms, crossover) {
  const widths = [], votes = []
  let supports = false, conflict = false
  const off = (x,y) => Math.abs(Math.log(x/y))
  for (const z of m.analyses || []) {
    if (z.groupIds?.length !== 2 || /ratio|odds|hazard/i.test(z.paramType)) continue
    const [p,q] = z.groupIds.map(id => arms.find(x => x.id === id))
    if (!p || !q || p === q) continue
    const mine = [p,q].every(x => x === a || x === b)
    const d = number(z.paramValue), gap = d ? Math.abs(Math.abs(d.v)-Math.abs(p.mean-q.mean)) : Infinity
    const same = d && close(gap,0,p.dm+q.dm+d.r)
    if (mine && d) same ? supports = true : conflict = true
    const w = halfWidth(z.ciLowerLimit,z.ciUpperLimit), level = parseFloat(z.ciPctValue)
    const interval = w && level >= 50 && level < 100 && !/ONE_SIDED/i.test(z.ciNumSides)
    if (mine && interval && level === 95 && (same || !d)) widths.push(w)
    const se = interval ? w.v/student(level,p.n+q.n-2) : /STANDARD_ERROR/i.test(z.dispersionType) && number(z.dispersionValue)?.v
    const root = x => x.spread/Math.sqrt(x.n), pairs = {SE:Math.hypot(p.spread,q.spread),SD:Math.hypot(root(p),root(q))}
    const own = off(se,pairs[a.kind] ?? Math.hypot(p.se,q.se)), other = a.kind === 'SE' ? off(se,pairs.SD) : a.kind === 'SD' ? off(se,pairs.SE) : Infinity
    // Within-person comparisons are far more precise, so they can confirm a label but not refute it.
    const near = Math.min(own,other), clear = near < Math.log(1.6) || 2*near <= Math.max(own,other)
    if (near < Math.log(4) && !(crossover && other < own)) votes.push({far:+!mine,gap,label:!clear ? 'open' : own <= other ? 'confirmed' : 'doubtful'})
  }
  // These two groups first, then the comparison closest to the posted means.
  const first = votes.sort((x,y) => x.far-y.far || x.gap-y.gap)[0]
  const label = first?.label || (a.kind === 'SE' || a.kind === 'SD' ? 'unconfirmed' : 'interval')
  return {widths, supports, conflict, label, doubtful:label === 'doubtful'}
}

function reading(rows, pair, proof) {
  const both = fn => rows.every((r,i) => fn(r,pair[i]))
  const equals = (r,x,t) => x > 0 && close(r.sd,x,Math.max(r.ds,t))
  if (proof.doubtful) return 'record label doubtful'
  if (pair[0].kind === 'SD') {
    const sameSD = (r,p) => equals(r,p.spread,p.ds)
    if (both(sameSD)) return 'ok'
    if (both((r,p) => !sameSD(r,p) && [p.n,r.n].some(n => equals(r,p.spread/Math.sqrt(n),r.ds)))) return 'SE'
  } else {
    if (both((r,p) => near(r.sd,p.sd,0.15) || close(r.sd,p.sd,r.ds))) return 'ok, converted'
    // Coarse rounding on either side can make a correct SD look like something else.
    if (both((r,p) => close(r.sd,p.sd,0.15*p.sd+r.ds+p.loose))) return 'spread not explained'
    // From an interval, people derive the standard error with 1.96 or with t.
    if (both((r,p) => equals(r,p.se,p.kind === 'SE' ? p.ds : r.ds) ||
      (p.ci && p.kind !== 'SE' && r.sd+r.ds+eps >= p.se && r.sd-r.ds <= p.ci.most+eps))) return 'SE'
  }
  if (rows[0].sd === rows[1].sd && proof.widths.some(w => both(r => equals(r,w.v,w.r)))) return 'CI'
  // A coarsely rounded 90% or 99% half-width can also resemble 1.96 SE.
  if (both((r,p) => p.ci && equals(r,p.ci.v,p.ci.r))) return pair[0].ci.level === 95 ? 'CI' : 'spread not explained'
  // Common normal approximations to an arm's 95% interval run from 1.96 to 2 SE.
  if (both((r,p) => p.se > 0 && r.sd+r.ds+eps >= 1.96*p.se && r.sd-r.ds <= Math.max(2,student(95,p.n-1))*p.se+eps)) return 'CI'
  return 'spread not explained'
}

function candidate(row, pair, m, arms, crossover) {
  const rows = row.arms
  const delta = rows.map((r,i) => Math.abs(Math.abs(r.mean)-Math.abs(pair[i].mean)))
  if (rows.some((r,i) => delta[i] > r.dm+pair[i].dm+eps)) return
  const proof = evidence(m,pair,arms,crossover)
  // If agreement needs both rounding allowances, require an independent difference too.
  const signs = rows.map((r,i) => r.mean*pair[i].mean < 0)
  const aligned = rows.map((r,i) => signs[i] ? -r.mean : r.mean)
  if (rows.some((r,i) => delta[i] > Math.max(r.dm,pair[i].dm)+eps) &&
      !(proof.supports && close(aligned[0]-aligned[1],pair[0].mean-pair[1].mean,rows[0].dm+rows[1].dm))) return
  const gaps = rows.map((r,i) => Number.isSafeInteger(pair[i].n) && pair[i].n >= 2
    ? Math.abs(r.n-pair[i].n)/pair[i].n : 1)
  // Counts of eyes, teeth or lesions are not group sizes.
  const weak = Math.max(...gaps) > 0.35 || Boolean(m.typeUnitsAnalyzed)
  const status = reading(rows,pair,proof)
  const explained = ['ok','ok, converted','SE','CI'].includes(status)
  const single = signs[0] !== signs[1]
  // A zero comparator cannot distinguish a sign convention from a missing sign.
  if (single && pair.some((p,i) => !p.mean || !rows[i].mean)) return
  // Either side can lose a minus. Blame the table only if the record's own comparison agrees with the record.
  const sign = single && (!explained || weak || !proof.supports), swapped = status === 'SE' || status === 'CI'
  // The record compares these groups, but its comparison fits neither reading: a question, not a correction.
  const note = sign && !(swapped && !weak), unsettled = swapped && proof.label === 'open'
  const proven = !note && !weak && !unsettled && explained && pair.every(p => p.sd > 0 && Number.isFinite(p.sd)) && (single || swapped)
  // How many digits agree, in all four numbers. With many outcomes in a record, few digits can agree by chance.
  const shared = (x,t) => Math.max(0,Math.log10(Math.abs(x)/t))
  const digits = rows.reduce((s,r,i) => s+shared(r.mean,Math.max(r.dm,pair[i].dm))
    +shared(r.sd,Math.max(r.ds,status === 'SE' && pair[i].kind === 'SE' ? pair[i].ds : 0)),0)
  const range = p => (status === 'SE' || status === 'CI') && p.loose > 0.1*p.sd ? {range:[p.sd-p.loose,p.sd+p.loose]} : {}
  const corrected = proven ? rows.map((r,i) => ({...r,...range(pair[i]),mean:single && !sign ? aligned[i] : r.mean,
    sd:swapped ? pair[i].sd : r.sd})) : undefined
  return {status:note ? 'check the sign' : status, proven, lost_sign:single && !sign, check_sign:sign, reversed:signs.every(Boolean), weak, pair, corrected, unsettled, record_label:proof.label,
    differenceHalfWidths:proof.widths.map(w => w.v),
    digits, sizes:!weak && Math.max(...gaps) > 0.1,
    // A row that matches one posted outcome is not blamed for resembling another.
    rank:[note ? 4 : status === 'record label doubtful' ? 1 : !explained ? 3 : weak ? 2 : +proven,gaps[0]+gaps[1],+single,delta[0]+delta[1]]}
}

function compareRank(a,b) {
  return a.rank.map((x,i) => x-b.rank[i]).find(d => Math.abs(d)>eps) || 0
}

export function compareRow(row, records) {
  const matches = []
  let posted = false, tried = 0
  for (const {nct,record} of records) {
    const crossover = /crossover/i.test(record.protocolSection?.designModule?.designInfo?.interventionModel)
    for (const m of record.resultsSection?.outcomeMeasuresModule?.outcomeMeasures || []) {
      posted = true
      if (m.paramType && !/mean/i.test(m.paramType)) continue
      if (/geometric|\blog\b/i.test([m.paramType,m.dispersionType].join(' ').replace(/_/g,' ')) || /geometric mean/i.test(m.title)) continue
      for (const c of m.classes || []) for (const k of c.categories || []) {
        const arms = (k.measurements || []).map(x => postedArm(m,c,x)).filter(Boolean)
        for (const a of arms) for (const b of arms) if (a.id !== b.id) {
          tried++
          const hit = candidate(row,[a,b],m,arms,crossover)
          if (hit) matches.push({...hit,nct,outcome:[m.title,c.title,k.title].filter(Boolean).join(' / ')})
        }
      }
    }
  }
  const best = matches.sort(compareRank)[0]
  if (!best) return {proven:false,lost_sign:false,status:posted ? 'no matching outcome' : 'no posted results'}
  const tied = matches.filter(m => !compareRank(best,m))
  const verdicts = unique(tied.map(m => JSON.stringify([m.status,m.lost_sign,m.corrected])))
  if (verdicts.length > 1) return {status:'ambiguous',proven:false,lost_sign:false,alternatives:tied}
  // A hundred times less likely than one chance match in this record, or only a question.
  if (best.proven && best.digits < 2+Math.log10(tried)) {
    return {...best,proven:false,lost_sign:false,chance:true,possible:best.corrected,corrected:undefined,was_sign:best.lost_sign,alternatives:tied.slice(1)}
  }
  return {...best, alternatives:tied.slice(1)}
}

// Only trial numbers, sponsor codes, trial names and publication numbers enter URLs, never values.
const ct = 'https://clinicaltrials.gov/api/v2/studies'
const europe = 'https://www.ebi.ac.uk/europepmc/webservices/rest'
const fold = s => s.normalize('NFKD').toLowerCase().replace(/\p{M}|['’.-]/gu,'').trim()
const plain = s => s.replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&').replace(/&apos;|&#39;/g,"'").trim()

export function references(xml) {
  return [...xml.matchAll(/<ref(?=[\s>])[^>]*>([\s\S]*?)<\/ref>/gi)].map(([,s],i) => {
    const text = plain(s.replace(/<label\b[^>]*>.*?<\/label>/gi,''))
    const surname = s.match(/<surname\b[^>]*>([^<]+)/i)?.[1] || text.match(/[\p{L}'’-]+/u)?.[0]
    const year = s.match(/<year\b[^>]*>\s*(\d{4})/i)?.[1] || text.match(/\b(?:19|20)\d\d/i)?.[0]
    const pmid = s.match(/<pub-id\b[^>]*["']pmid["'][^>]*>\s*(\d+)/i)?.[1] || s.match(/(?:PMID\s*:?\s*|pubmed\/)(\d+)/i)?.[1]
    const doi = s.match(/\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)?.[0].replace(/\.$/,'')
    const no = Number(s.match(/<label\b[^>]*>\D*(\d+)/i)?.[1]) || i+1
    return {surname:fold(plain(surname || '')),year,pmid,doi,no,text}
  })
}

// A trial's own name in the row: SUSTAIN 1, SURPASS-2, (Kestrel).
function trialName(label) {
  const hit = label.match(/\(([A-Z][a-zA-Z]{3,})\)/) || label.match(/(?:^|[\s(])([A-Z][A-Z]{3,}[A-Za-z]*(?:[- ]\d{1,2}(?!\d))?)/)
  return hit?.[1].trim()
}
const sameName = (a,b) => a && b && a.toLowerCase().replace(/[^a-z0-9]/g,'') === b.toLowerCase().replace(/[^a-z0-9]/g,'')
// One letter added, lost or changed.
function oneOff(a,b) {
  if (Math.min(a.length,b.length) < 6 || Math.abs(a.length-b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return a.slice(i+1) === b.slice(i+1) || a.slice(i) === b.slice(i+1) || a.slice(i+1) === b.slice(i)
}
// Which entries of the review's reference list a row may mean, from the surest clue down.
function cited(row, refs) {
  const byDoi = refs.filter(r => row.doi && r.doi && row.doi.toLowerCase() === r.doi.toLowerCase())
  if (byDoi.length) return byDoi
  const number = row.label.match(/\[(\d{1,3})\]/)?.[1]
  if (number) return refs.filter(r => r.no === +number).slice(0,1)
  const [prefix,year] = row.label.split(/(?<!\d)((?:19|20)\d\d)(?!\d)/)
  const name = fold(prefix).replace(/^(?:\p{L}{1,2}\s+)+(?=\p{L}{3})/u,'')
  const starts = r => r.surname && (name === r.surname || name.startsWith(r.surname+' ') || name.startsWith(r.surname+','))
  // Online and print years differ. Without a year, every entry by that author stays possible.
  for (const same of [starts,r => oneOff(name.split(/[\s,(]/)[0],r.surname)]) {
    const mine = refs.filter(same)
    if (!year && mine.length) return mine.slice(0,4)
    for (const gap of [0,1,2]) {
      const near = mine.filter(r => Math.abs(r.year-year) === gap)
      if (near.length) return near.slice(0,4)
    }
  }
  const own = trialName(row.label)
  if (!own) return []
  const words = new RegExp('(?<![\\w])'+own.replace(/[- ]/g,'[- ]?')+'(?![\\w]|[- ]\\d)','i')
  return refs.filter(r => words.test(r.text)).slice(0,4)
}

function lookup({fetchJson,fetchText,pmc,search = true,pause = ms => new Promise(done => setTimeout(done,ms)),retries = 4}) {
  const cache = new Map()
  async function request(url, read, validate) {
    for (let i = 0; ; i++) {
      try {
        const data = await read(url)
        if (validate(data)) return data
      } catch { /* Report an unavailable service separately from an empty result. */ }
      if (i >= retries) return null
      await pause(250 * 2**i)
    }
  }
  return async row => {
    const failed = []
    async function get(url, validate, read = fetchJson) {
      if (!cache.has(url)) cache.set(url,request(url,read,validate))
      const data = await cache.get(url)
      if (!data) failed.push(url.startsWith(ct) ? 'ClinicalTrials.gov' : 'Europe PMC')
      return data
    }
    let ids = row.ncts, pmids = row.pmid ? [row.pmid] : []
    if (!ids.length && !pmids.length && pmc) {
      const xml = await get(`${europe}/${pmc}/fullTextXML`,x => typeof x === 'string' && /<article\b|<ref[- >]/i.test(x),fetchText)
      for (const ref of cited(row,references(xml || ''))) {
        if (ref.pmid) pmids.push(ref.pmid)
        else if (ref.doi) {
          const data = await get(europe+'/search?query='+encodeURIComponent('DOI:"'+ref.doi+'"')+'&format=json',
            d => Array.isArray(d.resultList?.result))
          for (const x of data?.resultList.result || []) {
            const id = x.pmid || (x.source === 'MED' && x.id)
            if (/^\d+$/.test(id)) pmids.push(id)
          }
        }
      }
    }
    if (!ids.length) for (const pmid of unique(pmids)) {
      const data = await get(ct+'?format=json&fields=NCTId&pageSize=20&filter.advanced='+encodeURIComponent('AREA[ReferencePMID]'+pmid),
        d => Array.isArray(d.studies))
      ids = unique(ids.concat((data?.studies || []).flatMap(d => trials(d.protocolSection?.identificationModule?.nctId || ''))))
    }
    // The registry does not list the paper. The paper's abstract often names the trial.
    if (!ids.length) for (const pmid of unique(pmids)) {
      const data = await get(europe+'/search?query='+encodeURIComponent('EXT_ID:'+pmid+' AND SRC:MED')+'&format=json&resultType=core',
        d => Array.isArray(d.resultList?.result))
      ids = unique(ids.concat(trials(JSON.stringify(data?.resultList.result[0]?.abstractText || ''))))
    }
    // Last, ask the registry for a sponsor's protocol code or the trial's name.
    let searched = false
    if (!ids.length && search) {
      const code = row.label.match(/\b(?:[A-Z]{1,4}\d{5,}|[A-Z]{1,4}\d{0,3}-\d{2,}[A-Z0-9-]*)\b/)?.[0], own = trialName(row.label)
      const ask = code ? 'query.id='+code : own && 'filter.advanced='+encodeURIComponent('AREA[Acronym]"'+own+'"')
      const data = ask && await get(ct+'?format=json&fields=NCTId,Acronym&pageSize=20&'+ask,d => Array.isArray(d.studies))
      const found = (data?.studies || []).map(d => d.protocolSection.identificationModule).filter(m => code || sameName(m.acronym,own))
      ids = unique(found.map(m => m.nctId)).slice(0,4)
      searched = ids.length > 0
    }
    const records = []
    for (const nct of ids) {
      const record = await get(`${ct}/${nct}?format=json`,d => d && typeof d === 'object' &&
        (d.protocolSection?.identificationModule?.nctId ?? nct) === nct)
      if (record) records.push({nct,record})
    }
    const match = compareRow(row,records)
    if (!ids.length) match.status = pmids.length ? 'no linked trial' : 'no trial number given'
    if (failed.length) {
      match.status = 'could not reach'
      match.services = unique(failed)
      match.proven = match.lost_sign = false
      delete match.corrected
    }
    return {...row,ncts:ids,...match,...(searched && {searched})}
  }
}

// Format only at presentation time. Retain the first nonzero digit for tiny estimates.
const decimals = new Intl.NumberFormat('en',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:2})
export function formatResult(x) {
  return x && Math.abs(x) < .005 ? x.toPrecision(1) : decimals.format(x || 0)
}

// Inverse-variance estimates. The input group sizes stay fixed in every scenario.
function interval(value, variance) {
  const se = Math.sqrt(variance)
  if (!Number.isFinite(value) || !(se > 0) || !Number.isFinite(1/variance) || !Number.isFinite(se)) fail('Values outside numeric range')
  return {value,se,low:value-1.96*se,high:value+1.96*se}
}
export function effect([a,b], measure) {
  const diff = a.mean-b.mean, N = a.n+b.n
  if (measure === 'MD') return interval(diff,a.sd**2/a.n+b.sd**2/b.n)
  const sp = Math.sqrt(((a.n-1)*a.sd**2+(b.n-1)*b.sd**2)/(N-2))
  const g = (1-3/(4*N-9))*diff/sp
  return interval(g,N/(a.n*b.n)+g*g/(2*(N-3.94)))
}
const sum = (xs,fn) => xs.reduce((s,x) => s+fn(x),0)
export function pool(effects, model) {
  if (effects.length < 2) return null
  let tau2 = 0
  const weight = e => 1/(e.se**2+tau2)
  const average = () => sum(effects,e => weight(e)*e.value)/sum(effects,weight)
  if (model === 'random') {
    const fixed = average()
    const q = sum(effects,e => weight(e)*(e.value-fixed)**2)
    const c = sum(effects,weight)-sum(effects,e => weight(e)**2)/sum(effects,weight)
    tau2 = Math.max(0,(q-effects.length+1)/c)
  }
  return {...interval(average(),1/sum(effects,weight)),tau2}
}

function hint(row,rows) {
  const others = rows.filter(r => r !== row).flatMap(r => r.arms.map(a => a.sd)).sort((a,b) => a-b)
  const mid = others.length/2, median = (others[mid-1]+others[mid])/2
  return row.arms.map(({sd,n}) => sd < median/4 && nearFactor(sd*Math.sqrt(n),median))
}
const nearFactor = (x,y) => x >= y/2 && x <= 2*y
const significant = e => e.low > 0 || e.high < 0
// Rows without a correction that still need a person's eye.
export const open = r => Boolean(!r.proven && (r.chance || r.unsettled || r.check_sign || r.weak || r.hint ||
  ['spread not explained','record label doubtful','ambiguous'].includes(r.status)))
// A review may count improvement as positive. The other rows show which way this table points.
function orient(rows) {
  const sure = rows.filter(r => r.pair && !r.lost_sign && !r.check_sign && /^(?:ok|SE|CI)/.test(r.status) && r.arms.some(a => a.mean))
  const turned = sure.filter(r => r.reversed).length, balance = 2*turned-sure.length
  for (const r of rows) if (r.lost_sign) {
    if (balance > 0) for (const a of r.corrected) a.mean *= -1
    if (balance) continue
    Object.assign(r,{lost_sign:false,check_sign:true})
    if (r.status === 'SE' || r.status === 'CI') r.corrected.forEach((a,i) => a.mean = r.arms[i].mean)
    else { Object.assign(r,{status:'check the sign',proven:false}); delete r.corrected }
  }
}
export async function checkTable(input,options = {}) {
  const {measure='MD',model='random'} = options
  const pmc = (options.pmc || '').trim().toUpperCase()
  if (pmc && !/^PMC\d+$/.test(pmc)) fail('Expected a review number like PMC123')
  if (!['MD','SMD'].includes(measure) || !['random','fixed'].includes(model)) fail('Choose MD or SMD and random or fixed')
  const find = lookup({...options,pmc})
  const parsed = parseTable(input), rows = []
  options.onStart?.(parsed)
  let next = 0, done = 0
  async function work() {
    while (next < parsed.length) {
      const i = next++
      rows[i] = await find(parsed[i])
      options.onRow?.(++done,parsed.length)
    }
  }
  await Promise.all([work(),work(),work(),work()])
  // Few agreeing digits count when the other rows say the same: this SD is several times too small.
  if (measure === 'MD') for (const row of rows) if (row.chance && hint(row,rows).every(Boolean)) {
    Object.assign(row,{proven:true,chance:false,lost_sign:row.was_sign,corrected:row.possible})
  }
  orient(rows)
  for (const row of rows) {
    row.entered = effect(row.arms,measure)
    row.after = effect(row.corrected || row.arms,measure)
    if (measure === 'MD' && !row.pair && !row.alternatives) {
      const arms = hint(row,rows)
      if (arms.some(Boolean)) {
        row.hint = 'looks too small'
        row.hintedArms = arms
        row.hypothetical = effect(row.arms.map((a,i) => arms[i] ? {...a,sd:a.sd*Math.sqrt(a.n)} : a),measure)
      }
    }
  }
  const entered = pool(rows.map(r => r.entered),model), corrected = pool(rows.map(r => r.after),model)
  const hinted = rows.some(r => r.hint) ? pool(rows.map(r => r.hypothetical || r.after),model) : null
  return {measure,model,rows,ignored:parsed.ignored,proven:rows.filter(r => r.proven).length,entered,corrected,hinted,
    directionSame:entered && Math.sign(entered.value) === Math.sign(corrected.value),
    significanceSame:entered && significant(entered) === significant(corrected)}
}
