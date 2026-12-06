# 공유 서버 실행·공개 지도 연결

Node.js 24 이상을 사용합니다. 브라우저 설정과 서버 비밀 설정을 구분하며 `.env.local`, `.env.server`, SQLite 파일은 Git에서 제외합니다. 서버는 기존 점 제보와 새 구간 제보를 같은 SQLite 파일에 별도 테이블로 보관하고, 기존 데이터를 삭제하지 않고 테이블을 추가합니다.

## Windows 로컬

```powershell
npm.cmd ci
# .env.example을 .env.local로 복사하고 카카오 브라우저 키를 설정합니다.
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

별도 터미널에서 프로젝트 폴더로 이동해 실행합니다.

```powershell
npm.cmd run serve
```

Vite의 `/api/community` 요청은 기본 `127.0.0.1:8787` 공유 서버로 프록시합니다. 서버가 없으면 구간 제보 저장과 담당자 수정은 비활성화되고 미연결 상태를 표시합니다. 점 제보의 기존 로컬 저장·조회는 유지합니다. 카카오 개발자 설정에는 `http://127.0.0.1:5173`, 필요한 다른 로컬 주소와 실제 공개 도메인을 등록합니다.

기존 서버를 유지하면서 다른 포트에서 실행하려면 `.env.local`의 `PORT`와 `COMMUNITY_DEV_API_TARGET`을 맞춥니다. 예: `PORT=8788`, `COMMUNITY_DEV_API_TARGET=http://127.0.0.1:8788`. 이 프록시 설정은 로컬 개발 서버에만 적용되며 공개 배포 주소는 `VITE_COMMUNITY_API_URL`로 별도 설정합니다.

`.env.local`에 `OFFICER_USERNAME`과 16자 이상의 `OFFICER_PASSWORD`를 설정하고 서버를 재시작하면 담당자 로그인을 사용할 수 있습니다. 비밀번호를 설정하지 않으면 담당자 인증은 닫힌 상태입니다. 설정·토큰을 커밋하거나 Vite 변수로 만들지 않습니다. `OFFICER_PASSWORD_SCRYPT`가 있으면 일반 비밀번호 대신 `32자리 hex salt:128자리 hex scrypt 결과`를 확인합니다. scrypt는 Node `scryptSync(password,salt,64)` 형식입니다.

현재는 서버 관리자가 지정한 담당자 계정 1개를 지원합니다. 8시간짜리 난수 Bearer 세션을 발급하고 브라우저 메모리와 서버 메모리에만 보관합니다. 로그아웃·만료·서버 재시작 후에는 다시 로그인합니다. 공개 열람과 담당자 수정 권한은 서버에서 구분하며 계정/비밀번호 로그인 시도와 일반 변경 요청에는 별도 제한을 둡니다. 여러 담당자의 개별 계정과 조직 SSO는 별도 확장 범위입니다.

## HTTPS 서버 배포

저장소에는 Dockerfile, `compose.yaml`, Caddyfile이 있습니다. 서버 운영 권한과 연결할 도메인을 확보한 뒤 아래 설정을 작성합니다. 이 작업으로 자동 생성되는 공개 서버는 없습니다.

1. `.env.server.example`을 `.env.server`로 복사합니다.
2. `PUBLIC_HOST`에 해당 서버를 가리키는 실제 호스트명을 입력합니다. 80/443 포트와 DNS가 Caddy에 도달해야 합니다.
3. `VITE_KAKAO_MAP_JS_KEY`에 해당 공개 도메인이 등록된 브라우저 키를 넣습니다.
4. `OFFICER_USERNAME`, 충분히 긴 `OFFICER_PASSWORD` 또는 `OFFICER_PASSWORD_SCRYPT`를 설정합니다.
5. `COMMUNITY_ALLOWED_ORIGIN`에 허용할 웹 원본을 쉼표로 나열합니다. 예: GitHub Pages 원본인 `https://yg23191.github.io`. 경로와 끝 슬래시를 넣지 않습니다. 같은 호스트에서 제공하는 UI 요청도 허용됩니다.
6. 범죄주의구간이 필요하면 `SAFEMAP_SERVICE_KEY`, 추가 공식 시설 API는 해당 서버용 키를 설정합니다. 키가 없어도 저장소의 8,857개 보안등 공개 좌표를 추정에 사용할 수 있습니다.

```powershell
docker compose --env-file .env.server up -d --build
```

Caddy가 HTTPS를 제공하고 API 컨테이너는 외부로 직접 노출하지 않습니다. SQLite는 `reports` 영구 볼륨에 저장합니다. 공개 지도, Worker, API를 같은 도메인에서 제공하려면 빌드 시 `VITE_COMMUNITY_API_URL`을 비워 둡니다. 인터넷에 공개한 서버는 HTTPS가 있어야 위치·방향 권한을 정상적으로 사용할 수 있습니다.

데이터 백업에는 SQLite 기본 파일 외 WAL 파일도 관련됩니다. 서비스를 중지한 뒤 영구 볼륨을 일관되게 백업하거나 SQLite 백업 API를 사용합니다. `docker compose down -v`는 영구 데이터를 삭제하므로 운영에서 사용하지 않습니다. 지도·API 응답을 바꿀 때 서버와 보행망 파일을 같은 버전으로 배포합니다.

