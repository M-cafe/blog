import {chromium} from 'playwright'
import {readFileSync,globSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
const root=process.env.PREVIEW||'http://127.0.0.1:4173/blog/'
const browser=await chromium.launch({channel:'msedge'})
try {
  for(const [width,height] of [[1440,960],[390,844]]){
    const times=[]
    for(let i=0;i<5;i++){
      const p=await browser.newPage({viewport:{width,height},isMobile:width<600,hasTouch:width<600})
      await p.goto(root)
      await p.evaluate(()=>document.fonts.ready)
      const metrics=await p.evaluate(()=>{
        const nav=performance.getEntriesByType('navigation')[0]
        const resources=performance.getEntriesByType('resource')
        return {ms:Math.round(nav.loadEventEnd),paths:resources.map(r=>new URL(r.name).pathname.slice(6))}
      })
      assert(!metrics.paths.some(path=>/vega|search\.json|katex/.test(path)))
      times.push(metrics.ms)
      if(!i){
        const files=['index.html',...new Set(metrics.paths)]
        const bytes=files.map(f=>readFileSync('dist/'+f))
        const size=arr=>arr.reduce((n,b)=>n+b.length,0)
        console.log(width,files,'raw',size(bytes),'gzip est.',size(bytes.map(b=>gzipSync(b))))
        const start=Date.now()
        await p.locator('.blow').click()
        await p.getByRole('button',{name:'让它重新长好'}).waitFor({timeout:10000})
        assert.equal(await p.locator('.waiting').count(),0)
        console.log('flight ms',Date.now()-start)
        await p.locator('.blow').click()
        assert.equal(await p.locator('.hs.gone').count(),0)
      }
      await p.close()
    }
    console.log(width,'local cold context load ms',times,'median',times.toSorted((a,b)=>a-b)[2])
  }
  const sum=files=>files.reduce((n,f)=>n+readFileSync(f).length,0)
  const webp=globSync('dist/media/*.webp')
  console.log('WebP files',webp.length,sum(webp),'bytes')
}finally{await browser.close()}
