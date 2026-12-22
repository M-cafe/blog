import {chromium,firefox,webkit} from 'playwright'
import {globSync} from 'node:fs'
import assert from 'node:assert/strict'
const root=process.env.PREVIEW||'http://127.0.0.1:4173/blog/'
const files=globSync('dist/**/*.html').map(f=>f.replaceAll('\\','/').slice(5).replace(/index\.html$/,''))
const failures=[]
async function test(engine,channel){
  const name=channel||engine.name()
  const browser=await engine.launch({channel})
  try{
    const page=await browser.newPage({locale:'zh-CN',hasTouch:true,reducedMotion:'reduce'})
    page.setDefaultTimeout(4500)
    page.on('pageerror',e=>failures.push([name,'script',e.message]))
    page.on('console',msg=>{if(msg.type()==='error')failures.push([name,'console',msg.text().slice(0,140)])})
    page.on('response',r=>{if(r.status()>=400)failures.push([name,r.status(),r.url()])})
    page.on('request',r=>{
      if(r.url().startsWith('http')&&!r.url().startsWith(root))failures.push([name,'external',new URL(r.url()).hostname])
      if(!page.url().includes('/vega/')&&r.url().includes('/vega/')&&!r.isNavigationRequest())failures.push([name,'game resource on blog',r.url()])
    })
    let count=0
    for(const file of files){
      await page.goto(root+file)
      for(const [width,height] of [[1440,960],[768,1024],[390,844],[320,640]]){
        await page.setViewportSize({width,height})
        const dims=await page.evaluate(async()=>{
          await document.fonts.ready
          return [document.documentElement.scrollWidth,innerWidth,document.body.innerText.length]
        })
        if(dims[0]>dims[1]+1||!dims[2])failures.push([name,file,width,dims])
        count++
      }
    }
    await page.goto(root)
    const perf=await page.evaluate(()=>{
      const nav=performance.getEntriesByType('navigation')[0]
      const resources=performance.getEntriesByType('resource')
      return {ms:Math.round(nav.loadEventEnd),requests:resources.length+1,decoded:[nav,...resources].reduce((n,r)=>n+r.decodedBodySize,0)}
    })
    console.log(name,browser.version(),count,'layouts, home',perf)
    assert.equal(await page.locator('.hs').count(),8)
    assert.ok(await page.locator('[data-random]').getAttribute('href').then(h=>h.includes('/2025/')))
    const theme=page.locator('[data-theme-toggle]')
    await theme.tap()
    const selected=await page.locator('html').getAttribute('data-theme')
    await page.reload()
    assert.equal(await page.locator('html').getAttribute('data-theme'),selected)
    await theme.tap()
    const blow=page.locator('.blow')
    await blow.tap()
    await page.getByRole('button',{name:'让它重新长好'}).tap()
    assert.equal(await page.locator('.hs.gone').count(),0)
    await page.keyboard.press('/')
    const input=page.locator('dialog input:visible').first()
    await input.fill('戴维南')
    await page.locator('dialog a[href*="2025/02/23"]').first().waitFor()
    await input.press('Escape')
    await page.locator('[data-search]:visible').first().tap()
    await input.fill('三角函数')
    await page.locator('dialog a[href*="2025/02/23"]').first().tap()
    await page.waitForURL('**/2025/02/23/**')
    assert.equal(await page.locator('.katex-display').count(),2)
    await page.goto(root+files.find(f=>f.includes('电路题目合集1')))
    await page.locator('.prose img').first().tap()
    await page.locator('dialog[open] img').first().waitFor()
    await page.keyboard.press('ArrowRight')
    assert.ok((await page.locator('.helo-lightbox__original').getAttribute('href')).endsWith('q2.png'))
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('dialog[open]').count(),0)
    console.log(name,'search, formula, zoom OK')
    const plain=await browser.newPage({javaScriptEnabled:false,viewport:{width:390,height:844}})
    await plain.route('**/*',r=>r.request().url().startsWith(root)?r.continue():r.abort())
    await plain.goto(root)
    assert.ok(await plain.locator('a[href*="/blog/2025/"]').count()>0)
    await plain.goto(root+files.find(f=>f.includes('电路题目合集1')))
    assert.equal(await plain.locator('.prose img[src]').count(),5)
    await plain.locator('.prose img').first().scrollIntoViewIfNeeded()
    assert.ok(await plain.locator('.prose img').first().evaluate(img=>img.complete&&img.naturalWidth>0))
    assert.ok(await plain.locator('.prose').isVisible())
    console.log(name,'JS disabled article and images OK')
  }catch(e){failures.push([name,e.message.slice(0,420)])}
  finally{await browser.close()}
}
await Promise.all([test(chromium,'msedge'),test(firefox),test(webkit)])
if(failures.length){ console.error(failures.length,'failures',failures.slice(0,12));process.exitCode=1 }
