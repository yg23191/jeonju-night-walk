// From Uiverse.io by JaydipPrajapati1910 - https://uiverse.io/JaydipPrajapati1910/spicy-kangaroo-63
// MIT License, Copyright (c) JaydipPrajapati1910 (Jaydip Prajapati)
import { useId } from 'react'
import './role-switch.css'

export function RoleSwitch({officer,onChange}:{officer:boolean;onChange:(officer:boolean)=>void}) {
  const id=useId()
  return <div className="nw-role-control">
    <div className="nw-role-captions" aria-hidden="true"><span className={!officer?'current':''}>민간</span><span className={officer?'current':''}>공공</span></div>
    <div className="nw-role-switch">
      <input className="nw-role-check" id={id} type="checkbox" role="switch" checked={officer} onChange={e=>onChange(e.target.checked)} aria-describedby={`${id}-hint`}/>
      <label className="nw-role-label" htmlFor={id}>공공 사용자 모드<span aria-hidden="true"/></label>
    </div>
    <span className="visually-hidden" id={`${id}-hint`}>끄면 민간 귀갓길 안내, 켜면 공공 현장 검토 화면으로 전환합니다.</span>
  </div>
}
