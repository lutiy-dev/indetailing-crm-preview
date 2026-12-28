-- Private photo reports for assigned LAB orders and personal tasks only.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('crm-team-reports-lab','crm-team-reports-lab',false,2097152,ARRAY['image/jpeg']);
CREATE TABLE crm_team_lab.photos(
 id uuid PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES crm_v05.orders(id),
 contract_id uuid NOT NULL REFERENCES crm_v05.contracts(id),
 task_id uuid REFERENCES crm_team_lab.tasks(id),
 crew_id uuid NOT NULL REFERENCES crm_v05.crews(id),
 uploader uuid NOT NULL REFERENCES crm_v05.staff(user_id),
 caption text NOT NULL CHECK(length(caption)<=300),
 object_path text NOT NULL UNIQUE,
 state text NOT NULL CHECK(state IN ('PENDING','READY')) DEFAULT 'PENDING',
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
 ready_at timestamptz,
 bytes integer CHECK(bytes BETWEEN 1 AND 2097152)
);
CREATE INDEX team_photos_order ON crm_team_lab.photos(order_id,created_at);
CREATE INDEX team_photos_task ON crm_team_lab.photos(task_id,created_at);
ALTER TABLE crm_team_lab.photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_team_lab.photos FROM PUBLIC,anon,authenticated;
CREATE FUNCTION crm_team_lab.photo_permission(order_key uuid,contract_key uuid,task_key uuid,crew_key uuid,actor uuid,mode text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE r text:=crm_v05.actor_role(); me uuid:=auth.uid();
BEGIN
 IF me IS NULL OR r IS NULL OR mode NOT IN ('read','write') THEN RETURN false;END IF;
 IF mode='read' AND r IN ('admin','dispatcher') THEN RETURN true;END IF;
 IF mode='write' AND me IS DISTINCT FROM actor THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM crm_v05.orders o JOIN crm_v05.contracts k ON k.id=o.contract_id WHERE o.id=order_key AND k.id=contract_key AND k.crew_id=crew_key AND (mode='read' OR o.state='IN_PROGRESS')) THEN RETURN false; END IF;
 IF r='brigadier' THEN RETURN crm_v05.my_crew() IS NOT DISTINCT FROM crew_key AND (mode='read' OR task_key IS NULL);END IF;
 IF r='employee' AND task_key IS NOT NULL AND actor=me THEN
  RETURN EXISTS(SELECT 1 FROM crm_team_lab.tasks t JOIN crm_team_lab.memberships m ON m.user_id=t.employee_id AND m.crew_id=t.crew_id WHERE t.id=task_key AND t.order_id=order_key AND t.contract_id=contract_key AND t.crew_id=crew_key AND t.employee_id=me AND (mode='read' OR t.state IN ('ASSIGNED','IN_PROGRESS')));
 END IF;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION crm_team_lab.photo_permission(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION crm_team_lab.photo_object_access(path text,mode text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT CASE WHEN mode='read' THEN p.state='READY' AND crm_team_lab.photo_permission(p.order_id,p.contract_id,p.task_id,p.crew_id,p.uploader,'read')
 WHEN mode='write' THEN p.state='PENDING' AND p.expires_at>now() AND crm_team_lab.photo_permission(p.order_id,p.contract_id,p.task_id,p.crew_id,p.uploader,'write') ELSE false END
 FROM crm_team_lab.photos p WHERE p.object_path=path),false)
