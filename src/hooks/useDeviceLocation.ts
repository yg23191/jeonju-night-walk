import { useEffect, useRef, useState } from 'react'
import type { Point } from '../lib/gis.ts'
export function useDeviceLocation() {
  const [location,setLocation]=useState<Point>(),[heading,setHeading]=useState<number>(),[accuracy,setAccuracy]=useState<number>(),[notice,setNotice]=useState('')
  const watch=useRef<number>(undefined),cleanup=useRef(()=>{})
  const lastHeading=useRef(0)
  useEffect(()=>{const timer=setInterval(()=>{if(Date.now()-lastHeading.current>10000)setHeading(undefined)},3000);return()=>{clearInterval(timer);if(watch.current!==undefined)navigator.geolocation.clearWatch(watch.current);cleanup.current()}},[])
  async function start() {
    if(!window.isSecureContext) {setNotice('위치와 방향은 HTTPS 또는 localhost에서 사용할 수 있습니다. 지도에서 구간을 직접 선택해 주세요.');return}
    setNotice('위치·방향을 확인하고 있습니다. 방향이 없으면 지도에서 직접 선택해 주세요.')
    setHeading(undefined)
    const orientation=window.DeviceOrientationEvent as typeof DeviceOrientationEvent & {requestPermission?:()=>Promise<string>}
    if(orientation?.requestPermission) {
      try {if(await orientation.requestPermission()!=='granted')setNotice('방향 권한이 없어 지도에서 구간을 직접 선택해야 합니다.')}catch{setNotice('방향 정보를 사용할 수 없습니다. 지도에서 직접 선택해 주세요.')}
    }
    cleanup.current()
    const listener=(event:DeviceOrientationEvent)=>{
      const e=event as DeviceOrientationEvent & {webkitCompassHeading?:number;webkitCompassAccuracy?:number}
      if(e.webkitCompassAccuracy!==undefined&&(e.webkitCompassAccuracy>30||e.webkitCompassAccuracy<0))return
      const value=e.webkitCompassHeading??((e.absolute||event.type==='deviceorientationabsolute')&&e.alpha!==null?360-e.alpha:undefined)
      if(value!==undefined&&Number.isFinite(value)){lastHeading.current=Date.now();setHeading((value+(screen.orientation?.angle??0)+360)%360)}
    }
    window.addEventListener('deviceorientation',listener);window.addEventListener('deviceorientationabsolute',listener)
    cleanup.current=()=>{window.removeEventListener('deviceorientation',listener);window.removeEventListener('deviceorientationabsolute',listener)}
    if(!navigator.geolocation) {setNotice('위치 정보를 사용할 수 없습니다. 지도를 직접 선택해 주세요.');return}
    if(watch.current!==undefined)navigator.geolocation.clearWatch(watch.current)
    watch.current=navigator.geolocation.watchPosition(p=>{setLocation([p.coords.longitude,p.coords.latitude]);setAccuracy(p.coords.accuracy);setNotice(p.coords.accuracy>30?'위치 오차가 큽니다. 도로를 직접 지정해 주세요.':'위치가 표시됐습니다. 방향 화살표를 확인한 뒤 앞쪽 길을 선택해 주세요.')},()=>setNotice('위치 권한 또는 위치 정보를 사용할 수 없습니다. 지도를 직접 선택해 주세요.'),{enableHighAccuracy:true,maximumAge:10000,timeout:12000})
  }
  return {location,heading,accuracy,notice,start}
}
