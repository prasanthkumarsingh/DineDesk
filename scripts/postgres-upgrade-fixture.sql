-- Applied only to the disposable test DB after 003 and before 004.
insert into auth.users(id,email,email_confirmed_at) values('d0010000-0000-4000-8000-000000000001','upgrade-owner@example.test',now());
insert into public.restaurants values('d0020000-0000-4000-8000-000000000001','Fictional existing restaurant');
insert into public.branches values('d0030000-0000-4000-8000-000000000001','d0020000-0000-4000-8000-000000000001','Beach Road');
insert into public.restaurant_memberships values('d0020000-0000-4000-8000-000000000001','d0010000-0000-4000-8000-000000000001','owner');
insert into public.owner_branch_policy(branch_id,version,policy,active,updated_by,applied_version) values('d0030000-0000-4000-8000-000000000001',7,'{"version":7,"staff":[{"id":"existing-person","name":"Existing Mira","role":"Manager","active":true,"permissions":{"discount":{"mode":"allowed","bps":500,"paise":10000},"reprint":{"mode":"blocked"}}}]}',true,'d0010000-0000-4000-8000-000000000001',7);
