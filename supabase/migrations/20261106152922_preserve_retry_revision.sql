create or replace function mk_private.commit_state(p_scope text,p_revision bigint,p_data jsonb,p_request uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare member public.mk_members; current_revision bigint; old_request public.mk_audit;
begin
 if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
 select * into member from public.mk_members where user_id=auth.uid() and active;
 if not found or member.role='report' or (member.scope<>'*' and member.scope<>p_scope) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
 if jsonb_typeof(p_data)<>'object' or octet_length(p_data::text)>=16777216 then raise exception 'INVALID_STATE'; end if;
 select revision into current_revision from public.mk_spaces where id=p_scope for update;
 if not found then raise exception 'UNKNOWN_SCOPE'; end if;
 select * into old_request from public.mk_audit where request_id=p_request;
 if found then
   if old_request.actor<>auth.uid() or old_request.scope<>p_scope then raise exception 'FORBIDDEN' using errcode='42501'; end if;
   return old_request.revision;
 end if;
 if current_revision<>p_revision then raise exception 'REVISION_CONFLICT' using errcode='40001'; end if;
 update public.mk_spaces set data=p_data,revision=revision+1,updated_at=now() where id=p_scope returning revision into current_revision;
 insert into public.mk_audit(request_id,scope,actor,revision) values(p_request,p_scope,auth.uid(),current_revision);
 return current_revision;
end $$;
