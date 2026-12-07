# 상담정보 보유기간 정리 — 운영 적용 절차

> **중요:** 이 문서는 운영 적용 전 확인 절차다. 아래 SQL은 읽기 전용 영향도 확인 쿼리와, 별도 승인 후 실행할 크론 등록 예시를 구분한다. 마이그레이션만 적용해서는 자동 삭제가 시작되지 않는다.

## 1. 적용 전 필수 절차

1. 운영 DB 백업을 확보하고 복구 가능 여부를 확인한다. 백업 생성 시각, 보유 만료일, 폐기 책임자 및 실제 폐기 확인 방법을 함께 기록한다. 운영 점검용 사전 백업도 무기한 보관하지 않으며, 만료 시 책임자가 폐기 여부를 확인한다. 백업 보유기간은 서비스 플랜·PITR 설정의 실제 값으로 확정한다.
2. 스키마 마이그레이션 적용 후, 크론 등록 전 아래 읽기 전용 쿼리를 실행해 상태별 전체 건수와 1년 초과 삭제 후보 및 기준일 누락 건을 확인한다. 이 결과(상태별 총 건수, 삭제 후보 수, 기준일 누락 수, 확인 시각)를 개인정보 내용 없이 접근 제한된 운영 기록에 보관한다. 승인·검토에 며칠이 걸릴 수 있으므로, **크론 등록 당일 스케줄 등록 직전에도 동일 집계를 다시 실행**하고 그 시각을 등록 기준 스냅샷으로 기록한다. 최초 스냅샷과 등록 직전 스냅샷 사이에 새로 보유기간이 경과한 건은 별도로 구분해, 첫 실행 기대 삭제 수를 '등록 직전 삭제 후보 수 + 등록 직전부터 첫 실행 전까지 새로 기한이 찬 건수'로 해석한다.
3. 결과를 사율 담당자에게 공유하고, 보존 의무·분쟁 대응·업무상 보존 필요가 있는지 확인한다.
4. 삭제 후보가 1건이라도 있으면 개별 목록과 백업 보관 여부를 확인하고, 명시적 승인 전에는 크론을 등록하지 않는다.
5. Supabase migration history, 실제 컬럼 타입, `created_at` 기본값·NOT NULL, `status` NULL 가능성, 기존 RPC 권한을 별도로 확인한다.
6. Supabase/Resend의 실제 데이터 처리·저장 국가, 국외 이전 시점·방법·법적 근거, 수탁사 재위탁 및 보존 조건을 공식 문서·계약으로 확인하고 필요한 국외 이전 고지 여부를 개인정보 전문가와 검토한다. Resend의 발송 본문·이벤트 로그 보유 여부와 삭제 절차도 별도로 확인한다. Supabase의 자동 백업·PITR 등 백업 유형별 보존기간, 백업 내 삭제 데이터의 잔존 기간 및 복구·만료 정책도 확인한다. `contact@sayulaw.co.kr` 수신 메일함 제공자의 업체명, 위탁·국외 이전 여부, 메일함·휴지통·아카이브·백업 보존기간과 삭제 절차도 확인한다. 확인 전에는 데이터베이스 삭제가 모든 백업·로그 사본의 즉시 삭제를 뜻한다고 안내하지 않는다. **백업 복구가 발생하면 과거 파기 완료 데이터가 되살아날 수 있으므로, 서비스 재개 전에 삭제 대상과 법적 보존 대상 여부를 다시 집계하고, 승인된 파기를 재적용한 뒤 재집계 결과를 확인한다. 법적 보존·분쟁 보전 대상은 파기 함수가 일괄 삭제하지 않도록 별도 보호 방안을 먼저 마련한다.**
7. 홈페이지 배포 직전에 `privacy.html`의 시행일과 개정일을 실제 공개일(연·월·일)로 확정한다. 확정되지 않은 처리방침 변경본은 공개하지 않는다. PR #2에서는 처리방침 문구가 확정되기 전까지 `privacy.html`을 변경하지 않고 기존 공개본을 유지한다.
8. 이메일 수신함 정리 담당자와 대체 담당자를 실명 또는 직책으로 지정하고, 매월 점검일을 캘린더에 등록한다. 담당자 미지정 상태에서는 이메일 보유기간 관리가 준비된 것으로 간주하지 않는다.
9. Edge Function은 기존 공개 접수를 유지하기 위해 `CONSULTATION_INTAKE_ENABLED`가 `false`일 때만 HTTP 503으로 접수를 중지한다. 기본값(Secret 미설정)은 기존 운영 v4와 동일하게 접수를 허용한다. 긴급 중지 시 Supabase Dashboard의 Edge Function Secrets에서 값을 `false`로 설정한다. 새 Edge Function은 현재 v4 프런트엔드가 보내는 `상담 희망일 / 상담 희망내용 / 상담 방식` 형식도 파싱하므로, 데이터 유실 없이 Edge Function을 먼저 배포한 뒤 프런트를 배포한다.
10. Edge Function의 IP 제한은 Supabase 공식 문서의 [IP forwarding 안내](https://supabase.com/docs/guides/auth/rate-limits/ip-forwarding)와 [Edge Function 사용자 위치 예제](https://github.com/supabase/supabase/tree/master/examples/edge-functions/supabase/functions/location)에서 `X-Forwarded-For`를 클라이언트 IP 확인에 사용하는 방식과 일치한다. 현재 v4와 PR 코드 모두 첫 값을 사용한다. 운영 환경에 위조 헤더를 보내는 테스트는 하지 않는다. 이 문서 근거는 Supabase 호스팅 경로에 대한 정적 근거이며, 별도 프록시·커스텀 도메인 경로에서의 헤더 변형까지 실측한 것은 아니다. 운영 로그 또는 승인된 스테이징으로 경로가 달라지는 사실이 확인되면 별도 수정한다.

## 2. 읽기 전용 영향도 확인 SQL

다음 쿼리는 행을 변경하거나 삭제하지 않는다.

```sql
select
  coalesce(status, '<NULL>') as status,
  count(*) as total_rows,
  count(*) filter (
    where status = 'done'
      and coalesce(retention_anchor_at, created_at)
        <= now() - interval '1 year'
  ) as eligible_for_deletion,
  count(*) filter (
    where retention_anchor_at is null and created_at is null
  ) as missing_both_retention_dates
from public.inquiries
group by status
order by status nulls last;

select
  id,
  status,
  created_at,
  purpose_completed_at,
  retention_anchor_at
from public.inquiries
where status = 'done'
  and coalesce(retention_anchor_at, created_at)
    <= now() - interval '1 year'
order by created_at asc;
```

두 번째 쿼리는 상담 개인정보를 포함할 수 있으므로 결과 접근을 최소화하고 외부 공유를 금지한다. 필요한 경우 행 수만 집계해 공유한다. 마이그레이션 직후의 누락 건수가 0건이어도 이후 우회 INSERT 가능성이 있으므로 크론 첫 실행 후와 정기 운영 점검 때 누락 건수를 다시 확인한다.

## 3. 크론 등록 — 별도 승인 후에만 실행

**이 단계는 마이그레이션에 포함되어 있지 않다.** 백업, 영향도 확인, 보존 의무 검토 및 담당자 승인이 끝난 뒤에만 별도 실행한다.

```sql
create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule(
  'sayul-consultation-retention-cleanup',
  '*/15 * * * *',
  'select public.purge_expired_consultation_data();'
);
```

등록 직후 다음 읽기 전용 쿼리로 작업 등록 상태를 확인한다.

```sql
select jobid, jobname, schedule, command, active
from cron.job
where jobname = 'sayul-consultation-retention-cleanup';

-- 크론 실행 역할과 파기 함수 소유자 및 실행 권한을 확인한다.
select
  j.jobid,
  j.username as cron_execution_role,
  pg_get_userbyid(p.proowner) as purge_function_owner,
  has_function_privilege(j.username, p.oid, 'EXECUTE') as cron_role_can_execute
from cron.job j
join pg_proc p on p.oid = 'public.purge_expired_consultation_data()'::regprocedure
where j.jobname = 'sayul-consultation-retention-cleanup';
```

마이그레이션 적용 후 함수 실행 권한도 읽기 전용으로 확인한다. 아래 결과에서 파기 함수는 `PUBLIC`, `anon`, `authenticated`, `service_role` 모두 실행 불가여야 하며, 접수 RPC는 `service_role` 실행이 가능해야 한다.

```sql
select
  has_function_privilege('anon', 'public.purge_expired_consultation_data()', 'EXECUTE') as anon_can_purge,
  has_function_privilege('authenticated', 'public.purge_expired_consultation_data()', 'EXECUTE') as authenticated_can_purge,
  has_function_privilege('service_role', 'public.purge_expired_consultation_data()', 'EXECUTE') as service_role_can_purge,
  has_function_privilege('service_role', 'public.submit_consultation(text,text,text,text,text,text,text)', 'EXECUTE') as service_role_can_submit;

select
  p.oid::regprocedure as function_name,
  coalesce(r.rolname, 'PUBLIC') as grantee,
  x.privilege_type,
  x.is_grantable
from pg_proc p
cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
left join pg_roles r on r.oid = x.grantee
where p.oid in (
  'public.purge_expired_consultation_data()'::regprocedure,
  'public.submit_consultation(text,text,text,text,text,text,text)'::regprocedure
)
  and x.privilege_type = 'EXECUTE'
order by function_name, grantee;
```

크론의 `cron_execution_role`이 함수 소유자와 일치하거나 해당 함수의 실행 권한을 보유해야 한다. 현재 프로젝트의 실제 역할은 운영 DB에서 별도로 확인하기 전까지 미확인이다.

첫 실행 이후에는 다음 읽기 전용 쿼리로 실행 성공·실패를 확인한다.

```sql
select jobid, status, start_time, end_time, return_message
from cron.job_run_details
where jobid in (
  select jobid from cron.job
  where jobname = 'sayul-consultation-retention-cleanup'
)
order by start_time desc
limit 10;
```

실행 상태가 성공으로 표시되는 것만으로 실제 삭제가 완료됐다고 판단하지 않는다. 첫 실행 직후 2절의 삭제 후보 집계 쿼리를 다시 실행해 잔여 후보 수를 확인하고, 1절 2번에서 보관한 **크론 등록 직전 스냅샷**과 비교해 상태별 총 건수 및 삭제 후보의 전후 차이를 담당자가 기록한다. 최초 스냅샷과 크론 등록 직전 스냅샷 사이에 새로 기한이 찬 건수를 반영해 기대 삭제 수를 해석한다. `cron.job_run_details` 접근 권한과 로그 보존 설정도 운영환경에서 확인한다.

## 4. 상태 변경 및 보유기간 기준

- 완료 처리 시점에 `purpose_completed_at` 및 `retention_anchor_at`을 기록한다.
- 완료 상태에서 다른 상태로 되돌리면 `retention_anchor_at`을 되돌린 시점으로 갱신한다. 오래된 `created_at`만을 근거로 즉시 삭제되지 않도록 하기 위함이다.
- 기존 데이터의 `retention_anchor_at`은 마이그레이션 시 접수일(`created_at`)로 초기화한다. `created_at`이 비어 있는 기존 행은 마이그레이션 시점부터 보수적으로 1년을 계산한다.
- 신규 상담은 `submit_consultation`에서 `retention_anchor_at`을 접수 시각으로 명시해 저장한다. 컬럼 기본값도 설정해 다른 INSERT 경로 및 구 Edge Function으로 일시 복귀하는 경우의 기준일 누락을 방어한다.
- NULL 상태도 동일한 기준으로 누락 없이 평가한다.
- 처리 완료(`status = 'done'`) 상담만 처리 완료 시점부터 1년 경과 후 자동 파기한다. 신규·연락 완료 상태는 목적이 완료되지 않은 것으로 보고 자동 파기 대상에서 제외한다.
- `legal_hold = true`인 상담은 보유기간이 지났더라도 자동 파기 함수에서 제외한다. 관리자 화면의 법적 보존 설정은 실제 법적 보존·분쟁 대응 필요성을 확인한 담당자만 변경하며, 해제 전에도 보존 필요성이 종료됐는지 확인한다.

## 5. 이메일 수신함 수동 점검

DB 자동 정리와 이메일 수신함·발송 서비스 로그·백업 정리는 별개다. 이메일 보유기간을 실제로 준수하려면 아래 절차를 운영 책임자에게 배정하고 누락 없이 수행해야 한다. 월간 점검에는 메일함의 최근 삭제·정리 수행 여부뿐 아니라 휴지통·스팸함·아카이브 비우기, 백업·로그 만료 예정일 및 실제 만료 확인도 포함한다.

- 완료 상담 이메일: 상담 목적 달성일부터 11개월이 지난 이메일을 점검·삭제
- 미처리 상담 이메일: 접수일부터 11개월이 지난 이메일을 점검·삭제
- 점검 담당자와 대체 담당자를 지정하고 매월 정해진 날짜에 수행
- 점검일을 놓친 경우 다음 월간 일정까지 기다리지 말고 즉시 보충 점검
- 기준일이 지난 이메일의 메일함 삭제 여부 및 점검 완료 사실을 상담 내용 복제 없이 기록
- 메일함뿐 아니라 휴지통·스팸함·아카이브·첨부파일 보관 영역을 점검하고, 보존 의무가 없는 항목은 제공자 정책에 맞춰 완전 삭제하거나 자동 만료되도록 설정
- 백업·아카이브 사본의 만료일과 실제 폐기 여부를 제공자 설정 또는 계약으로 확인하고, 월간 점검 기록에 결과만 남김
- Resend 발송 본문·이벤트 로그와 메일함 백업 사본의 보존·순환 정책 및 삭제 일정을 별도로 확인

월 1회 수동 점검만으로는 담당자 누락이나 장기 지연 시 1년 이내 삭제를 기술적으로 보장할 수 없다. 가능한 경우 메일 제공자의 자동 보존·삭제 규칙을 우선 사용하고, 자동화가 불가능하면 실제 점검 주기와 누락 가능성을 반영한 최대 보유기간을 개인정보 전문가와 확정한 뒤 처리방침에 명시한다. 11개월은 삭제 점검을 시작하는 시점이지, 그 자체로 최대 보유기간을 보장하는 값이 아니다. 점검 담당자·대체 담당자·일정이 정해지지 않았거나 자동 보존 규칙 및 최대 보유기간이 확정되지 않았다면 이 항목은 운영 준비 미완료이며, 처리방침을 공개하지 않는다.

## 6. 크론 중지 기간 및 롤백 시 주의

크론 중단은 자동 알림이 별도로 설정·검증되기 전까지 **매 영업일 담당자가 `cron.job`의 `active` 상태와 `cron.job_run_details`의 가장 최근 성공 실행 시각을 직접 확인**해 감지한다. 15분 주기 작업에서 마지막 성공 시각이 30분을 초과하면 즉시 장애로 간주하고 개인정보 책임자에게 알린다. 중단 사실을 발견한 담당자는 즉시 개인정보 책임자에게 알리고, 늦어도 당일 안에 수동 삭제 대상 집계를 확인한다. 자동 파기는 발견 당일 복구를 원칙으로 하며, 당일 복구할 수 없으면 같은 영업일 안에 승인된 수동 파기 일정을 실행하고 매 영업일 재집계한다. 당일 안에 복구 또는 승인된 수동 파기를 완료할 수 없으면 개인정보 책임자에게 즉시 상향 보고하고 상담 접수 일시 중지 등 위험 완화 조치를 결정한다.

승인된 수동 파기는 DB 소유자 등 권한 있는 운영자가 아래와 같이 실행할 수 있으나, 실행 전 백업·대상 건수·보존 의무를 확인하고 별도 승인을 받아야 한다. 일반 사용자나 Edge Function에서 이 함수를 호출하지 않는다.

```sql
-- 권한 있는 DB 소유자/운영자만, 별도 승인 후 실행
select public.purge_expired_consultation_data();
```

수동 파기 실행 후에는 삭제 후보 재집계와 전후 건수 기록을 남긴다. 자동 파기가 재개될 때까지의 대응 방침을 개인정보 책임자와 검토·기록하고, 자동 파기가 장기간 중단된 상태를 정상 운영으로 간주하지 않는다.

크론을 등록한 이후 롤백하는 경우, 코드나 함수 롤백보다 먼저 크론을 중지한다.

```sql
select cron.unschedule('sayul-consultation-retention-cleanup');
```

이미 삭제된 상담 데이터는 단순 롤백으로 복구되지 않는다. 백업에서 복구해야 한다. 백업에서 복구하는 경우 삭제했던 개인정보가 다시 나타날 수 있으므로, **서비스 재개 전에** 복구된 데이터의 삭제 후보를 다시 집계하고 보존 의무·분쟁 보전 대상 여부를 확인한 뒤 승인된 파기를 재적용하고 재집계 결과를 검증한다. 운영 중인 크론의 실제 job id와 실행 이력을 확인한 뒤 중지 여부를 검증한다.

크론 중지와 백업 확인이 끝난 뒤에만 함수·트리거 제거를 검토한다. 예시(실제 운영 객체를 확인한 후 적용):

```sql
drop trigger if exists set_inquiry_purpose_completed_at on public.inquiries;
drop function if exists public.set_inquiry_purpose_completed_at();
drop function if exists public.purge_expired_consultation_data();
```

컬럼 제거는 기존 데이터와 관리자 화면 의존성을 확인한 후 별도 승인 없이 수행하지 않는다. **양방향 버전 불일치 모두 접수 문제를 일으킨다.** 새 프런트엔드는 희망일·상담 방식을 별도 필드로 보내지만 v4 Edge Function은 해당 필드를 읽지 않으므로 접수 자체는 진행되고 두 정보가 조용히 유실될 수 있다. 반대로 구 프런트엔드는 두 필드를 보내지 않으므로 새 Edge Function이 필수값 검증에서 접수를 거절한다. v4 호환 프런트엔드의 기준은 PR #1 병합 커밋 `477f5f94b3ed082c76ea03e7f489ce1a0426a793`의 `index.html`이다(해당 시점의 배포 소스와 동일한지 롤백 전 재확인).

새 Edge Function에서는 `CONSULTATION_INTAKE_ENABLED`를 `false`로 설정하면 HTTP 503으로 접수를 중지할 수 있다. 단, v4로 Edge Function을 되돌리면 이 환경변수 확인 코드도 사라진다. **v4로 되돌리는 동안에도 서버 측 차단을 유지해야 하므로**, 롤백 전에 아래 RPC 권한 회수 절차를 별도 승인받아 실행한다. 이 비상 차단은 v4의 기존 RPC와 신규 RPC 양쪽을 막으며, 구버전 함수에서는 일반 서버 오류(503이 아닐 수 있음)로 표시된다. 실제 운영 적용 전 함수 시그니처와 권한을 확인한다.

```sql
-- 별도 승인 후 실행: 구·신 Edge Function의 접수 RPC 호출을 모두 차단
revoke execute on function public.check_consultation_rate_limit(text, text) from service_role;
revoke execute on function public.submit_consultation(text, text, text, text, text, text, text) from service_role;
```

호환되는 Edge Function과 프런트엔드 배포가 확인되고 접수 재개 승인을 받은 뒤에만 권한을 복구한다.

```sql
-- 별도 승인 후 실행: 두 RPC의 기존 service_role 권한을 복구
 grant execute on function public.check_consultation_rate_limit(text, text) to service_role;
 grant execute on function public.submit_consultation(text, text, text, text, text, text, text) to service_role;
```

롤백 전에는 접수 일시 중지 화면/버전을 먼저 준비해 폼 제출을 비활성화하고 사용자에게 일시 중지 안내를 표시한 뒤 배포·캐시 반영을 확인한다. 캐시된 구·신 프런트엔드의 직접 요청까지 차단할 수 있는 서버 측 일시 중지 수단이 마련되어 있지 않다면 롤백 절차는 준비 완료로 간주하지 않는다. 이후 Edge Function과 프런트를 호환 버전 쌍으로 함께 되돌리고, 두 배포와 캐시 상태를 확인한 뒤 접수를 재개한다.