$$;
REVOKE ALL ON FUNCTION crm_team_lab.photo_object_access(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_team_lab.photo_object_access(text,text) TO authenticated;
CREATE POLICY crm_team_photo_insert ON storage.objects FOR INSERT TO authenticated
WITH CHECK(bucket_id='crm-team-reports-lab' AND crm_team_lab.photo_object_access(name,'write'));
CREATE POLICY crm_team_photo_select ON storage.objects FOR SELECT TO authenticated
USING(bucket_id='crm-team-reports-lab' AND crm_team_lab.photo_object_access(name,'read'));
-- Defense in depth: a future broad permissive policy cannot expose this bucket.
CREATE POLICY crm_team_photo_anon_guard ON storage.objects AS RESTRICTIVE FOR ALL TO anon
USING(bucket_id<>'crm-team-reports-lab') WITH CHECK(bucket_id<>'crm-team-reports-lab');
CREATE POLICY crm_team_photo_read_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
USING(bucket_id<>'crm-team-reports-lab' OR crm_team_lab.photo_object_access(name,'read'));
CREATE POLICY crm_team_photo_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK(bucket_id<>'crm-team-reports-lab' OR crm_team_lab.photo_object_access(name,'write'));
CREATE POLICY crm_team_photo_update_guard ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
USING(bucket_id<>'crm-team-reports-lab') WITH CHECK(bucket_id<>'crm-team-reports-lab');
CREATE POLICY crm_team_photo_delete_guard ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
USING(bucket_id<>'crm-team-reports-lab');
-- Intentionally no UPDATE/DELETE grant within this bucket.
CREATE FUNCTION public.crm_team_photo_flow(action text,p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r text:=crm_v05.require_role(ARRAY['admin','dispatcher','brigadier','employee']);me uuid:=auth.uid(); oid uuid;tid uuid;pid uuid;
 o crm_v05.orders%rowtype;k crm_v05.contracts%rowtype; q crm_team_lab.photos%rowtype; t crm_team_lab.tasks%rowtype; obj storage.objects%rowtype; note text; size_val numeric;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_PHOTO_PAYLOAD';END IF;
 IF action='list' THEN
  oid:=(p->>'order_id')::uuid;tid:=(p->>'task_id')::uuid;
  IF (oid IS NULL AND tid IS NULL) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='SCOPE_REQUIRED';END IF;
  RETURN coalesce((SELECT jsonb_agg(z.data) FROM(
   SELECT jsonb_build_object('id',x.id,'path',x.object_path,'caption',x.caption,'created_at',x.ready_at,'by',s.label,'task_id',x.task_id,'task_label',tt.label) data
   FROM crm_team_lab.photos x JOIN crm_v05.staff s ON s.user_id=x.uploader LEFT JOIN crm_team_lab.tasks tt ON tt.id=x.task_id
   WHERE x.state='READY' AND (oid IS NULL OR x.order_id=oid) AND (tid IS NULL OR x.task_id=tid)
     AND crm_team_lab.photo_permission(x.order_id,x.contract_id,x.task_id,x.crew_id,x.uploader,'read')
   ORDER BY x.ready_at DESC LIMIT 30) z),'[]');
 END IF;
 IF r NOT IN ('brigadier','employee') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='DENIED';END IF;
 pid:=(p->>'id')::uuid;
 IF pid IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='PHOTO_ID_REQUIRED';END IF;
 IF action='reserve' THEN
  oid:=(p->>'order_id')::uuid;tid:=(p->>'task_id')::uuid;note:=coalesce(btrim(p->>'caption'),'');
  IF p->'confirm' IS DISTINCT FROM 'true'::jsonb OR length(note)>300 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='PHOTO_CONFIRM_REQUIRED';END IF;
  SELECT * INTO o FROM crm_v05.orders WHERE id=oid FOR UPDATE;
  IF NOT FOUND OR o.state<>'IN_PROGRESS' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='ORDER_NOT_ACTIVE';END IF;
  SELECT * INTO k FROM crm_v05.contracts WHERE id=o.contract_id;
  IF NOT FOUND OR NOT crm_team_lab.photo_permission(o.id,k.id,tid,k.crew_id,me,'write') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='DENIED';END IF;
  SELECT * INTO q FROM crm_team_lab.photos WHERE id=pid;
  IF FOUND THEN
   IF q.order_id<>oid OR q.task_id IS DISTINCT FROM tid OR q.contract_id<>k.id OR q.uploader<>me OR q.caption<>note THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='PHOTO_CONFLICT';END IF;
   IF q.state='PENDING' AND q.expires_at<=now() AND NOT EXISTS(SELECT 1 FROM storage.objects so WHERE so.bucket_id='crm-team-reports-lab' AND so.name=q.object_path) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='UPLOAD_EXPIRED';END IF;
   RETURN jsonb_build_object('id',q.id,'path',q.object_path,'state',q.state);
  END IF;
  IF (SELECT count(*) FROM crm_team_lab.photos x WHERE x.order_id=oid AND (x.state='READY' OR x.expires_at>now() OR EXISTS(SELECT 1 FROM storage.objects so WHERE so.bucket_id='crm-team-reports-lab' AND so.name=x.object_path)))>=30 OR
     (SELECT count(*) FROM crm_team_lab.photos x WHERE x.order_id=oid AND x.task_id IS NOT DISTINCT FROM tid AND x.uploader=me AND (x.state='READY' OR x.expires_at>now() OR EXISTS(SELECT 1 FROM storage.objects so WHERE so.bucket_id='crm-team-reports-lab' AND so.name=x.object_path)))>=8
  THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='PHOTO_LIMIT';END IF;
  INSERT INTO crm_team_lab.photos(id,order_id,contract_id,task_id,crew_id,uploader,caption,object_path)
  VALUES(pid,oid,k.id,tid,k.crew_id,me,note,oid::text||'/'||me::text||'/'||pid::text||'.jpg') RETURNING * INTO q;
  RETURN jsonb_build_object('id',q.id,'path',q.object_path,'state',q.state);
 ELSIF action='commit' THEN
  SELECT x.order_id INTO oid FROM crm_team_lab.photos x WHERE x.id=pid AND x.uploader=me;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='DENIED';END IF;
  PERFORM 1 FROM crm_v05.orders WHERE id=oid FOR UPDATE;
  SELECT * INTO q FROM crm_team_lab.photos WHERE id=pid AND uploader=me FOR UPDATE;
  IF q.state='READY' THEN RETURN jsonb_build_object('id',pid,'state','READY');END IF;
  IF NOT crm_team_lab.photo_permission(q.order_id,q.contract_id,q.task_id,q.crew_id,me,'read') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='DENIED';END IF;
  SELECT * INTO obj FROM storage.objects so WHERE so.bucket_id='crm-team-reports-lab' AND so.name=q.object_path AND so.owner_id=me::text;
  IF NOT FOUND THEN RETURN jsonb_build_object('id',pid,'state','PENDING');END IF;
  IF coalesce(obj.metadata->>'size','') !~ '^[0-9]{1,7}$' OR obj.metadata->>'mimetype' IS DISTINCT FROM 'image/jpeg' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='INVALID_STORED_PHOTO';END IF;
  size_val:=(obj.metadata->>'size')::numeric;
  IF size_val NOT BETWEEN 1 AND 2097152 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='PHOTO_TOO_LARGE';END IF;
  UPDATE crm_team_lab.photos SET state='READY',ready_at=now(),bytes=size_val::int WHERE id=pid;
  PERFORM crm_v05.event('TEAM_PHOTO_READY',q.order_id,jsonb_build_object('photo_id',pid,'task_id',q.task_id));
  RETURN jsonb_build_object('id',pid,'state','READY');
 ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='UNKNOWN_PHOTO_ACTION';END IF;
END $$;
REVOKE ALL ON FUNCTION public.crm_team_photo_flow(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_team_photo_flow(text,jsonb) TO authenticated;
