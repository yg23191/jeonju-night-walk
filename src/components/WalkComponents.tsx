import { formatNumber as meters } from '../lib/format.ts'
import { ChipButton } from './ChipControls.tsx'
import { RoleSwitch } from './RoleSwitch.tsx'
import type { LitRoute, RouteComparison } from '../lib/illumination.ts'
import { lightingDefaults } from '../lib/illumination.ts'


export function RoleEntry({category,title,description,onClick}:{category:string;title:string;description:string;onClick:()=>void}) {
  return <article className="onboarding-role walk-role">
    <span className="walk-role-copy"><small>{category}</small><span>{description}</span></span>
    <ChipButton className="walk-role-action" onClick={onClick}><strong>{title}</strong><ArrowIcon/></ChipButton>
  </article>
}

export function WorkspaceHeader({officer,onRoleChange,onReport,onEndpoints}:{officer:boolean;onRoleChange:(officer:boolean)=>void;onReport:()=>void;onEndpoints:()=>void}) {
  return <header className="night-header walk-header">
    <b><span className="walk-brand-mark" aria-hidden="true">☾</span> 전주 밤길 <small>완산구</small></b>
    <nav aria-label="화면 내 이동"><a href="#walk-endpoints" onClick={onEndpoints}>출발과 도착</a><a href="#walk-map">지도</a><a href="#walk-report" onClick={onReport}>어두운 길 제보</a>{officer&&<a href="#walk-ranking">우선 검토 순위</a>}</nav>
    <RoleSwitch officer={officer} onChange={onRoleChange}/>
  </header>
}

interface RouteChoiceProps {
  routes:{id:string;label:string;route:LitRoute}[]
  lighting:{busy:boolean;ready:boolean;error:string;comparison?:RouteComparison}
  hasEndpoints:boolean
  selected:string
  onSelect:(id:string)=>void
  crimeBusy?:boolean
  crimeError?:string
}

export function RouteChoicePanel({routes,lighting,hasEndpoints,selected,onSelect,crimeBusy,crimeError}:RouteChoiceProps) {
  return <section className="night-card route-comparison walk-route-sheet" aria-live="polite" id="walk-routes">
    <div className="walk-sheet-heading"><h2>경로 비교</h2><span aria-hidden="true"><ArrowIcon/></span></div>
    {crimeBusy&&<p className="night-muted" role="status">공식 표시구간을 확인해 우회 대안을 계산하고 있습니다.</p>}
    {crimeError&&<p className="night-notice" role="status">{crimeError}</p>}
    {lighting.busy?<p className="night-muted">조도와 보행 경로 계산 중…</p>
      :!lighting.ready?<p className="night-muted">{lighting.error||'보행망·실측·조명 모델을 준비합니다.'}</p>
      :!hasEndpoints?<p className="night-muted">출발지와 도착지를 정해 주세요.</p>
      :lighting.error?<p className="night-notice">{lighting.error}</p>
      :<>
        <div className="walk-route-options">{routes.map(({id,label,route})=><ChipButton className={'route-option '+(selected===id?'active':'')} key={id} onClick={()=>onSelect(id)} aria-pressed={selected===id}>
          <strong><span className="walk-route-name">{label}<i aria-hidden="true">{selected===id?<CheckIcon/>:<ArrowIcon/>}</i></span><span>{meters(route.meters)} m · 약 {route.minutes}분{lighting.comparison?.crimeRecommended===id?' · 우회 추천':''}</span></strong>
          <dl><div><dt>임계값 미만</dt><dd>{meters(route.lowMeters)} m</dd></div><div><dt>자료 부족</dt><dd>{meters(route.unknownMeters)} m</dd></div><div><dt>추가 이동</dt><dd>+{meters(Math.max(0,route.meters-(lighting.comparison?.shortest?.meters??0)))} m</dd></div><div><dt>실측 적용</dt><dd>{meters(route.measuredMeters)} m</dd></div>{route.crimeMeters!==undefined&&<><div><dt>공식 표시 겹침 · 추정</dt><dd>{meters(route.crimeMeters)} m</dd></div><div><dt>공식 지도 미확인</dt><dd>{meters(route.crimeUnknownMeters??0)} m</dd></div></>}</dl>
        </ChipButton>)}</div>
        {lighting.comparison?.message&&<p className="night-muted">{lighting.comparison.message}</p>}
        {lighting.comparison?.crimeMessage&&<p className="night-muted crime-route-message">{lighting.comparison.crimeMessage}</p>}
        {lighting.comparison?.shortest&&<p className="night-muted">선택 위치와 보행망 간 오차: 출발 {meters(lighting.comparison.shortest.startOffset)} m · 도착 {meters(lighting.comparison.shortest.endOffset)} m. 소요 시간은 분당 {lightingDefaults.walkingMetersPerMinute} m 기준입니다.</p>}
      </>}
  </section>
}

function ArrowIcon(){return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10"/></svg>}
function CheckIcon(){return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>}
