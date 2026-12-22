import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
const src=f=>pathToFileURL(resolve(process.argv[2]||'game','src',f+'.js')).href
const {simulateRun}=await import(src('physics'))
const {createMap,dailyMapId}=await import(src('maps'))
const {FIXED_DT}=await import(src('constants'))
const records=[]
const intervals=(start,len)=>[{start:Math.round(start/FIXED_DT),end:Math.round((start+len)/FIXED_DT)}]
for(let day=0;day<24;day++){
  const id=dailyMapId(new Date(2026,11,22+day,12))
  const map=createMap(id)
  const simulate=(inputs,typeId=0)=>{
    const r=simulateRun(map,{intervals:inputs,typeId}).result
    assert.ok(r&&Number.isFinite(r.score)&&Number.isFinite(r.x)&&r.duration>0)
    return r
  }
  const drift=simulate([])
  const hold=simulate(intervals(0,400))
  const choices=[]
  for(const t of [0,4,8,12,16,22,28,35,45,55,70,85,100]){
    if(t<drift.duration)for(const d of [1,3,5])choices.push(simulate(intervals(t,d)))
  }
  const best=choices.sort((a,b)=>b.score-a.score)[0]
  assert.deepEqual(drift,simulate([]))
  const other=[1,2].map(type=>simulate([],type))
  records.push({id,drift:drift.distance,driftScore:drift.score,success:drift.germinated,hold:hold.distance,best:best.distance,bestScore:best.score,canGrow:choices.some(s=>s.germinated),gain:best.score-drift.score,longest:Math.max(...[hold,drift,...choices,...other].map(r=>r.duration)),tested:choices.length+5})
}
console.table(records.slice(0,4))
console.log({days:records.length,runs:records.reduce((t,r)=>t+r.tested,0),noInputWins:records.filter(r=>r.success).length,canGrow:records.filter(r=>r.canGrow).length,improved:records.filter(r=>r.gain>5).length,seconds:Math.max(...records.map(r=>r.longest))})
