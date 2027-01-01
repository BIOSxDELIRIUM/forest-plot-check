import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {checkTable,parseTable,compareRow,effect,pool,formatResult} from './core.mjs'

const read = path => readFileSync(new URL(path,import.meta.url),'utf8')
const records = 'examples/records'
const record = id => JSON.parse(read(records+'/'+id+'.json'))
const fetchJson = url => record(url.match(/NCT\d{8}/)[0])
const cli = (...args) => spawnSync(process.execPath,['check.mjs',...args,'--records',records],{encoding:'utf8'})
const near = (x,y) => assert.ok(Math.abs(x-y)<1e-8,`${x} != ${y}`)
const about = (x,y) => assert.ok(Math.abs(x/y-1)<1e-3,`${x} != ${y}`)
// 95% points of Student's t, from scipy.
const t95 = {13:2.160369,79:1.990450,80:1.990063,99:1.984217}
const row = s => parseTable(s)[0]

for (const {file,measure,model,expect,printed} of JSON.parse(read('examples/expected.json'))) {
  test(file+' — rows, printed pool and offline CLI',async () => {
    const path = 'examples/'+file
    const r = await checkTable(read(path),{measure,model,fetchJson})
    const got = r.rows.map(({nct,status,lost_sign,check_sign,proven},i) => proven && {row:i+1,nct,status,lost_sign,...(check_sign && {check_sign})}).filter(Boolean)
    assert.deepEqual(got,expect)
    assert.deepEqual(r.rows.map(x=>x.label),parseTable(read(path)).map(x=>x.label))
    assert.deepEqual([r.entered.value,r.entered.low,r.entered.high].map(x=>+x.toFixed(2)),printed)
    for (const x of r.rows.filter(x=>x.proven)) x.pair.forEach((arm,i)=>{
      // An interval of a large group converts with about 1.96, of a small one with Student's t.
      if (arm.spread != null) near(x.corrected[i].sd,arm.spread*Math.sqrt(arm.n))
      else assert.ok(x.corrected[i].sd <= arm.ci.v/1.96*Math.sqrt(arm.n) && x.corrected[i].sd > arm.ci.v/2.02*Math.sqrt(arm.n))
      // A sign that only the table or only the record can have lost stays as entered.
      assert.equal(Math.sign(x.corrected[i].mean),Math.sign((x.check_sign ? x.arms[i] : arm).mean))
    })
    const run = cli(path,'--measure',measure,'--model',model,'--json')
    assert.equal(run.status,1,run.stderr)
    assert.deepEqual(JSON.parse(run.stdout),JSON.parse(JSON.stringify(r)))
  })
}

