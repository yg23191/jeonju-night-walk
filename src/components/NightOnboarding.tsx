import { RoleEntry } from './WalkComponents.tsx'
export type NightRole = 'child' | 'public'

export function NightOnboarding({onChoose}:{onChoose:(role:NightRole)=>void}) {
  function choose(role:NightRole){onChoose(role);window.scrollTo(0,0)}
  return <div className="night-app night-onboarding">
    <main className="onboarding-scene" aria-labelledby="onboarding-title">
      <header className="onboarding-header"><b>☾ 전주 밤길</b><nav aria-label="서비스 안내"><a href="#onboarding-roles">귀갓길 찾기</a><a href="#onboarding-roles">우선 검토 지도</a></nav><span>완산구 야간 보행 지도</span></header>
      <section className="onboarding-content" aria-label="이용 목적 선택">
          <p className="onboarding-statement">함께 밝히는 전주의 밤</p>
        <h1 id="onboarding-title">오늘은 어떤 길을<br/>살펴볼까요?</h1>
        <p className="onboarding-lede">길을 찾는 마음과, 길을 살피는 마음.<br/>당신의 밤길에서 시작해요.</p>
        <div className="onboarding-roles" id="onboarding-roles">
          <RoleEntry category="민간 · 어린이와 보호자" title="귀갓길 찾기" description="밝은 길을 비교하고 어두운 골목을 제보해요." onClick={()=>choose('child')}/>
          <RoleEntry category="공공 · 현장 담당자" title="우선 검토 지도" description="주민 제보를 모아 현장 확인과 조치를 기록해요." onClick={()=>choose('public')}/>
        </div>
        <p className="onboarding-note">실측과 모델 추정을 구분합니다. 현재 점등 상태와 통행 안전을 보장하지 않습니다.</p>
        <figure className="reference-map-device" id="intro-map"><img src="./images/wansan-map.jpg" alt="전주시 완산구의 실제 카카오 지도 미리보기"/><figcaption>완산구 야간 보행 지도 · 지도 © Kakao</figcaption></figure>
      </section>
    </main>
  </div>
}
