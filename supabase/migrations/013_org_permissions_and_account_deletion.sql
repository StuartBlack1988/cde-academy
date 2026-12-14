-- Organisation admins get separate permissions, and people can delete their own account.

-- What each organisation admin may do. Existing admins keep everything.
alter table public.organisation_members
  add column permissions text[] not null
    default array['buy_seats', 'invite_learners', 'view_reports', 'org_settings']::text[],
  add constraint organisation_members_permissions_valid
    check (permissions <@ array['buy_seats', 'invite_learners', 'view_reports', 'org_settings']::text[]);

-- A deleted account keeps its row (orders, invoices and refunds point at it) with the
-- personal details wiped and the login closed.
alter table public.profiles
  add column deleted_at timestamptz;

-- Course access closed because the learner deleted their account.
alter type public.revoke_reason add value if not exists 'account_deleted';