test('headerless RevMan and R, decimal commas, grouping and minus signs',()=>{
  const a = row('Li et al. 2019;−1,20;2,30;1 234;–0,4;1,4;2.345')
  const b = row('Li et al. 2019\t1,234\t-1.20\t2.30\t2\u202f345\t-0.4\t1.4')
  assert.deepEqual(a,b)
  assert.equal(a.arms[0].dm,.005)
  assert.equal(a.arms[1].n,2345)
  assert.equal(row('Lee 2020 10 -1.2 0.5 20 1 0.4').arms[1].n,20)
  assert.equal(parseTable('A,2,2,3,4,5,6\nB,10,-1.2,4,20,1,0.2')[0].arms[1].n,4)
  assert.equal(row('Trial,1.234,0.567,90,1.234,0.567,80').arms[0].n,90)
  assert.equal(row('Trial,90,1.234,1.567,80,1.234,1.567').arms[1].n,80)
})
test('tables copied whole from RevMan or a PDF, with weights, totals and subgroup titles',()=>{
  const head = 'Study or Subgroup\tMean\tSD\tTotal\tMean\tSD\tTotal\tWeight\tIV, Random, 95% CI\n'
  const study = 'Lee 2019\t-5.1\t1.2\t30\t-4.0\t1.1\t31\t12.3%\t-1.10 [-1.68, -0.52]\n'
  const end = 'Subtotal (95% CI)\t\t\t30\t\t\t31\t100.0%\t-1.10 [-1.68, -0.52]\nHeterogeneity: Tau² = 0.00; I² = 0%\nTest for overall effect: Z = 3.7 (P = 0.0002)\n'
  const arms = row('Lee 2019\t-5.1\t1.2\t30\t-4.0\t1.1\t31').arms
  const groups = '\tExperimental\t\t\tControl\t\t\t\tMean Difference\n1.1.1 Low dose\n'
  for (const text of [head+study+end,groups.split('\n')[0]+'\n'+head+'1.1.1 Low dose\n'+study+end,study+end,'1.1.1 Low dose\n'+study]) {
    for (const t of [text,text.replaceAll('\t',' ')]) {
      const r = parseTable(t)
      assert.deepEqual(r.map(x=>[x.label,x.arms]),[['Lee 2019',arms]])
      assert.ok(r.ignored.length)
    }
  }
  assert.equal(row('Total Knee 2019\t5.1\t1.2\t30\t4.0\t1.1\t31').label,'Total Knee 2019')
  assert.throws(()=>parseTable(end),/No study rows/)
  assert.throws(()=>parseTable('Lee 2019 5.1 1.2 30\nKim 2020 1 2 30 2 2 30'),/Line 1/)
})
test('header order, quoted fields, duplicate names, extra IDs and ignored events',()=>{
  const x = row('study,events,n2,sd2,mean2,n1,sd1,mean1\n"Lee, ""L"" NCT12345678",7,98,3,-1,99,"1,225.4",2.1')
  assert.equal(x.label,'Lee, "L" NCT12345678')
  assert.equal(x.arms[0].sd,1225.4)
  assert.deepEqual(x.ncts,['NCT12345678'])
  const y = row('trial;mean;sd;n;mean;sd;n\nNCT12345678;2;1;99;3;2;98')
  assert.deepEqual(y.ncts,row('Study,2,1,99,3,2,98,NCT12345678').ncts)
})
test('reject malformed rows and invalid options with diagnostics',async()=>{
  for (const text of ['','a,1,-1,20,1,2,30','a,1,2,2.5,3,4,1','a,1,broken,3,4,5,6','"a,1,2,3,4,5,6',
    'study,mean,sd,n,mean,sd,n\na,1,2,30,1,3,25\nb,1,2,3']) assert.throws(()=>parseTable(text),/Line |Paste/)
  await assert.rejects(checkTable('a,1,2,10,2,3,12',{pmc:'x?'}),/PMC/)
  assert.equal(cli('examples/example_planted.csv','--model','bad').status,2)
  assert.equal(cli('README.md').status,2)
})

