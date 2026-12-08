import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const folder=resolve('test-results/crime-routing')
mkdirSync(folder,{recursive:true})
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE_PATH?{executablePath:process.env.BROWSER_EXECUTABLE_PATH}:process.platform==='win32'?{channel:'msedge'}:{})})
try {
  const page=await browser.newPage({viewport:{width:1440,height:1100}}),requests=[],errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(new URL(r.url()).pathname==='/api/community/crime-map')requests.push(r.url())})
  const url=new URL(process.env.E2E_BASE_URL||'http://127.0.0.1:5173/');url.search='screen=map'
  await page.goto(url.href)
  await page.locator('.night-overlay').waitFor({timeout:30000})
  const layer=page.getByRole('checkbox',{name:'공식 범죄주의구간',exact:true})
  await layer.waitFor()
  await page.waitForFunction(el=>!el.disabled,await layer.elementHandle(),{timeout:15000})
  assert.equal(await layer.isChecked(),true)
  assert.equal(await page.locator('.night-crime-overlay').count(),0)
  assert.equal(requests.length,0,'no official map is requested before endpoints')
  await page.locator('.night-map-surface').click({position:{x:300,y:240}})
  assert.ok(!(await page.locator('.endpoint-choice').first().innerText()).includes('지도에서 선택 또는 장소 검색'))
  await page.waitForTimeout(300)
  assert.equal(requests.length,0,'one endpoint does not query or show the official map')
  await page.getByRole('button',{name:'예시 경로',exact:true}).click()
  await page.locator('.crime-route-message').waitFor({timeout:120000})
  await page.locator('.night-crime-overlay').waitFor()
  const summaries=await page.locator('.route-option').evaluateAll(elements=>elements.map(el=>({
    name:el.querySelector('.walk-route-name').textContent,
    selected:el.getAttribute('aria-pressed')==='true',
    values:Object.fromEntries([...el.querySelectorAll('dl > div')].map(d=>[d.querySelector('dt').textContent,Number(d.querySelector('dd').textContent.replace(/[^0-9.]/g,''))]))
  })))
  const avoidance=summaries.find(r=>r.name==='공식 표시구간 우회')
  if(avoidance) {
    assert.ok(avoidance.values['공식 표시 겹침 · 추정']<summaries[0].values['공식 표시 겹침 · 추정'])
    assert.equal(avoidance.values['공식 지도 미확인'],0)
    assert.equal(avoidance.selected,true,'the useful avoidance route is recommended automatically')
  }
  await page.screenshot({path:resolve(folder,'recommendation.png'),fullPage:true})
  await page.locator('.route-option').first().click()
  const crop=await page.evaluate(async()=>{
    const source=document.querySelector('.night-overlay'),group=source.querySelector('.night-crime-overlay'),mask=source.querySelector('#night-crime-route-mask polyline')
    const width=source.viewBox.baseVal.width,height=source.viewBox.baseVal.height,points=[...mask.points].map(p=>[p.x,p.y]),radius=Number(mask.getAttribute('stroke-width'))/2+2
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('xmlns','http://www.w3.org/2000/svg');svg.setAttribute('width',String(width));svg.setAttribute('height',String(height));svg.append(source.querySelector('defs').cloneNode(true),group.cloneNode(true))
    const image=new Image(),url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}))
    try {
      image.src=url;await image.decode()
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height
      const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);const rgba=ctx.getImageData(0,0,width,height).data
      let drawn=0,outside=0
      for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(rgba[(y*width+x)*4+3]>0) {
        drawn++;let nearest=Infinity
        for(let i=1;i<points.length;i++) {
          const [a,b]=[points[i-1],points[i]],dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy
          const t=length?Math.max(0,Math.min(1,((x+.5-a[0])*dx+(y+.5-a[1])*dy)/length)):0
          nearest=Math.min(nearest,Math.hypot(x+.5-a[0]-t*dx,y+.5-a[1]-t*dy))
        }
        if(nearest>radius)outside++
      }
      return{drawn,outside}
    }finally{URL.revokeObjectURL(url)}
  })
  assert.ok(crop.drawn>0,'real official markings exist on the baseline')
  assert.equal(crop.outside,0,'no official pixels appear outside the selected route corridor')
  await page.locator('.night-map').screenshot({path:resolve(folder,'route-only-map.png')})
  const requestCount=requests.length
  await page.setViewportSize({width:390,height:844})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  assert.equal(await page.locator('.night-crime-overlay').count(),1)
  await page.screenshot({path:resolve(folder,'mobile.png'),fullPage:true})
  const openPanel=page.getByRole('button',{name:'지도 패널 열기',exact:true})
  if(await openPanel.isVisible())await openPanel.click()
  await page.getByRole('slider',{name:'조도 임계값 lx'}).fill('0.5')
  await page.locator('.crime-route-message').waitFor({timeout:120000})
  assert.equal(requests.length,requestCount,'lux changes reuse the same official coverage')
  await page.getByRole('button',{name:'경로 초기화',exact:true}).click()
  assert.equal(await page.locator('.night-crime-overlay').count(),0)
  assert.equal(await page.locator('.route-option').count(),0)
  assert.equal(requests.length,requestCount)
  await layer.uncheck()
  await page.route('**/api/community/crime-map?**',route=>route.abort())
  await page.getByRole('button',{name:'예시 경로',exact:true}).click()
  await layer.uncheck()
  await page.locator('.route-option').first().waitFor({timeout:120000})
  await layer.check()
  await page.getByText('공식 지도를 확인하지 못해 표시구간 우회 추천을 계산하지 않았습니다. 레이어를 다시 켜서 재시도해 주세요.',{exact:true}).waitFor()
  assert.equal(await page.locator('.night-crime-overlay').count(),0)
  assert.equal(await page.locator('.route-option').filter({hasText:'공식 표시구간 우회'}).count(),0)
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({result:'passed',checks:['no WMS request or display before both endpoints','real WMS overlap and avoidance recommendation','actual rendered pixels clipped to selected route','mobile layout','lux rerouting reuses official coverage','reset clears official overlay','API failure does not recommend an unchecked route'],summaries,crop,artifacts:folder},null,2))
} finally {await browser.close()}
