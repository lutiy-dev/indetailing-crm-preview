-- Additive LAB-only partner directory; no payroll, bank transfers, or real identity documents.
CREATE SCHEMA crm_partners_lab;
REVOKE ALL ON SCHEMA crm_partners_lab FROM PUBLIC,anon,authenticated;
CREATE TABLE crm_partners_lab.partners(
 id uuid PRIMARY KEY,revision bigint NOT NULL DEFAULT 1,name text NOT NULL,kind text NOT NULL CHECK(kind IN ('person','organization','unknown')),resource text NOT NULL CHECK(resource IN ('crew','equipment','both')),phone text NOT NULL DEFAULT '',contact text NOT NULL DEFAULT '',specialty text NOT NULL DEFAULT '',equipment text NOT NULL DEFAULT '',terms text NOT NULL DEFAULT '',notes text NOT NULL DEFAULT '',legal_status text NOT NULL DEFAULT '',requisites text NOT NULL DEFAULT '',agreement_ref text NOT NULL DEFAULT '',crew_id uuid REFERENCES crm_v05.crews(id),archived boolean NOT NULL DEFAULT false,actor uuid NOT NULL REFERENCES auth.users(id),updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE crm_partners_lab.links(
 id uuid PRIMARY KEY,order_id uuid NOT NULL REFERENCES crm_v05.orders(id),partner_id uuid NOT NULL REFERENCES crm_partners_lab.partners(id),partner_revision bigint NOT NULL,resource text NOT NULL CHECK(resource IN ('crew','equipment')),description text NOT NULL,snapshot jsonb NOT NULL,contract_id uuid REFERENCES crm_v05.contracts(id),actor uuid NOT NULL REFERENCES auth.users(id),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(order_id,partner_id,resource));
CREATE TABLE crm_partners_lab.events(id uuid PRIMARY KEY,kind text NOT NULL,partner_id uuid REFERENCES crm_partners_lab.partners(id),actor uuid NOT NULL REFERENCES auth.users(id),request jsonb NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE crm_partners_lab.partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_partners_lab.links ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_partners_lab.events ENABLE ROW LEVEL SECURITY;
CREATE INDEX ON crm_partners_lab.links(order_id);
CREATE INDEX ON crm_partners_lab.links(partner_id);
CREATE TRIGGER partner_links_immutable BEFORE UPDATE OR DELETE ON crm_partners_lab.links FOR EACH ROW EXECUTE FUNCTION crm_v05.immutable_row();
CREATE TRIGGER partner_events_immutable BEFORE UPDATE OR DELETE ON crm_partners_lab.events FOR EACH ROW EXECUTE FUNCTION crm_v05.immutable_row();
CREATE FUNCTION public.crm_partner_flow(p_action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid;op uuid;pid uuid;oid uuid;cid uuid;old crm_partners_lab.partners%ROWTYPE;e crm_partners_lab.events%ROWTYPE;x crm_partners_lab.links%ROWTYPE;o crm_v05.orders%ROWTYPE;v jsonb;res jsonb;assign boolean;f text;k text;keys text[]:=ARRAY['name','kind','resource','phone','contact','specialty','equipment','terms','notes','legal_status','requisites','agreement_ref','crew_id'];
BEGIN
 u:=crm_tariff.require_admin();PERFORM crm_tariff.req(jsonb_typeof(p)='object','INVALID_PAYLOAD');
 CASE p_action
 WHEN 'list' THEN RETURN jsonb_build_object('partners',coalesce((SELECT jsonb_agg(z.obj) FROM(SELECT to_jsonb(a)-'actor' obj FROM crm_partners_lab.partners a ORDER BY archived,name LIMIT 500) z),'[]'),'crews',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'label',c.label,'available',c.available)) FROM crm_v05.crews c),'[]'));
 WHEN 'order.links' THEN RETURN coalesce((SELECT jsonb_agg(to_jsonb(l)-'actor' ORDER BY created_at DESC) FROM crm_partners_lab.links l WHERE order_id=(p->>'order_id')::uuid),'[]');
 WHEN 'save','archive','link' THEN NULL;
 ELSE PERFORM crm_tariff.req(false,'UNKNOWN_ACTION');
 END CASE;
 PERFORM crm_tariff.req(p->'confirm'='true'::jsonb AND p?'operation_id' AND p?'partner_id','CONFIRM_REQUIRED');op:=(p->>'operation_id')::uuid;pid:=(p->>'partner_id')::uuid;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('partner-op:'||op::text,0));
 SELECT * INTO e FROM crm_partners_lab.events WHERE id=op;IF FOUND THEN PERFORM crm_tariff.req(e.actor=u AND e.kind=p_action AND e.request=p,'OPERATION_CONFLICT');RETURN e.result;END IF;
 IF p_action='link' THEN
  PERFORM crm_tariff.req(p-ARRAY['operation_id','partner_id','order_id','revision','resource','description','assign_crew','confirm']='{}'::jsonb,'INVALID_PAYLOAD');oid:=(p->>'order_id')::uuid;
  SELECT * INTO o FROM crm_v05.orders WHERE id=oid FOR UPDATE;PERFORM crm_tariff.req(FOUND AND o.state NOT IN ('COMPLETE','CANCELLED') AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.request_id=o.lead_id AND l.source='LAB' AND l.client_name~'^LAB .+' AND l.phone~'^\+1000[0-9]{7}$'),'SYNTHETIC_ORDER_REQUIRED');
  SELECT * INTO old FROM crm_partners_lab.partners WHERE id=pid FOR SHARE;PERFORM crm_tariff.req(FOUND AND NOT old.archived AND old.revision=(p->>'revision')::bigint,'STALE_PARTNER');
  f:=p->>'resource';PERFORM crm_tariff.req(f IN ('crew','equipment') AND (old.resource=f OR old.resource='both') AND length(btrim(p->>'description')) BETWEEN 1 AND 300,'INVALID_RESOURCE');
  assign:=coalesce((p->>'assign_crew')::boolean,false);IF assign THEN
    PERFORM crm_tariff.req(f='crew' AND old.crew_id IS NOT NULL AND o.state='AVAILABLE','CREW_ASSIGNMENT_NOT_AVAILABLE');
    PERFORM crm_v05.dispatch('order.assign',jsonb_build_object('id',oid,'crew_id',old.crew_id));
    SELECT contract_id INTO cid FROM crm_v05.orders WHERE id=oid;
  END IF;
  -- Requisites/contact kept private in partner record, only terms/resources frozen in link.
  INSERT INTO crm_partners_lab.links(id,order_id,partner_id,partner_revision,resource,description,snapshot,contract_id,actor)
   VALUES(op,oid,pid,old.revision,f,btrim(p->>'description'),jsonb_build_object('name',old.name,'kind',old.kind,'specialty',old.specialty,'equipment',old.equipment,'terms',old.terms,'agreement_ref',old.agreement_ref,'crew_id',old.crew_id),cid,u) RETURNING * INTO x;
  res:=to_jsonb(x)-'actor';PERFORM crm_v05.event('PARTNER_LINKED',oid,jsonb_build_object('partner_id',pid,'resource',f));
 ELSE
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('partner-id:'||pid::text,0));
  SELECT * INTO old FROM crm_partners_lab.partners WHERE id=pid FOR UPDATE;
  IF p_action='archive' THEN
    PERFORM crm_tariff.req(p-ARRAY['operation_id','partner_id','revision','confirm']='{}'::jsonb AND old.id IS NOT NULL AND old.revision=(p->>'revision')::bigint,'STALE_PARTNER');
    UPDATE crm_partners_lab.partners SET archived=true,revision=revision+1,actor=u,updated_at=clock_timestamp() WHERE id=pid RETURNING * INTO old;
  ELSE
    PERFORM crm_tariff.req(p-ARRAY['operation_id','partner_id','revision','fields','confirm']='{}'::jsonb,'INVALID_PAYLOAD');v:=p->'fields';
    PERFORM crm_tariff.req(jsonb_typeof(v)='object' AND v-keys='{}'::jsonb,'INVALID_FIELDS');
    FOREACH k IN ARRAY keys LOOP IF k<>'crew_id' THEN PERFORM crm_tariff.req(jsonb_typeof(v->k)='string' AND length(v->>k)<=500,'INVALID_FIELD');END IF;END LOOP;
    PERFORM crm_tariff.req(v->>'name'~'^LAB .{1,100}$' AND v->>'kind' IN ('person','organization','unknown') AND v->>'resource' IN ('crew','equipment','both') AND (v->>'phone'='' OR v->>'phone'~'^\+10000000[0-9]{3}$'),'SYNTHETIC_PARTNER_REQUIRED');
    IF v->>'crew_id' IS NOT NULL AND v->>'crew_id'<>'' THEN cid:=(v->>'crew_id')::uuid;PERFORM crm_tariff.req(v->>'resource' IN ('crew','both') AND EXISTS(SELECT 1 FROM crm_v05.crews WHERE id=cid AND label~'^LAB .+'),'LAB_CREW_REQUIRED');END IF;
    IF old.id IS NULL THEN
      PERFORM crm_tariff.req((p->>'revision')::bigint=0,'STALE_PARTNER');
      INSERT INTO crm_partners_lab.partners(id,name,kind,resource,phone,contact,specialty,equipment,terms,notes,legal_status,requisites,agreement_ref,crew_id,actor)
       VALUES(pid,btrim(v->>'name'),v->>'kind',v->>'resource',v->>'phone',v->>'contact',v->>'specialty',v->>'equipment',v->>'terms',v->>'notes',v->>'legal_status',v->>'requisites',v->>'agreement_ref',cid,u) RETURNING * INTO old;
    ELSE
      PERFORM crm_tariff.req(NOT old.archived AND old.revision=(p->>'revision')::bigint,'STALE_PARTNER');
      UPDATE crm_partners_lab.partners SET name=btrim(v->>'name'),kind=v->>'kind',resource=v->>'resource',phone=v->>'phone',contact=v->>'contact',specialty=v->>'specialty',equipment=v->>'equipment',terms=v->>'terms',notes=v->>'notes',legal_status=v->>'legal_status',requisites=v->>'requisites',agreement_ref=v->>'agreement_ref',crew_id=cid,revision=revision+1,actor=u,updated_at=clock_timestamp() WHERE id=pid RETURNING * INTO old;
    END IF;
  END IF;res:=to_jsonb(old)-'actor';
 END IF;
 INSERT INTO crm_partners_lab.events(id,kind,partner_id,actor,request,result) VALUES(op,p_action,pid,u,p,res);RETURN res;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA crm_partners_lab FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.crm_partner_flow(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_partner_flow(text,jsonb) TO authenticated;
