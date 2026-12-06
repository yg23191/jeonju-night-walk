import { ChipButton } from './ChipControls.tsx'
import { useEffect, useRef, useState } from 'react'

// Adapted from the supplied GoRide IntroSplash: brand entrance, road loader,
// then its fade fallback (this app has no phone mockup to shrink into).
export function NightIntro({onComplete}:{onComplete:()=>void}) {
  const complete=useRef(onComplete)
  complete.current=onComplete
  const [phase,setPhase]=useState<'brand'|'leaving'>('brand')
  useEffect(()=>{
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)')
    if(motion.matches){complete.current();return}
    const previousOverflow=document.body.style.overflow
    document.body.style.overflow='clip'
    window.scrollTo(0,0)
    let fadeTimer=0
    const holdTimer=window.setTimeout(()=>{
      setPhase('leaving')
      fadeTimer=window.setTimeout(()=>complete.current(),450)
    },1700)
    const reduce=()=>{if(motion.matches)complete.current()}
    motion.addEventListener('change',reduce)
    return()=>{
      window.clearTimeout(holdTimer)
      window.clearTimeout(fadeTimer)
      motion.removeEventListener('change',reduce)
      document.body.style.overflow=previousOverflow
    }
  },[])
  return <section className="night-intro" data-phase={phase} aria-label="전주 밤길 시작 화면">
    <div className="intro-brand">
      <span className="intro-mark" aria-hidden="true">☾</span>
      <p className="intro-name">전주 밤길</p>
      <p className="intro-tagline">함께 밝히는 전주의 밤</p>
      <span className="intro-road" aria-hidden="true">
        <svg className="intro-walker" viewBox="0 0 32 32" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="18" cy="5" r="2.6" fill="currentColor" stroke="none"/>
          <path d="m12 13 5-4 3 7 6 2M17 9l-3 11-6 9m6-9 7 3 2 6M12 13l-4 6"/>
        </svg>
      </span>
    </div>
    <ChipButton className="intro-skip" onClick={()=>complete.current()}>바로 시작</ChipButton>
  </section>
}
