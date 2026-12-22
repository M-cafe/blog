import {chromium,firefox,webkit} from 'playwright'
import assert from 'node:assert/strict'

const root=process.env.PREVIEW||'http://127.0.0.1:4173/blog/'
const run=async(engine,channel)=>{
  const browser=await engine.launch({channel})
  const name=channel||engine.name()
  const faults=[]
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:engine!==firefox})
    page.setDefaultTimeout(5000)
    page.on('pageerror',e=>faults.push(e.message))
    const doc=root+'2025/05/16/电路题目合集1/'
    await page.goto(doc)
    const opener=page.locator('.prose img').nth(3)
    await opener.scrollIntoViewIfNeeded()
    await opener.evaluate(img=>img.decode())
    let release
    const gate=new Promise(resolve=>{release=resolve})
    await page.route('**/q4.png',async route=>{await gate;await route.continue()})
    const img=page.locator('.helo-lightbox__img')
    await opener.tap()
    await img.waitFor({state:'visible',timeout:1500})
    assert.ok(await img.evaluate(i=>i.naturalWidth>0&&i.src.includes('webp')),'No preview')
    const count=page.locator('.helo-lightbox__count')
    assert.match(await count.innerText(),/4\s*\/\s*5/)
    const original=await img.boundingBox()
    for(const btn of await page.locator('.helo-lightbox__nav').all()){
      const r=await btn.boundingBox()
      if(r)assert.ok(r.y+r.height<=original.y+1||r.y>=original.y+original.height-1,'Navigation overlaps image')
    }
    release()
    await page.waitForFunction(()=>document.querySelector('.helo-lightbox__img').src.endsWith('q4.png'))
    await img.tap()
    const stage=page.locator('.helo-lightbox__stage')
    await page.waitForFunction(()=>{let s=document.querySelector('.helo-lightbox__stage');return s.scrollWidth>s.clientWidth+10})
    const corners=await stage.evaluate(s=>{
      const a=[]
      for(const x of [0,s.scrollWidth])for(const y of [0,s.scrollHeight]){
        s.scrollTo({left:x,top:y,behavior:'instant'})
        a.push([s.scrollLeft,s.scrollTop])
      }
      return a
    })
    assert.ok(corners[3][0]>0&&corners[3][1]>0)
    const zoomed=await img.boundingBox()
    assert.ok(zoomed.width/original.width>=1.8,'Insufficient magnification')
    await page.keyboard.press('ArrowLeft')
    await page.waitForFunction(()=>document.querySelector('.helo-lightbox__stage').scrollLeft===0)
    assert.match(await count.innerText(),/3\s*\/\s*5/)
    await page.keyboard.press('Escape')
    await page.waitForFunction(()=>document.activeElement?.alt==='原题4')
    await page.goto(root)
    await page.locator('[data-search]').tap()
    await page.setViewportSize({width:390,height:440})
    const input=page.locator('dialog input')
    const y=[]
    for(const word of ['电路','计划习题','没有匹配的检索词']){
      await input.fill(word)
      if(word==='电路')await page.locator('dialog a[href*="2025/05"]').first().waitFor()
      if(word==='计划习题')await page.locator('.helo-search__meta').filter({hasText:word}).first().waitFor()
      if(word.includes('检索'))await page.locator('dialog a[href*="categories"]').first().waitFor()
      assert.ok(!/\$\$|\\frac/.test(await page.locator('dialog[open]').innerText()))
      y.push((await input.boundingBox()).y)
    }
    assert.ok(Math.max(...y)-Math.min(...y)<2,'Search field moved')
    assert.deepEqual(faults,[])
    console.log(name,{preview:'OK',magnification:+(zoomed.width/original.width).toFixed(2),corners,searchTop:y})
  }finally{await browser.close()}
}
await Promise.all([run(chromium,'msedge'),run(firefox),run(webkit)])