## GitHub Pages에서 외부 API 연결

GitHub Pages는 정적 파일만 실행하므로 SQLite 서버를 그 안에서 실행할 수 없습니다. 위와 같이 별도 HTTPS 서버를 운영하고 저장소 Actions 변수 `VITE_COMMUNITY_API_URL`을 실제 API 원본으로 설정한 다음 다시 빌드·배포합니다. 경로 `/api/community`를 붙이지 않은 원본 주소를 넣습니다. 서버 `COMMUNITY_ALLOWED_ORIGIN`에는 `https://yg23191.github.io`를 등록합니다. 기존 Actions 변수 `VITE_KAKAO_MAP_JS_KEY`를 계속 사용합니다.

`VITE_*`는 빌드 시 브라우저에 공개됩니다. 담당자 비밀번호·SafeMap 키·시설 API 키를 `VITE_*`로 만들지 않습니다. 서버 주소만 설정하고 서버가 내려가 있으면 공유 기능은 미연결로 표시되며 성공으로 위장하지 않습니다.

## 생활안전지도 범죄주의구간 연결 확인

공식 서비스는 [범죄주의구간(전체)](https://www.safemap.go.kr/opna/data/dataViewRenew.do?objtId=205)이며 `IF_0087_WMS`를 서버에서 호출합니다. 발급된 키는 로컬 `.env.local`의 `SAFEMAP_SERVICE_KEY`에, 공개 서버에서는 `.env.server`의 같은 이름에 설정합니다. 키 발급은 [공식 인증키 발급 화면](https://www.safemap.go.kr/opna/crtfc/keyAgreeRenew.do)을 사용합니다. 키는 브라우저용 `VITE_*` 변수나 채팅에 넣지 않습니다.

`npm.cmd run check:safemap`은 실행 앱과 같은 프록시 함수로 실제 완산구 일부의 512×512 PNG를 요청하고 `test-results/safemap/wansan-crime-map.png`에 저장합니다. 키 누락·응답 오류·잘못된 이미지 크기는 실패로 보고하며 키와 인증 쿼리는 출력하지 않습니다. 이 명령의 성공은 이미지 응답을 확인한 것이며 지도 위치 정합성은 실제 화면에서도 확인해야 합니다.

키 설정 후 Node 공유 서버를 재시작하고 앱을 새로고침합니다. `GET /api/community/settings`의 `safemap`이 `true`이면 화면의 `공식 범죄주의구간`을 켤 수 있습니다. 지도 이동·확대 시 보이는 완산구 범위를 다시 요청합니다. 실제 응답이 실패하면 지도 오류를 안내합니다. 공개 사이트에서는 별도 HTTPS API 서버와 `VITE_COMMUNITY_API_URL` 연결도 필요합니다.

## API

| 요청 | 기능 / 권한 |
| --- | --- |
| GET `/api/community/settings` | 기존 키 가용성·구간 제보·담당자 로그인 설정 여부 |
| GET/POST `/api/community/reports` | 기존 20 m 점 제보 호환 |
| POST `/api/community/segments` | 도로 ID·미터 범위·사유·클라이언트 생성 UUID 등록 |
| GET `/api/community/segments/mine` | 해당 브라우저 소유 제보 조회 |
| PATCH/DELETE `/api/community/segments/:id` | 소유 브라우저만 수정·삭제 |
| GET `/api/community/rankings?from=YYYY-MM-DD&to=YYYY-MM-DD&binMeters=10` | 한국 날짜 기준 포함 범위의 구간 집계 |
| GET `/api/community/rankings.csv` / `rankings.geojson` | 동일 쿼리로 목록·도형 내보내기 |
| GET `/api/community/reviews` | 공유 실측·검토 기록 조회 |
| POST `/api/community/officer/login` / `officer/logout` | 담당자 세션 발급·폐기 |
| PUT `/api/community/reviews` | Bearer 인증과 `expectedVersion` 검증 후 검토 수정 |
| GET `/api/community/officer/audit` | 인증된 담당자의 최근 변경 이력 조회 |
| GET `/api/community/crime-map` / `jeonju-lamps` | 기존 공식 지도·시설 API 프록시 |

구간 제보에는 `networkVersion: "wansan-walking-v1"`, `id`, `reason: "dark" | "uneasy" | "both"`, `parts: [{edgeId,start,end}]`를 보냅니다. `X-Report-Client` 헤더에는 브라우저가 생성해 보관하는 64자리 난수 자격값을 사용하며 서버는 해시만 저장합니다. 등록일은 서버가 정합니다. 현재 GPS·휴대폰 방향 필드는 받지 않습니다. 제보 사유·도로 ID·완산구 경계·길이·요청 크기는 서버에서 검증합니다.

검토 기록의 시설 상태는 구간에 대한 담당자의 관찰입니다. 시설 ID가 특정되지 않은 구간 상태만으로 주변 모든 조명을 고장 처리하지 않습니다. 개별 시설 상태를 모델에 연결하려면 시설 ID가 있는 확인 자료가 필요합니다.
