# 전주 밤길 · 완산구 야간 보행 지도

실제 카카오 지도에서 출발·도착을 고르고 최단 경로, 밝기 우선 경로, 공식 표시구간 우회를 비교합니다. 조도 임계값은 기본 5 lx이며 실측·추정·자료 부족을 구분합니다.

민간 사용자는 선택 경로에 연결된 조명만 봅니다. 공공 사용자는 경로를 정하기 전에도 현재 지도 안의 가로등·보안등을 봅니다. 두 화면은 지도와 경로·제보 컴포넌트를 공유하며 상단 스위치로 바꿉니다. 사이렌 버튼으로 어두운 길을 제보하고 공공 화면에서 중복 제보 순위·검토·조치·내보내기를 확인합니다.

지도는 헤더 아래의 화면을 채웁니다. 출발·도착 입력과 경로 비교는 왼쪽 패널, 조도 임계값은 오른쪽 위, 실측·조명·점 제보·공식 범죄주의구간 레이어 선택은 지도 하단에 있습니다. 모바일에서는 상단의 ‘출발·도착’ 버튼으로 아래 패널을 열고 접습니다. 사이렌을 누르면 제보 패널이 열립니다. 민간 조도 수치는 슬라이더 조작 중에만 보이며, 공공은 숫자로 직접 입력합니다.

## 로컬 실행

Node.js 24 이상을 사용합니다. 기존 `.env.local`과 SQLite 자료를 유지합니다. 새 환경은 `.env.example`을 참고해 카카오 JavaScript 키와 허용 도메인을 설정합니다.

```powershell
npm.cmd ci
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

별도 터미널에서 `npm.cmd run serve`를 실행합니다. 기본 API 포트는 8787이며, 현재 PC는 `.env.local`의 `PORT=8788`과 `COMMUNITY_DEV_API_TARGET=http://127.0.0.1:8788`을 사용합니다. [로컬 앱](http://127.0.0.1:5173/)에서 역할을 선택하거나 `?screen=map` / `?screen=review`로 바로 엽니다.

## 파일 구조

```text
src/
  App.tsx          역할·입력·공유 상태와 기능 연결
  main.tsx         앱 시작점
  components/      공통 입력·경로 비교·지도·제보·검토 UI
  hooks/           조도 Worker·위치·제보·실측 상태
  lib/             GIS·카카오 SDK·조도·경로·집계·API
  data/            완산구 경계·용머리 실측 원본
  styles/          공통 토큰·기본 스타일·컴포넌트·화면
public/
  data/            실제 보행망·건물·장소·조명과 출처
  images/          실제 초기 화면에서 사용하는 지도 이미지
server/            공유 제보·인증·공식 데이터 프록시
scripts/           브라우저 동작·레이아웃·공식 지도 검사
tests/            현재 기능의 계산·서버 회귀 검사
```

가상 지도·가상 조명 시뮬레이터, 이전 분석 화면, 시안 비교 페이지·미리보기 이미지와 해당 의존성은 제거했습니다. 실제 실측 원본과 데이터 라이선스는 보존합니다.

조회 기간·집계 길이·공유 갱신 주기·모퉁이 광량 기여·공식 지도 이미지 제한은 `src/lib/settings.ts`에서 관리합니다. 브라우저와 Node API가 같은 설정을 사용합니다. API 주소·키·포트·허용 웹 원본은 환경변수로 설정하며, 허용 원본을 비우면 동일 출처 요청만 허용합니다. 공개 지도 주소는 `render.yaml` 또는 서버 환경변수에 지정합니다.

## 검사와 배포

`npm.cmd test`, `npm.cmd run build`, `npm.cmd run test:ui`, `npm.cmd run test:e2e`, `npm.cmd run test:onboarding`, `npm.cmd run test:layout`, `npm.cmd run test:crime-routing`을 사용합니다. `main`에 반영하면 기존 GitHub Actions가 테스트·빌드 후 GitHub Pages에 배포합니다.

공유 제보 저장·담당자 수정·공식 범죄지도에는 별도 HTTPS Node API와 `VITE_COMMUNITY_API_URL` 설정이 필요합니다. GitHub Pages만으로 API 서버가 생성되지는 않습니다. 서버 비밀 키와 SQLite 파일은 Git에 넣지 않습니다. Render 무료 배포는 `render.yaml`과 외부 PostgreSQL `DATABASE_URL`을 사용하며, 로컬 SQLite도 계속 지원합니다.

- [기능·모델 가정·집계 기준](NIGHT_WALK.md)
- [공유 서버·담당자 인증·배포](SERVER_DEPLOYMENT.md)
- [실제 검증 결과](VERIFICATION.md)
- [현장 조사 기준](FIELDWORK.md)

### 완산구 위치 자료

| 파일 | 출처와 범위 |
| --- | --- |
| `src/data/wansan-boundary.json` | [vuski/admdongkor 2026-10-01](https://github.com/vuski/admdongkor/tree/master/ver20261001)의 완산구 행정동 19개를 합치고 WGS84 소수점 6자리로 변환. [통계청 SGIS](https://sgis.kostat.go.kr) 공공누리 제1유형 원자료, 가공 자료 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). |
| `public/data/wansan-buildings.json` | [Overture Maps 2026-11-18.0 Buildings](https://docs.overturemaps.org/guides/buildings/)에서 완산구와 겹치는 도형 22,604개를 경계로 잘라 소수점 6자리로 적재. © Overture Maps Foundation, OpenStreetMap contributors 및 [Buildings 원자료 기여자](https://docs.overturemaps.org/attribution/). [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). |
| `public/data/wansan-places.json` | [Overture Maps 2026-11-18.0 Places](https://docs.overturemaps.org/guides/places/)의 완산구 장소 3,940곳. 화면에 필요한 공개 이름, 분류, 좌표를 추출했습니다. [Overture 및 Places 자료 기여자와 라이선스](https://docs.overturemaps.org/attribution/). |
| `public/data/wansan-walking.json` | [OpenStreetMap](https://www.openstreetmap.org/copyright) 2026-11-24 조회, 완산구 내부 보행 가능성이 있는 도로·보행로 50,500개 선분. © OpenStreetMap contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). |
| `public/data/wansan-registered-lights.json` | 같은 OSM 스냅샷에서 완산구에 등록된 `highway=street_lamp` 18개. © OpenStreetMap contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). |

건물·장소 자료는 공개 데이터의 수록 범위에 따릅니다. 보행 경로는 선택 지점에서 65 m 이내의 가까운 보행망 선분에 연결한 후 A*로 계산합니다. 완산구 경계를 벗어나는 선분과 명시적으로 보행이 금지된 도로 등을 제외합니다. 이동 거리에는 지점에서 보행망 연결점까지의 직선 이격거리를 포함하지 않습니다. OSM 가로등 좌표만으로 현재 점등·광도를 알 수 없으므로, 선택 경로의 추정에는 문서에 명시한 물리 모델 가정을 적용합니다.

장소 자료의 [CDLA Permissive 2.0](public/data/LICENSE-CDLA-Permissive-2.0.txt), [Apache 2.0](public/data/LICENSE-Apache-2.0.txt) 및 [Foursquare NOTICE](public/data/NOTICE-Foursquare.txt)는 배포 파일에 포함합니다.