const ids = ['A','B']
function fixture(kind='Standard Error',values=['-1.234','0.321'],spreads=['0.125','0.215'],sizes=[100,80],analyses=[]) {
  const measurements = ids.map((groupId,i)=>({groupId,value:values[i],spread:spreads[i]}))
  const denoms = [{units:'Participants',counts:ids.map((groupId,i)=>({groupId,value:sizes[i]}))}]
  return {title:'Score',paramType:'MEAN',dispersionType:kind,groups:ids.map(id=>({id,title:'Group '+id})),
    classes:[{denoms,categories:[{measurements}]}],analyses}
}
const wrap = (...outcomeMeasures) => ({resultsSection:{outcomeMeasuresModule:{outcomeMeasures}}})
const named = s => row('study,mean,sd,n,mean,sd,n\nStudy,'+s)
const match = (s,...ms) => compareRow(named(s),[{record:wrap(...ms),nct:'NCT12345678'}])
const base = '-1.23,0.125,100,0.32,0.215,80'
test('real SD record and planted copying errors, including one bad arm',()=>{
  const rec = record('NCT01709513')
  const m = rec.resultsSection.outcomeMeasuresModule.outcomeMeasures.find(x=>x.dispersionType==='Standard Deviation')
  const arms = m.classes[0].categories[0].measurements.slice(0,2).map(x=>{
    const n = +m.denoms[0].counts.find(c=>c.groupId===x.groupId).value
    return [x.value,x.spread,n]
  })
  const check = () => compareRow(row('Study,'+arms.flat().join(',')),[{record:rec}])
  assert.equal(check().status,'ok')
  assert.equal(check().proven,false)
  const file = '.test-clean-'+process.pid+'.csv'
  writeFileSync(file,'NCT01709513,'+arms.flat().join(','),{flag:'wx'})
  try {
    const run = cli(file)
    assert.equal(run.status,0,run.stderr)
    assert.match(run.stdout,/0 of 1 rows/)
  } finally { unlinkSync(file) }
  for (const a of arms) {
    a[1] = (+a[1]/Math.sqrt(a[2])).toFixed(4)
    assert.notEqual(check().status,'ok')
  }
})
test('one and two decimals, reversed arms and record precision',()=>{
  const m = fixture()
  assert.equal(match('0.3,0.2,80,-1.2,0.1,100',m).status,'SE')
  assert.equal(match('-1.23,0.13,100,0.32,0.22,80',m).status,'SE')
  assert.equal(match(base,fixture('SE',['-1.2','0.3'])).status,'SE')
  assert.equal(match('-1.25,0.125,100,0.32,0.215,80',m).proven,false)
  assert.equal(match('-1.23,0.125,100,0.32,0.30,80',m).status,'spread not explained')
})
test('15% conversion, closer group sizes, 35% limit, missing n and ambiguity',()=>{
  const m = fixture(), sd = fixture('SD')
  assert.equal(match('-1.23,1.4375,100,0.32,1.92,80',m).status,'ok, converted')
  assert.equal(match('-1.23,1.44,100,0.32,1.92,80',m).proven,false)
  assert.equal(match(base.replace('100','135'),m).proven,true)
  assert.equal(match(base.replace('100','136'),m).proven,false)
  assert.equal(match(base,fixture('SE',undefined,undefined,[99,80]),sd).status,'ok')
  // A row that matches one posted outcome is not blamed for resembling another.
  assert.equal(match(base,m,sd).status,'ok')
  const tie = match(base,m,fixture('SE',undefined,['0.125','0.2151']))
  assert.equal(tie.status,'ambiguous')
  assert.equal(tie.alternatives.length,2)
  assert.equal(tie.proven,false)
  delete m.classes[0].denoms
  assert.equal(match(base,m).proven,false)
})
test('single sign needs support, double reversal preserves direction',()=>{
  const s = '1.23,0.125,100,0.32,0.215,80'
  const own = [{groupIds:ids,paramValue:'-1.555'}]
  const unsure = match(s,fixture('SD'))
  assert.deepEqual([unsure.status,unsure.lost_sign,unsure.proven],['check the sign',false,false])
  const spreadOnly = match(s,fixture('SE'))
  assert.deepEqual([spreadOnly.status,spreadOnly.lost_sign,spreadOnly.check_sign,spreadOnly.corrected[0].mean],['SE',false,true,1.23])
  const a = match(s,fixture('SD',undefined,undefined,undefined,own))
  assert.equal(a.lost_sign,true)
  assert.equal(a.corrected[0].mean,-1.23)
  assert.equal(match(s,fixture('SD',undefined,undefined,undefined,[{groupIds:ids,paramValue:'0.91'}])).proven,false)
  const b = match(s.replace('0.32','-0.32'),fixture('SD'))
  assert.equal(b.lost_sign,false)
  assert.equal(b.proven,false)
  assert.equal(match('1.23,0.125,100,0,0.215,80',fixture('SD',['-1.234','0'])).proven,false)
})
test('an exact conversion wins over a possible coarse SE match',()=>{
  const m = fixture('SE',undefined,['0.05','0.05'],[4,4])
  const r = match('-1.23,0.1,4,0.32,0.1,4',m)
  assert.equal(r.status,'ok, converted')
  assert.equal(r.proven,false)
})
test('a correction can change both direction and significance',async()=>{
  // After correction the first contribution is -1.55/(0.125²+0.215²) ≈ -25, the second +30.
  const result = await checkTable('NCT12345678,'+base+'\nOther,3,1,20,0,1,20',{
    model:'fixed',fetchJson:()=>wrap(fixture())
  })
  assert.ok(result.entered.high < 0 && result.corrected.value > 0 && result.corrected.low < 0)
  assert.equal(result.directionSame,false)
  assert.equal(result.significanceSame,false)
})
test('posted difference flags a doubtful label, and only for its own groups',()=>{
  const analysis = {groupIds:ids,paramValue:'1.555',ciPctValue:'95',ciLowerLimit:'1.067',ciUpperLimit:'2.043'}
  const sd = fixture('SD',undefined,undefined,undefined,[analysis])
  assert.equal(match(base,sd).status,'record label doubtful')
  assert.equal(match(base,sd).proven,false)
  analysis.groupIds = ['A','C']
  assert.equal(match(base,sd).status,'ok')
  const real = record('NCT02146430')
  const result = compareRow(row('Study,-13.20,1.173,318,-16.60,1.166,317'),[{record:real}])
  assert.equal(result.status,'record label doubtful')
})
test('a wrong record never turns into a finding against the table',()=>{
  // The record says SE, but its own comparison only fits if the numbers are SDs: 1.645 * hypot(1.25/10, 2.15/√80) = 0.446.
  const own = {groupIds:ids,paramValue:'-1.555',ciPctValue:'90',ciLowerLimit:'-2.001',ciUpperLimit:'-1.109'}
  const wrong = z => fixture('SE',undefined,['1.25','2.15'],undefined,[{...own,...z}])
  const s = '-1.23,1.25,100,0.32,2.15,80'
  assert.equal(match(s,wrong()).status,'record label doubtful')
  assert.equal(match(s,wrong({paramValue:'-1.1',ciLowerLimit:'-1.5',ciUpperLimit:'-0.7'})).status,'record label doubtful')
  assert.equal(match(s,wrong({groupIds:['A','C']})).record_label,'unconfirmed')
  const right = fixture('SE',undefined,undefined,undefined,[{...own,ciLowerLimit:'-1.964',ciUpperLimit:'-1.146'}])
  assert.deepEqual([match(base,right).status,match(base,right).record_label],['SE','confirmed'])
  // No interval, only the standard error of the difference: hypot(0.125, 0.215) = 0.249.
  const direct = v => fixture('SE',undefined,undefined,undefined,[{groupIds:ids,paramValue:'-1.555',dispersionType:'STANDARD_ERROR_OF_MEAN',dispersionValue:v}])
  assert.equal(match(base,direct('0.25')).record_label,'confirmed')
  assert.equal(match(base,direct('0.027')).status,'record label doubtful')
  // These two groups were not compared, but each was compared with a third one.
  const third = fixture('SE',undefined,undefined,undefined,[{groupIds:['A','C'],paramValue:'-2.2',ciPctValue:'95',ciLowerLimit:'-2.7',ciUpperLimit:'-1.7'}])
  third.classes[0].categories[0].measurements.push({groupId:'C',value:'0.966',spread:'0.220'})
  third.classes[0].denoms[0].counts.push({groupId:'C',value:90})
  assert.deepEqual([match(base,third).status,match(base,third).record_label],['SE','confirmed'])
  // The record lost the minus: its own difference agrees with the table.
  const lost = fixture('SD',['1.234','0.321'],undefined,undefined,[{groupIds:ids,paramValue:'-1.555'}])
  const r = match(base,lost)
  assert.deepEqual([r.lost_sign,r.proven],[false,false])
})
test('coarse rounding, small groups, geometric means and counts of eyes blame nobody',()=>{
  const own = (low,high) => [{groupIds:ids,ciPctValue:'95',ciLowerLimit:low,ciUpperLimit:high,paramValue:'-0.16'}]
  const bone = fixture('SE',['1.12','1.28'],['0.026','0.024'],[30,30],own('-0.23','-0.09'))
  assert.deepEqual([match('1.1,0.1,30,1.3,0.1,30',bone).status,match('1.1,0.1,30,1.3,0.1,30',bone).proven],['ok, converted',false])
  // Six per group: the 95% interval uses t = 2.571, so the SD is 3.0 and not 3.9.
  const six = fixture('95% Confidence Interval',['10','14'],['',''],[6,6])
  six.classes[0].categories[0].measurements.forEach((x,i)=>{x.lowerLimit = (+x.value-3.148).toFixed(3); x.upperLimit = (+x.value+3.148).toFixed(3)})
  assert.equal(match('10,3,6,14,3,6',six).status,'ok, converted')
  const swapped = match('10,1.22,6,14,1.22,6',six)
  assert.deepEqual([swapped.status,swapped.record_label],['SE','interval'])
  about(swapped.corrected[0].sd,3)
  assert.equal(match(base,{...fixture(),paramType:'GEOMETRIC_MEAN'}).status,'no matching outcome')
  assert.equal(match(base,{...fixture(),typeUnitsAnalyzed:'Eyes'}).proven,false)
  // A standard error posted as 0.1 may be anything from 0.05 to 0.15.
  const loose = match('6,0.1,3151,0.3,0.1,3148',fixture('SE',['6','0.3'],['0.1','0.1'],[3197,3210]))
  assert.deepEqual(loose.corrected[0].range.map(x=>+x.toFixed(2)),[2.83,8.48])
  assert.equal(match(base.replace(',80',',98'),fixture()).sizes,true)
})
test('few agreeing digits are a question, unless the neighbours say the same',async()=>{
  // One true match hidden among 30 outcomes of one record.
  const many = [fixture('SE',['-0.4','-0.5'],['0.2','0.2'],[102,106]),...Array.from({length:30},(_,i)=>fixture('SE',[String(20+i),String(50+i)]))]
  const r = match('-0.4,0.2,102,-0.5,0.2,106',...many)
  assert.deepEqual([r.status,r.proven,r.chance,r.corrected],['SE',false,true,undefined])
  const table = tail => checkTable('study,mean,sd,n,mean,sd,n\nNCT12345678,-0.4,0.2,102,-0.5,0.2,106\n'+tail,{fetchJson:()=>wrap(...many)})
  assert.equal((await table('B,1,2.1,100,2,1.9,100\nC,1,2.0,100,2,2.2,100')).proven,1)
  assert.equal((await table('B,1,0.3,100,2,0.2,100\nC,1,0.2,100,2,0.3,100')).proven,0)
})
test('a crossover comparison cannot refute a label',()=>{
  const m = fixture('SE',['122','128'],['2.89','2.89'],[12,12],[{groupIds:ids,paramValue:'-6',ciPctValue:'95',ciLowerLimit:'-8.84',ciUpperLimit:'-3.16'}])
  const seen = interventionModel => compareRow(named('122,2.89,12,128,2.89,12'),[{nct:'NCT12345678',record:{...wrap(m),protocolSection:{designModule:{designInfo:{interventionModel}}}}}]).status
  assert.equal(seen('PARALLEL'),'record label doubtful')
  assert.equal(seen('CROSSOVER'),'SE')
})
test('the other rows decide which way a lost minus is put back',async()=>{
  const list = {NCT11111111:['-1.234','0.321'],NCT22222222:['-5.1','1.2']}
  const fetchJson = url => { const v = list[url.match(/NCT\d{8}/)[0]]; return wrap(fixture('SD',v,undefined,undefined,[{groupIds:ids,paramValue:(v[0]-v[1]).toFixed(3)}])) }
  const run = (first,second) => checkTable('NCT11111111,'+first+'\nNCT22222222,'+second,{fetchJson})
  const turned = await run('1.23,0.125,100,-0.32,0.215,80','5.1,0.125,100,1.2,0.215,80')
  assert.deepEqual([turned.rows[1].lost_sign,...turned.rows[1].corrected.map(a=>a.mean)],[true,5.1,-1.2])
  const straight = await run('-1.23,0.125,100,0.32,0.215,80','5.1,0.125,100,1.2,0.215,80')
  assert.deepEqual(straight.rows[1].corrected.map(a=>a.mean),[-5.1,1.2])
  const alone = await checkTable('NCT22222222,5.1,0.125,100,1.2,0.215,80',{fetchJson})
  assert.deepEqual([alone.rows[0].status,alone.proven],['check the sign',0])
})
test('no silent change of numbers, columns or rows in pasted text',()=>{
  const read = s => parseTable(s).map(r=>[r.label,...r.arms.flatMap(a=>[a.mean,a.sd,a.n])])
  const head = 'Study or Subgroup Mean SD Total Mean SD Total Weight IV, Random, 95% CI\n'
  assert.deepEqual(read(head+'Lee 2019 NCT00000012 − 5.1 6.0 50 − 1.2 6.2 50 100.0%'),[['Lee 2019 NCT00000012',-5.1,6,50,-1.2,6.2,50]])
  const whole = 'Lee 2019 142 15.2 48 149 16.1 50 52.1%\nKim 2020 138 14.0 35 141 13.5 36 47.9%'
  assert.deepEqual(read(head+whole)[0],['Lee 2019',142,15.2,48,149,16.1,50])
  assert.throws(()=>parseTable(whole),/Two column orders/)
  assert.deepEqual(read('Study Total Mean SD Total Mean SD\nLee 2019 48 142 15.2 50 149 16.1')[0],['Lee 2019',142,15.2,48,149,16.1,50])
  assert.throws(()=>parseTable('study\tmean\tsd\tn\tmean\tsd\tn\nA\t7,532\t2,841\t40\t6,120\t2,500\t42'),/thousand or a decimal/)
  assert.deepEqual(read('Bissonnette 2016 (Tofacitinib 2% BID) -81.7 36.79 34 -29.9 35.97 31 5.0%')[0].slice(0,2),['Bissonnette 2016 (Tofacitinib 2% BID)',-81.7])
  assert.deepEqual(read('Bissonnette 2016 (Tofacitinib 2% BID) -81.7 36.79 34 -29.9 35.97 31')[0][1],-81.7)
  assert.deepEqual(read('NCT00360243 1.6 3.5 291 1.6 4.3 325 5.0%'),[['NCT00360243',1.6,3.5,291,1.6,4.3,325]])
  for (const name of ['Total, 2018','Total 2017 (pilot)','Test for Life 2016']) {
    assert.equal(read('study;mean;sd;n;mean;sd;n\n'+name+';1.1;2;30;3;4;50')[0][0],name)
  }
})
test('arm CI half-width uses limits; wrong confidence level gives no finding',()=>{
  const m = fixture('95% Confidence Interval')
  for (const a of m.classes[0].categories[0].measurements) {
    delete a.spread
    a.lowerLimit = (+a.value-.2).toFixed(3)
    a.upperLimit = (+a.value+.2).toFixed(3)
  }
  const s = '-1.23,0.2,100,0.32,0.2,80'
  about(match(s,m).corrected[0].sd,2/t95[99])
  m.dispersionType='90% Confidence Interval'
  assert.equal(match(s,m).proven,false)
})
test('MD hints only, separate scenario, fixed effects and no single-row pool',async()=>{
  const paste = 'A,0,1,100,2,1,100\nB,3,10,100,1,10,100\nC,4,10,100,2,10,100'
  const r = await checkTable(paste,{model:'fixed'})
  assert.equal(r.rows[0].hint,'looks too small')
  assert.equal(r.proven,0)
  assert.deepEqual(r.corrected,r.entered)
  near(r.hinted.value,2/3)
  assert.equal((await checkTable(paste,{measure:'SMD'})).hinted,null)
  assert.equal((await checkTable(paste.split('\n')[0])).entered,null)
  near(effect(row('Study,1,2,4,2,3,9').arms,'MD').se,Math.SQRT2)
  near(pool([{value:0,se:1},{value:4,se:1}],'random').tau2,7)
})
test('PMC bibliography, DOI, PMID, all linked trials, retry and cache',async()=>{
  const urls = [], ids = ['NCT11111111','NCT22222222']
  const table = 'study,pmid,mean1,sd1,n1,mean2,sd2,n2\nJ. Smith et al. 2020b,,'+base+'\nOther,123,'+base
  const r = await checkTable(table,{
    pmc:'PMC123',pause:async()=>{},
    fetchText:url=>{
      urls.push(url)
      if (urls.length===1) throw Error('offline')
      return '<article><ref id="one"><surname>Smith</surname><year>2020</year><pub-id pub-id-type="doi">10.1111/abc</pub-id></ref></article>'
    },
    fetchJson:url=>{
      urls.push(url)
      if (url.includes('query=')) return {resultList:{result:[{pmid:'123'}]}}
      if (url.includes('filter.advanced=')) return {studies:ids.map(nctId=>({protocolSection:{identificationModule:{nctId}}}))}
      return url.includes(ids[1]) ? wrap(fixture()) : wrap()
    }
  })
  assert.equal(urls.length,6)
  const asked = key => urls.map(u=>new URL(u).searchParams.get(key)).filter(Boolean)
  assert.deepEqual(asked('query'),['DOI:"10.1111/abc"'])
  assert.deepEqual(asked('filter.advanced'),['AREA[ReferencePMID]123'])
  assert.deepEqual(r.rows.map(x=>x.nct),[ids[1],ids[1]])
})
test('a row finds its trial by reference number, near year, abstract, protocol code or trial name',async()=>{
  const list = [['Alpha',2019,'11'],['Betancourt',2018,'12'],['Gamma',2020,'13']].map(([name,year,pmid],i)=>
    '<ref><label>'+(i+20)+'.</label><surname>'+name+'</surname><year>'+year+'</year><article-title>The SUMMIT '+(i+1)+' trial</article-title><pub-id pub-id-type="pmid">'+pmid+'</pub-id></ref>').join('')
  const asked = []
  const source = {pmc:'PMC123',fetchText:()=>'<article>'+list+'</article>',fetchJson:url=>{
    const u = new URL(url), q = u.searchParams.get('query'), f = u.searchParams.get('filter.advanced'), id = u.searchParams.get('query.id')
    const study = (nctId,acronym) => ({studies:[{protocolSection:{identificationModule:{nctId,acronym}}}]})
    asked.push(q || f || id || u.pathname)
    if (q) return {resultList:{result:[{abstractText:q.includes('13') ? 'ClinicalTrials.gov number, NCT00000013.' : 'No number.'}]}}
    if (f?.includes('ReferencePMID')) return f.endsWith(']11') ? study('NCT00000011') : f.endsWith(']12') ? study('NCT00000012') : {studies:[]}
    if (f?.includes('Acronym')) return {studies:[...study('NCT00000098','SUMMIT 99').studies,...study('NCT00000099','Ridge-7').studies]}
    return id ? study('NCT00000050') : wrap(fixture())
  }}
  const find = async label => { const [r] = (await checkTable('study,mean,sd,n,mean,sd,n\n"'+label+'",'+base,source)).rows; return [r.ncts.join(),Boolean(r.searched)] }
  for (const [label,...want] of [['Somebody [21]','NCT00000012',false],['Alpha et al. 2018','NCT00000011',false],['Alpha2019','NCT00000011',false],['Betancour 2018','NCT00000012',false],
    ['Alpha PJ et al.','NCT00000011',false],['Gamma 2020','NCT00000013',false],['SUMMIT 1','NCT00000011',false],['RIDGE-7','NCT00000099',true],['Add-on (CV181057)','NCT00000050',true],['Nobody 2001','',false]]) {
    assert.deepEqual(await find(label),want,label)
  }
  const [off] = (await checkTable('study,mean,sd,n,mean,sd,n\nRIDGE-7,'+base,{...source,search:false})).rows
  assert.equal(off.status,'no trial number given')
  assert.ok(asked.every(x=>!/1\.23|0\.125/.test(x)))
})
test('a failed service is never an empty search or a finding',async()=>{
  let attempts = 0
  const r = await checkTable('NCT12345678,'+base,{fetchJson(){attempts++;throw Error()},pause:async()=>{}})
  assert.equal(attempts,5)
  assert.equal(r.rows[0].status,'could not reach')
  assert.equal(r.proven,0)
})
test('disk page contains the same core and embedded example, with no script imports',async()=>{
  const page = read('index.html')
  assert.ok(page.includes(read('core.mjs')))
  assert.doesNotMatch(page,/<script[^>]*\bsrc=/i)
  const {example,snapshots} = JSON.parse(page.match(/const demo = (.*)/)[1])
  assert.equal(example,read('examples/example_planted.csv'))
  assert.deepEqual(Object.keys(snapshots),[...new Set(example.match(/NCT\d{8}/g))])
  const r = await checkTable(example,{measure:'SMD',fetchJson:url=>snapshots[url.match(/NCT\d{8}/)[0]]})
  assert.equal(r.proven,2)
  assert.deepEqual(r.rows.map(r=>r.status),['ok, converted','SE','SE'])
})

