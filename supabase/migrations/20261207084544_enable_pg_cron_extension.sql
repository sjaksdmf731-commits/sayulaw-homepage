-- Enable pg_cron; scheduling the retention job is managed separately.
create extension if not exists pg_cron with schema pg_catalog;
