# 상담정보 보유기간 정리 — 운영 적용 절차

> **중요:** 이 문서는 운영 적용 전 확인 절차다. 아래 SQL은 읽기 전용 영향도 확인 쿼리와, 별도 승인 후 실행할 크론 등록 예시를 구분한다. 마이그레이션만 적용해서는 자동 삭제가 시작되지 않는다.

## 1. 적용 전 필수 절차

1. 운영 DB 백업을 확보하고 복구 가능 여부를 확인한다.
2. 스키마 마이그레이션 적용 후, 크론 등록 전 아래 읽기 전용 쿼리를 실행해 상태별 전체 건수와 1년 초과 삭제 후보 및 기준일 누락 건을 확인한다.
3. 결과를 사율 담당자에게 공유하고, 보존 의무·분쟁 대응·업무상 보존 필요가 있는지 확인한다.
4. 삭제 후보가 1건이라도 있으면 개별 목록과 백업 보관 여부를 확인하고, 명시적 승인 전에는 크론을 등록하지 않는다.
5. Supabase migration history, 실제 컬럼 타입, `created_at` 기본값·NOT NULL, `status` NULL 가능성, 기존 RPC 권한을 별도로 확인한다.
6. Supabase/Resend의 실제 데이터 처리·저장 국가, 국외 이전 시점·방법·법적 근거, 수탁사 재위탁 및 보존 조건을 공식 문서·계약으로 확인하고 필요한 국외 이전 고지 여부를 개인정보 전문가와 검토한다. Resend의 발송 본문·로그 보유 여부와 삭제 절차도 별도로 확인한다.
7. 홈페이지 배포 직전에 `privacy.html`의 시행일을 실제 공개일(연·월·일)로 확정한다. 현재의 '게시된 날' 문구를 그대로 둔 채 배포하지 않는다.
8. 이메일 수신함 정리 담당자와 대체 담당자를 실명 또는 직책으로 지정하고, 매월 점검일을 캘린더에 등록한다. 담당자 미지정 상태에서는 이메일 보유기간 관리가 준비된 것으로 간주하지 않는다.
9. Edge Function의 IP 제한이 실제로 신뢰할 수 있는 클라이언트 IP를 기준으로 동작하는지 확인한다. `x-forwarded-for` 첫 값을 그대로 신뢰해도 되는지는 Supabase/플랫폼의 프록시 동작을 확인한 뒤 결정하며, 클라이언트가 임의로 지정할 수 있는 헤더라면 플랫폼이 보장하는 IP 헤더로 교체한다.

## 2. 읽기 전용 영향도 확인 SQL

다음 쿼리는 행을 변경하거나 삭제하지 않는다.

```sql
select
  coalesce(status, '<NULL>') as status,
  count(*) as total_rows,
  count(*) filter (
    where coalesce(retention_anchor_at, created_at)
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
where coalesce(retention_anchor_at, created_at)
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
```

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

실행 상태가 성공으로 표시되는 것만으로 실제 삭제가 완료됐다고 판단하지 않는다. 첫 실행 직후 2절의 삭제 후보 집계 쿼리를 다시 실행해 잔여 후보 수를 확인하고, 삭제 전후 건수 차이를 담당자가 기록한다. `cron.job_run_details` 접근 권한과 로그 보존 설정도 운영환경에서 확인한다.

## 4. 상태 변경 및 보유기간 기준

- 완료 처리 시점에 `purpose_completed_at` 및 `retention_anchor_at`을 기록한다.
- 완료 상태에서 다른 상태로 되돌리면 `retention_anchor_at`을 되돌린 시점으로 갱신한다. 오래된 `created_at`만을 근거로 즉시 삭제되지 않도록 하기 위함이다.
- 기존 데이터의 `retention_anchor_at`은 마이그레이션 시 접수일(`created_at`)로 초기화한다. `created_at`이 비어 있는 기존 행은 마이그레이션 시점부터 보수적으로 1년을 계산한다.
- 신규 상담은 `submit_consultation`에서 `retention_anchor_at`을 접수 시각으로 명시해 저장한다. 컬럼 기본값도 설정해 다른 INSERT 경로 및 구 Edge Function으로 일시 복귀하는 경우의 기준일 누락을 방어한다.
- NULL 상태도 동일한 기준으로 누락 없이 평가한다.

## 5. 이메일 수신함 수동 점검

DB 자동 정리와 이메일 수신함·발송 서비스 로그·백업 정리는 별개다. 이메일 보유기간을 실제로 준수하려면 아래 절차를 운영 책임자에게 배정하고 누락 없이 수행해야 한다.

- 완료 상담 이메일: 상담 목적 달성일부터 11개월이 지난 이메일을 점검·삭제
- 미처리 상담 이메일: 접수일부터 11개월이 지난 이메일을 점검·삭제
- 점검 담당자와 대체 담당자를 지정하고 매월 정해진 날짜에 수행
- 점검일을 놓친 경우 다음 월간 일정까지 기다리지 말고 즉시 보충 점검
- 기준일이 지난 이메일의 메일함 삭제 여부 및 점검 완료 사실을 상담 내용 복제 없이 기록
- Resend 발송 본문·이벤트 로그와 메일함 백업 사본의 보존·순환 정책 및 삭제 일정을 별도로 확인

월 1회 수동 점검만으로는 담당자 누락이나 장기 지연 시 1년 이내 삭제를 기술적으로 보장할 수 없다. 가능한 경우 메일 제공자의 자동 보존·삭제 규칙을 우선 사용하고, 자동화가 불가능하면 처리방침의 보유기간 문구를 실제 운영 통제 수준에 맞게 확정한 뒤 게시한다. 점검 담당자·대체 담당자·일정이 정해지지 않았거나 자동 보존 규칙이 확인되지 않았다면 이 항목은 운영 준비 미완료다.

## 6. 크론 중지 기간 및 롤백 시 주의

크론이 중지된 기간에는 처리방침에 기재한 자동 파기가 수행되지 않는다. 중지 기간이 발생하면 담당자는 즉시 수동으로 삭제 대상 집계를 확인하고, 승인된 절차에 따라 파기를 수행하거나, 자동 파기가 재개될 때까지의 대응 방침을 개인정보 책임자와 검토·기록해야 한다. 자동 파기가 장기간 중단된 상태를 정상 운영으로 간주하지 않는다.

크론을 등록한 이후 롤백하는 경우, 코드나 함수 롤백보다 먼저 크론을 중지한다.

```sql
select cron.unschedule('sayul-consultation-retention-cleanup');
```

이미 삭제된 상담 데이터는 단순 롤백으로 복구되지 않는다. 백업에서 복구해야 한다. 운영 중인 크론의 실제 job id와 실행 이력을 확인한 뒤 중지 여부를 검증한다.

크론 중지와 백업 확인이 끝난 뒤에만 함수·트리거 제거를 검토한다. 예시(실제 운영 객체를 확인한 후 적용):

```sql
drop trigger if exists set_inquiry_purpose_completed_at on public.inquiries;
drop function if exists public.set_inquiry_purpose_completed_at();
drop function if exists public.purge_expired_consultation_data();
```

컬럼 제거는 기존 데이터와 관리자 화면 의존성을 확인한 후 별도 승인 없이 수행하지 않는다. Edge Function을 v4로 되돌릴 경우에는 기존 `check_consultation_rate_limit` RPC가 남아 있고 service_role 실행 권한이 유효한지 먼저 확인한다.
