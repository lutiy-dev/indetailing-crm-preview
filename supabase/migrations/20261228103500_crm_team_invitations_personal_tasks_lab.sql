-- Additive employee workspace and explicit admin-invited Auth accounts (LAB).
ALTER TABLE crm_v05.staff DROP CONSTRAINT staff_role_check,
 ADD CONSTRAINT staff_role_check CHECK(role IN ('dispatcher','brigadier','employee'));
CREATE SCHEMA crm_team_lab;
REVOKE ALL ON SCHEMA crm_team_lab FROM PUBLIC,anon,authenticated;
CREATE TABLE crm_team_lab.invitations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text NOT NULL,
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 120),
 role text NOT NULL CHECK(role IN ('dispatcher','brigadier','employee')),
 requested_by uuid NOT NULL REFERENCES auth.users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'SENDING' CHECK(state IN ('SENDING','PREPARED','FAILED','UNCERTAIN')),
 auth_user_id uuid UNIQUE REFERENCES auth.users(id), finished_at timestamptz
);
CREATE UNIQUE INDEX team_invite_pending ON crm_team_lab.invitations(lower(email)) WHERE state IN ('SENDING','PREPARED','UNCERTAIN');
CREATE TABLE crm_team_lab.memberships(
 user_id uuid PRIMARY KEY REFERENCES crm_v05.staff(user_id),
 crew_id uuid NOT NULL REFERENCES crm_v05.crews(id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE crm_team_lab.tasks(
 id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES crm_v05.orders(id),
 contract_id uuid NOT NULL REFERENCES crm_v05.contracts(id),
 crew_id uuid NOT NULL REFERENCES crm_v05.crews(id), employee_id uuid NOT NULL REFERENCES crm_v05.staff(user_id),
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 160),
 instructions text NOT NULL CHECK(length(instructions)<=1000),
 state text NOT NULL DEFAULT 'ASSIGNED' CHECK(state IN ('ASSIGNED','IN_PROGRESS','REPORTED','ACCEPTED','CANCELLED')),
 progress integer NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100),
 report text NOT NULL DEFAULT '' CHECK(length(report)<=1500),
 created_by uuid NOT NULL REFERENCES auth.users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX team_tasks_employee ON crm_team_lab.tasks(employee_id,created_at);
CREATE INDEX team_tasks_order ON crm_team_lab.tasks(order_id,contract_id);
ALTER TABLE crm_team_lab.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_team_lab.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_team_lab.tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA crm_team_lab FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.crm_team_invite_begin(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e text:=lower(btrim(p->>'email')); n text:=btrim(p->>'label'); r text:=p->>'role'; i uuid;
BEGIN
 PERFORM crm_v05.require_role(ARRAY['admin']);
 IF p->'confirm' IS DISTINCT FROM 'true'::jsonb OR e IS NULL OR length(e)>180 OR e !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$' OR n IS NULL OR length(n) NOT BETWEEN 1 AND 120 OR r IS NULL OR r NOT IN ('dispatcher','brigadier','employee') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_INVITATION'; END IF;
 PERFORM 1 FROM crm_v05.settings WHERE singleton FOR UPDATE;
 IF (SELECT count(*) FROM crm_team_lab.invitations WHERE requested_by=auth.uid() AND created_at>now()-interval '1 hour')>=5 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVITE_RATE_LIMIT'; END IF;
 IF EXISTS(SELECT 1 FROM auth.users WHERE lower(email)=e) OR EXISTS(SELECT 1 FROM crm_team_lab.invitations WHERE email=e AND state IN ('SENDING','PREPARED','UNCERTAIN')) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='ACCOUNT_OR_INVITATION_EXISTS'; END IF;
 INSERT INTO crm_team_lab.invitations(email,label,role,requested_by)VALUES(e,n,r,auth.uid()) RETURNING id INTO i;
 PERFORM crm_v05.event('TEAM_INVITE_STARTED',null,jsonb_build_object('ticket_id',i,'role',r));
 RETURN jsonb_build_object('id',i,'email',e,'label',n,'role',r);
END $$;
CREATE FUNCTION public.crm_team_invite_finish(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t crm_team_lab.invitations%rowtype; u uuid; st text:=p->>'state';
BEGIN
 SELECT * INTO t FROM crm_team_lab.invitations WHERE id=(p->>'id')::uuid FOR UPDATE;
 IF NOT FOUND OR t.state<>'SENDING' OR st IS NULL OR st NOT IN ('PREPARED','FAILED','UNCERTAIN') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVITE_STATE';END IF;
 IF st='PREPARED' THEN
  u:=(p->>'user_id')::uuid;
  IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=u AND lower(email)=t.email AND created_at>=t.created_at-interval '5 seconds') OR EXISTS(SELECT 1 FROM public.crm_admins WHERE user_id=u) OR EXISTS(SELECT 1 FROM crm_v05.staff WHERE user_id=u) OR NOT EXISTS(SELECT 1 FROM public.crm_admins WHERE user_id=t.requested_by) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='INVITE_BIND_DENIED'; END IF;
  INSERT INTO crm_v05.staff(user_id,role,label,active)VALUES(u,t.role,t.label,true);
 END IF;
 UPDATE crm_team_lab.invitations SET state=st,auth_user_id=u,finished_at=now() WHERE id=t.id;
 RETURN jsonb_build_object('state',st);
END $$;
REVOKE ALL ON FUNCTION public.crm_team_invite_begin(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_team_invite_begin(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.crm_team_invite_finish(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_team_invite_finish(jsonb) TO service_role;
CREATE FUNCTION public.crm_team_flow(action text,p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r text:=crm_v05.require_role(ARRAY['admin','dispatcher','brigadier','employee']); me uuid:=auth.uid(); c uuid; emp uuid; t crm_team_lab.tasks%rowtype; o crm_v05.orders%rowtype; k crm_v05.contracts%rowtype; tid uuid; order_key uuid; v int; note text;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='PAYLOAD';END IF;
 IF r='brigadier' THEN c:=crm_v05.my_crew(); ELSIF r='employee' THEN SELECT crew_id INTO c FROM crm_team_lab.memberships WHERE user_id=me; END IF;
 CASE action
 WHEN 'session' THEN RETURN jsonb_build_object('role',r,'crew_id',c,'lab',true);
 WHEN 'invitations' THEN
  PERFORM crm_v05.require_role(ARRAY['admin']);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'label',i.label,'email',i.email,'role',i.role,'state',CASE WHEN i.state='PREPARED' AND u.email_confirmed_at IS NOT NULL THEN 'ACTIVATED' WHEN i.state='SENDING' AND i.created_at<now()-interval '2 minutes' THEN 'UNCERTAIN' ELSE i.state END,'created_at',i.created_at) ORDER BY i.created_at DESC) FROM (SELECT * FROM crm_team_lab.invitations ORDER BY created_at DESC LIMIT 100)i LEFT JOIN auth.users u ON u.id=i.auth_user_id),'[]');
 WHEN 'members' THEN
  PERFORM crm_v05.require_role(ARRAY['admin','brigadier']);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('user_id',s.user_id,'label',s.label,'active',s.active,'crew_id',m.crew_id) ORDER BY s.label) FROM crm_v05.staff s LEFT JOIN crm_team_lab.memberships m ON m.user_id=s.user_id WHERE s.role='employee' AND (r='admin' OR m.crew_id=c AND s.active)),'[]');
 WHEN 'member.assign' THEN
  PERFORM crm_v05.require_role(ARRAY['admin']); emp:=(p->>'user_id')::uuid;
  IF p->'confirm' IS DISTINCT FROM 'true'::jsonb OR NOT EXISTS(SELECT 1 FROM crm_v05.staff WHERE user_id=emp AND role='employee' AND active) OR NOT EXISTS(SELECT 1 FROM crm_v05.crews WHERE id=(p->>'crew_id')::uuid) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_MEMBER'; END IF;
  PERFORM 1 FROM crm_v05.staff WHERE user_id=emp FOR UPDATE;
  IF EXISTS(SELECT 1 FROM crm_team_lab.tasks WHERE employee_id=emp AND state NOT IN ('ACCEPTED','CANCELLED') AND crew_id<>(p->>'crew_id')::uuid) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='FINISH_TASKS_FIRST'; END IF;
  INSERT INTO crm_team_lab.memberships(user_id,crew_id)VALUES(emp,(p->>'crew_id')::uuid) ON CONFLICT(user_id) DO UPDATE SET crew_id=EXCLUDED.crew_id,updated_at=now();
  RETURN '{"ok":true}';
 WHEN 'tasks' THEN
  RETURN coalesce((SELECT jsonb_agg(z.obj) FROM (SELECT jsonb_build_object('id',tt.id,'order_id',tt.order_id,'label',tt.label,'instructions',tt.instructions,'employee_id',tt.employee_id,'employee',ss.label,'state',CASE WHEN oo.state='CANCELLED' OR oo.contract_id IS DISTINCT FROM tt.contract_id THEN 'CANCELLED' ELSE tt.state END,'progress',tt.progress,'report',tt.report,'due_on',oo.due_on,'district',oo.district,'order_summary',oo.summary,'order_state',oo.state) obj FROM crm_team_lab.tasks tt JOIN crm_v05.orders oo ON oo.id=tt.order_id JOIN crm_v05.staff ss ON ss.user_id=tt.employee_id WHERE (r IN ('admin','dispatcher') OR r='brigadier' AND tt.crew_id=c OR r='employee' AND tt.employee_id=me AND tt.crew_id=c) AND (p->>'order_id' IS NULL OR tt.order_id=(p->>'order_id')::uuid) ORDER BY tt.created_at DESC LIMIT 200) z),'[]');
 WHEN 'task.create' THEN
  PERFORM crm_v05.require_role(ARRAY['admin','brigadier']);tid:=(p->>'id')::uuid;emp:=(p->>'employee_id')::uuid;
  IF tid IS NULL OR length(btrim(coalesce(p->>'label',''))) NOT BETWEEN 1 AND 160 OR length(coalesce(p->>'instructions',''))>1000 OR p->'confirm' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_TASK';END IF;
  SELECT * INTO o FROM crm_v05.orders WHERE id=(p->>'order_id')::uuid FOR UPDATE;
  IF NOT FOUND OR o.state NOT IN ('ASSIGNED','IN_PROGRESS') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='ORDER_NOT_ACTIVE';END IF;
  SELECT * INTO k FROM crm_v05.contracts WHERE id=o.contract_id;
  IF k.id IS NULL OR (r='brigadier' AND k.crew_id IS DISTINCT FROM c) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='DENIED';END IF;
  PERFORM 1 FROM crm_v05.staff WHERE user_id=emp AND active AND role='employee' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM crm_team_lab.memberships WHERE user_id=emp AND crew_id=k.crew_id) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='EMPLOYEE_NOT_IN_CREW';END IF;
  INSERT INTO crm_team_lab.tasks(id,order_id,contract_id,crew_id,employee_id,label,instructions,created_by) VALUES(tid,o.id,k.id,k.crew_id,emp,btrim(p->>'label'),coalesce(p->>'instructions',''),me) ON CONFLICT(id) DO NOTHING;
  SELECT * INTO t FROM crm_team_lab.tasks WHERE id=tid;
  IF t.created_by<>me OR t.order_id<>o.id OR t.employee_id<>emp OR t.label<>btrim(p->>'label') OR t.instructions<>coalesce(p->>'instructions','') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='TASK_CONFLICT';END IF;
  RETURN jsonb_build_object('id',t.id,'state',t.state);
 WHEN 'task.progress','task.accept','task.cancel' THEN
  tid:=(p->>'id')::uuid;SELECT order_id INTO order_key FROM crm_team_lab.tasks WHERE id=tid;
  SELECT * INTO o FROM crm_v05.orders WHERE id=order_key FOR UPDATE;
  SELECT * INTO t FROM crm_team_lab.tasks WHERE id=tid FOR UPDATE;
  IF t.id IS NULL OR o.id IS NULL OR o.contract_id IS DISTINCT FROM t.contract_id OR o.state NOT IN ('ASSIGNED','IN_PROGRESS') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='TASK_NOT_ACTIVE';END IF;
  IF action='task.progress' THEN
   IF r<>'employee' OR t.employee_id<>me OR t.crew_id IS DISTINCT FROM c THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='DENIED';END IF;
   v:=(p->>'progress')::int;note:=btrim(coalesce(p->>'report',''));
   IF t.state NOT IN ('ASSIGNED','IN_PROGRESS') OR o.state<>'IN_PROGRESS' OR v IS NULL OR v NOT BETWEEN t.progress AND 100 OR length(note)>1500 OR (v=100 AND note='') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_PROGRESS';END IF;
   UPDATE crm_team_lab.tasks SET progress=v,state=CASE WHEN v=100 THEN 'REPORTED' ELSE 'IN_PROGRESS' END,report=note,updated_at=now() WHERE id=tid;
  ELSE
   IF r NOT IN ('admin','brigadier') OR r='brigadier' AND t.crew_id IS DISTINCT FROM c THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='DENIED';END IF;
   IF action='task.accept' AND t.state='REPORTED' THEN UPDATE crm_team_lab.tasks SET state='ACCEPTED',updated_at=now() WHERE id=tid;
   ELSIF action='task.cancel' AND t.state IN ('ASSIGNED','IN_PROGRESS','REPORTED') THEN UPDATE crm_team_lab.tasks SET state='CANCELLED',updated_at=now() WHERE id=tid;
   ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_TASK_STATE';END IF;
  END IF;
  RETURN '{"ok":true}';
 ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='UNKNOWN_ACTION';END CASE;
END $$;
REVOKE ALL ON FUNCTION public.crm_team_flow(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_team_flow(text,jsonb) TO authenticated;
-- Orders with created personal tasks cannot be reported complete before supervisor acceptance.
CREATE FUNCTION crm_team_lab.check_order_tasks() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.state IN ('REPORT','COMPLETE') AND OLD.state IS DISTINCT FROM NEW.state AND EXISTS(SELECT 1 FROM crm_team_lab.tasks WHERE order_id=NEW.id AND contract_id=NEW.contract_id AND state NOT IN ('ACCEPTED','CANCELLED')) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='PERSONAL_TASKS_NOT_ACCEPTED'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm_team_lab.check_order_tasks() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER team_tasks_before_order_report BEFORE UPDATE OF state ON crm_v05.orders FOR EACH ROW EXECUTE FUNCTION crm_team_lab.check_order_tasks();