test('display two decimals unless rounding would hide a nonzero result',()=>{
  assert.deepEqual([-2.1,-3.276,-.006177,.0041,0,-0].map(formatResult),['-2.10','-3.28','-0.01','0.004','0.00','0.00'])
})

test('SD label: recognize two rounded SEs using posted or entered sizes, keep posted SDs',()=>{
  const m = fixture('Standard Deviation',undefined,['2.31','4.52'],[100,100])
  for (const s of ['-1.23,0.23,81,0.32,0.45,81','-1.23,0.26,81,0.32,0.50,81']) {
    const r = match(s,m)
    assert.equal(r.status,'SE')
    assert.equal(r.proven,true)
    assert.deepEqual(r.corrected.map(a=>a.sd),[2.31,4.52])
  }
  assert.equal(match('-1.23,0.23,100,0.32,0.46,100',m).proven,false)
  assert.equal(match('-1.23,0.23,64,0.32,0.45,100',m).proven,false)
  assert.equal(match('-1.23,0.1,2,0.32,0.45,100',fixture('SD',undefined,['0.12','4.52'],[2,100])).proven,false)
  m.analyses = [{groupIds:ids,ciPctValue:95,ciLowerLimit:'-8.4',ciUpperLimit:'11.5'}]
  assert.equal(match('-1.23,0.23,100,0.32,0.45,100',m).status,'record label doubtful')
})

