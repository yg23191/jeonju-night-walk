import { useEffect, useRef, useState } from 'react'

export function NightIntro({onComplete}:{onComplete:()=>void}) {
  const scene=useRef<HTMLElement>(null),complete=useRef(onComplete)
  complete.current=onComplete
  const [phase,setPhase]=useState<'lamp'|'spreading'|'filled'>('lamp')
  useEffect(()=>{
    const stage=scene.current
    if(!stage)return
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)')
    const previousOverflow=document.body.style.overflow
    document.body.style.overflow='clip'
    window.scrollTo(0,0)
    let frame=0,timer=0,started:number|undefined,active=true,spreading=false
    function filled(){
      if(!active)return
      stage!.style.setProperty('--intro-progress','1')
      stage!.style.setProperty('--intro-fill','1')
      setPhase('filled')
      timer=window.setTimeout(()=>{if(active)complete.current()},650)
    }
    function render(now:number){
      if(!active)return
      started??=now
      const progress=Math.min(1,Math.max(0,(now-started-900)/2400))
      if(progress>0&&!spreading){spreading=true;setPhase('spreading')}
      stage!.style.setProperty('--intro-progress',String(progress*progress))
      stage!.style.setProperty('--intro-fill',String(Math.max(0,(progress-.78)/.22)))
      if(progress===1)filled();else frame=requestAnimationFrame(render)
    }
    function reduce(){
      if(!motion.matches)return
      cancelAnimationFrame(frame);window.clearTimeout(timer);filled()
    }
    if(motion.matches)timer=window.setTimeout(filled,900);else frame=requestAnimationFrame(render)
    motion.addEventListener('change',reduce)
    return()=>{active=false;cancelAnimationFrame(frame);window.clearTimeout(timer);motion.removeEventListener('change',reduce);document.body.style.overflow=previousOverflow}
  },[])
  return <main className="night-intro" ref={scene} data-phase={phase} aria-label="가로등 불빛으로 시작하는 전주 밤길">
    <div className="intro-lamp" aria-hidden="true"><div className="intro-lamp-post"/><div className="intro-lamp-arm"/><div className="intro-lamp-hood"/><div className="intro-lamp-bulb"/></div>
    <div className="intro-glow intro-glow-outer" aria-hidden="true"/>
    <div className="intro-glow intro-glow-core" aria-hidden="true"/>
    <div className="intro-flood" aria-hidden="true"/>
    <button className="intro-skip" onClick={()=>complete.current()}>바로 시작</button>
  </main>
}
