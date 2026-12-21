# GA4 관리자 통계 연동 설정

이 기능은 관리자 로그인과 `profiles.is_admin = true`를 확인한 뒤 Supabase Edge Function에서 Google Analytics Data API를 호출합니다. Google 서비스 계정 키는 브라우저나 저장소에 넣지 않습니다.

## 필요한 Google 설정

1. Google Cloud Console에서 Analytics Data API를 활성화합니다.
2. 서비스 계정을 생성하고 JSON 키를 발급합니다.
3. GA4 관리 > 속성 액세스 관리에서 서비스 계정 이메일을 **뷰어**로 추가합니다.
4. GA4 속성 ID를 확인합니다. 스트림 ID(`16594328343`)나 측정 ID(`G-NQCLFWQ852`)가 아니라 속성 ID(숫자)를 사용합니다.

## Supabase Edge Function secrets

프로젝트 `ldrkdcjffuiaaomeugfs`의 Edge Function Secrets에 아래 두 값을 등록합니다.

- `GA4_PROPERTY_ID`: GA4 속성 ID(숫자)
- `GA4_SERVICE_ACCOUNT_JSON`: 서비스 계정 JSON 전체를 한 줄 JSON으로 저장

함수는 Supabase 기본 환경 변수 `SUPABASE_URL`, `SUPABASE_ANON_KEY`를 사용합니다. 관리자 프로필은 요청자의 JWT로 조회하여 기존 본인 프로필 읽기 RLS 정책을 적용하므로 `SUPABASE_SERVICE_ROLE_KEY`를 사용하지 않습니다. 서비스 계정 JSON을 GitHub, 프런트엔드, 일반 문서에 올리지 마세요.

## 배포 및 확인

1. GA4 기본 태그와 이벤트가 포함된 홈페이지 변경을 먼저 병합·배포합니다.
2. 이 PR의 `admin-analytics` Edge Function을 Supabase에 배포합니다(`verify_jwt=true)로 유지).
3. Edge Function secrets를 설정합니다.
4. 관리자 계정으로 `/admin.html`에 로그인하고 **방문자 통계** 탭을 엽니다.
5. 최근 7일/30일/90일을 바꿔 활성 사용자, 세션, 페이지 조회, 상담 버튼 클릭, 상담 신청 완료, 유입 채널, 기기별 통계를 확인합니다.

## 보안 및 데이터 범위

- 요청의 Supabase 사용자 JWT를 검증하고 `profiles.is_admin = true`인 계정만 허용합니다.
- Google OAuth 서비스 계정 키는 Edge Function 환경변수에만 둡니다.
- 읽기 전용 Analytics scope만 요청합니다.
- 상담 신청자의 이름, 연락처, 희망일, 상담 내용은 Google Analytics API로 보내거나 관리자 통계 응답에 포함하지 않습니다.
- 이 기능은 상담 DB, RLS, 이메일 발송, Cron 또는 접수 처리 흐름을 수정하지 않습니다.

## 참고

- GA4 Data API 보고서는 속성 ID를 사용하며 `runReport`로 조회합니다.
- GA4에서 데이터가 보고서에 반영되기까지 지연이 발생할 수 있습니다.