test('arm intervals at 90, 95 and 99 percent support SE, conversion and 95% half-width',()=>{
  for (const [label,z] of [['90% Confidence Interval',1.6604],['95% Confidence Interval',1.9842],['99_PERCENT_CONFIDENCE_INTERVAL',2.6264]]) {
    const m = fixture(label,undefined,[],[100,81])
    m.classes[0].categories[0].measurements.forEach((x,i)=>{
      const w = z*[.2,.3][i]
      x.lowerLimit = (+x.value-w).toFixed(5)
      x.upperLimit = (+x.value+w).toFixed(5)
    })
    for (const [a,b,status] of [['0.20','0.30','SE'],['2.00','2.70','ok, converted'],['0.392','0.588','CI']]) {
      const r = match('-1.23,'+a+',100,0.32,'+b+',81',m)
      assert.equal(r.status,status,label)
      assert.equal(r.proven,status!=='ok, converted')
      if (r.proven) {
        assert.ok(Math.abs(r.corrected[0].sd/2-1)<.006 && Math.abs(r.corrected[1].sd/2.7-1)<.006)
      }
    }
    m.dispersionType='80% Confidence Interval'
    assert.equal(match('-1.23,0.20,100,0.32,0.30,81',m).proven,false)
  }
})

test('one difference interval requires identical entered SDs even with imprecise limits',()=>{
  const m = fixture('SE',undefined,undefined,undefined,[{groupIds:ids,ciPctValue:95,ciLowerLimit:'0.4',ciUpperLimit:'2.7'}])
  const bad = match('-1.23,1.14,100,0.32,1.11,80',m)
  assert.equal(bad.status,'spread not explained')
  assert.equal(bad.proven,false)
  assert.equal(match('-1.23,1.15,100,0.32,1.15,80',m).status,'CI')
})

test('unsupported single sign gives only a note and both means, never changes pooling',async()=>{
  const s = base.slice(1)
  for (const m of [fixture('SD',undefined,['5','7']),fixture('SD',undefined,undefined,undefined,[{groupIds:ids,paramValue:'0.91'}])]) {
    const r = await checkTable('NCT12345678,'+s+'\nOther,3,1,20,0,1,20',{fetchJson:()=>wrap(m)})
    const a = r.rows[0]
    assert.equal(a.status,'check the sign')
    assert.deepEqual(a.pair.map(p=>p.mean),[-1.234,.321])
    assert.equal(a.lost_sign,false)
    assert.equal(a.corrected,undefined)
    assert.equal(r.proven,0)
    assert.deepEqual(r.entered,r.corrected)
    assert.equal(r.hinted,null)
    assert.equal(match(s,m,fixture('SD',['1.234','0.321'])).status,'ok')
  }
})
