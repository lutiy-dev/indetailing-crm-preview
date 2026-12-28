-- Versioned LAB document render data. No legal invoice, receipt, signing, or email.
CREATE SCHEMA crm_docs_lab;
REVOKE ALL ON SCHEMA crm_docs_lab FROM PUBLIC,anon,authenticated;
CREATE TABLE crm_docs_lab.company_versions(version bigint PRIMARY KEY,details jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),actor uuid NOT NULL REFERENCES auth.users(id));
CREATE TABLE crm_docs_lab.documents(id uuid PRIMARY KEY,kind text NOT NULL CHECK(kind IN ('estimate','work_order','completion_draft','settlement')),estimate_id text NOT NULL REFERENCES crm_finance_lab.estimates(id),order_id text REFERENCES crm_finance_lab.orders(id),company_version bigint REFERENCES crm_docs_lab.company_versions(version),payload jsonb NOT NULL,request jsonb NOT NULL,actor uuid NOT NULL REFERENCES auth.users(id),created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX ON crm_docs_lab.documents(estimate_id);
CREATE INDEX ON crm_docs_lab.documents(order_id);
ALTER TABLE crm_docs_lab.company_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_docs_lab.documents ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER docs_immutable BEFORE UPDATE OR DELETE ON crm_docs_lab.documents FOR EACH ROW EXECUTE FUNCTION crm_v05.immutable_row();
CREATE TRIGGER company_immutable BEFORE UPDATE OR DELETE ON crm_docs_lab.company_versions FOR EACH ROW EXECUTE FUNCTION crm_v05.immutable_row();
CREATE FUNCTION public.crm_document_flow(p_action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid;doc crm_docs_lab.documents%ROWTYPE;e crm_finance_lab.estimates%ROWTYPE;f crm_finance_lab.orders%ROWTYPE;o crm_v05.orders%ROWTYPE;l public.crm_leads%ROWTYPE;co crm_docs_lab.company_versions%ROWTYPE;op uuid;kind text;d jsonb;line_items jsonb;details jsonb;ledger jsonb;oid text;
BEGIN
 u:=crm_tariff.require_admin();PERFORM crm_tariff.req(jsonb_typeof(p)='object','INVALID_PAYLOAD');
 CASE p_action
 WHEN 'list' THEN
  PERFORM crm_tariff.req(p-ARRAY['estimate_id','order_id']='{}'::jsonb AND ((p?'estimate_id')<>(p?'order_id')),'SELECT_DOCUMENT_SOURCE');
  RETURN coalesce((SELECT jsonb_agg(z.obj) FROM(SELECT to_jsonb(q)-'request'-'actor' obj FROM crm_docs_lab.documents q WHERE (p?'estimate_id' AND q.estimate_id=p->>'estimate_id') OR (p?'order_id' AND q.order_id=p->>'order_id') ORDER BY created_at DESC LIMIT 100) z),'[]');
 WHEN 'get' THEN
  SELECT * INTO doc FROM crm_docs_lab.documents WHERE id=(p->>'id')::uuid;PERFORM crm_tariff.req(FOUND,'DOCUMENT_NOT_FOUND');RETURN to_jsonb(doc)-'request'-'actor';
 WHEN 'create' THEN NULL;
 ELSE PERFORM crm_tariff.req(false,'UNKNOWN_ACTION');
 END CASE;
 PERFORM crm_tariff.req(p-ARRAY['id','kind','estimate_id','order_id','confirm']='{}'::jsonb AND p->'confirm'='true'::jsonb,'CONFIRM_REQUIRED');op:=(p->>'id')::uuid;kind:=p->>'kind';
 PERFORM crm_tariff.req(kind IN ('estimate','work_order','completion_draft','settlement') AND ((kind='estimate' AND p?'estimate_id' AND NOT p?'order_id') OR (kind<>'estimate' AND p?'order_id' AND NOT p?'estimate_id')),'SELECT_DOCUMENT_SOURCE');
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('document:'||op::text,0));
 SELECT * INTO doc FROM crm_docs_lab.documents WHERE id=op;IF FOUND THEN PERFORM crm_tariff.req(doc.actor=u AND doc.request=p,'OPERATION_CONFLICT');RETURN to_jsonb(doc)-'request'-'actor';END IF;
 IF kind='estimate' THEN SELECT * INTO e FROM crm_finance_lab.estimates WHERE id=p->>'estimate_id';PERFORM crm_tariff.req(FOUND,'ESTIMATE_NOT_FOUND');
 ELSE
  oid:=p->>'order_id';SELECT * INTO f FROM crm_finance_lab.orders WHERE id=oid FOR SHARE;PERFORM crm_tariff.req(FOUND,'ORDER_NOT_FOUND');
  SELECT * INTO o FROM crm_v05.orders WHERE id=f.native_id FOR SHARE;PERFORM crm_tariff.req(FOUND,'ORDER_NOT_FOUND');
  SELECT * INTO e FROM crm_finance_lab.estimates WHERE id=f.estimate_id;
  IF kind='completion_draft' THEN PERFORM crm_tariff.req(o.state='COMPLETE' AND o.completed_at IS NOT NULL,'WORK_NOT_COMPLETED');END IF;
 END IF;
 SELECT * INTO l FROM public.crm_leads WHERE request_id=e.lead_id;PERFORM crm_tariff.req(FOUND AND l.source='LAB' AND l.client_name~'^LAB .+' AND l.phone~'^\+1000[0-9]{7}$','SYNTHETIC_LEAD_REQUIRED');
 SELECT * INTO co FROM crm_docs_lab.company_versions ORDER BY version DESC LIMIT 1;
 -- Public-facing draft fields are a whitelist (no costs, margin, private suppliers, bank data).
 SELECT jsonb_agg(jsonb_build_object('name',x->>'name','quantity',x->'quantity','unit',x->>'unit','grossMinor',x->'grossMinor')) INTO line_items FROM jsonb_array_elements(e.result->'lines') x;
 d:=jsonb_build_object('mode','LAB_DRAFT','kind',kind,'estimateId',e.id,'tariffVersion',e.version,'clientName',l.client_name,'lines',line_items,'transportGrossMinor',e.result#>'{customer,transportGrossMinor}','grossMinor',e.result#>'{customer,grossMinor}','company',co.details,'companyVersion',co.version,'generatedAt',clock_timestamp(),'notice','Учебный черновик. Реквизиты и налоговый режим не подтверждены; не счёт, не кассовый чек и не подписанный акт.');
 IF kind<>'estimate' THEN d:=d||jsonb_build_object('orderId',oid,'orderState',o.state,'dueOn',o.due_on,'district',o.district);END IF;
 IF kind='work_order' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('name',pl.snapshot->>'name','resource',pl.resource,'description',pl.description,'terms',pl.snapshot->>'terms')),'[]') INTO details FROM crm_partners_lab.links pl WHERE pl.order_id=o.id;
  d:=d||jsonb_build_object('partners',details,'contact',jsonb_build_object('name',l.client_name,'phone',l.phone),'report',o.report);
 ELSIF kind='completion_draft' THEN d:=d||jsonb_build_object('completedAt',o.completed_at,'report',coalesce(o.report,''),'signatureStatus','NOT_SIGNED');
 ELSIF kind='settlement' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind',j.kind,'amountMinor',j.cash_minor,'note',j.note,'at',j.created_at) ORDER BY created_at),'[]') INTO ledger FROM crm_finance_lab.ledger j WHERE j.order_id=oid AND j.kind IN ('receipt','refund');
  details:=crm_finance_lab.summary(oid);
  d:=d||jsonb_build_object('payments',ledger,'receivedMinor',details->'cashInMinor','refundMinor',details->'cashRefundMinor','receivableMinor',details->'receivableMinor');
 END IF;
 INSERT INTO crm_docs_lab.documents(id,kind,estimate_id,order_id,company_version,payload,request,actor) VALUES(op,kind,e.id,oid,co.version,d,p,u) RETURNING * INTO doc;
 RETURN to_jsonb(doc)-'request'-'actor';
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA crm_docs_lab FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.crm_document_flow(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_document_flow(text,jsonb) TO authenticated;
-- One narrow admin RPC; private schema and audit actors. No anonymous access.
CREATE OR REPLACE FUNCTION public.crm_multi_flow(p_action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid;h crm_tariff.head%ROWTYPE;c jsonb;v jsonb;oid text;
BEGIN
 u:=crm_tariff.require_admin();
 PERFORM crm_tariff.req(jsonb_typeof(p)='object','INVALID_PAYLOAD');
 IF p_action IN ('save','prepare','publish','post','close','business.post','stock.receive','stock.cut') THEN PERFORM crm_tariff.req(p->'confirm'='true'::jsonb,'CONFIRM_REQUIRED');END IF;
 CASE p_action
 WHEN 'preview' THEN
  PERFORM crm_tariff.req(p-ARRAY['version','input']='{}'::jsonb,'INVALID_PAYLOAD');
  SELECT * INTO h FROM crm_tariff.head FOR SHARE;PERFORM crm_tariff.req(h.id IS NOT NULL AND h.version=(p->>'version')::bigint,'STALE_VERSION');
  SELECT catalogue INTO c FROM crm_tariff.versions WHERE id=h.id;RETURN crm_tariff.calculate_multi_candidate(c,p->'input');
 WHEN 'save' THEN
  PERFORM crm_tariff.req(p-ARRAY['id','lead_id','lead_revision','version','input','confirm']='{}'::jsonb,'INVALID_PAYLOAD');
  RETURN crm_finance_lab.save_estimate(p->>'id',(p->>'lead_id')::uuid,(p->>'lead_revision')::timestamptz,(p->>'version')::bigint,p->'input');
 WHEN 'lead_summaries' THEN
  PERFORM crm_tariff.req(p-ARRAY['ids']='{}'::jsonb AND jsonb_typeof(p->'ids')='array' AND jsonb_array_length(p->'ids')<=200,'SUMMARY_LIMIT');
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('request_id',z.request_id,'version',z.version,'gross',z.gross,'lead_updated_at',z.lead_revision,'stale',(z.lead_revision IS DISTINCT FROM l.updated_at) AND (n.state IS NULL OR n.state='DRAFT'),'source_changed',z.lead_revision IS DISTINCT FROM l.updated_at,'kind',z.kind,'order_id',n.id,'order_state',n.state,'finance_closed',f.closed_at IS NOT NULL,'financial_state',CASE WHEN f.id IS NOT NULL AND f.closed_at IS NULL THEN 'OPEN' WHEN f.id IS NOT NULL AND (crm_finance_lab.summary(f.id)->>'receivableMinor')::bigint=0 AND (crm_finance_lab.summary(f.id)->>'payableMinor')::bigint=0 THEN 'SETTLED' WHEN f.id IS NOT NULL THEN 'BALANCE_DUE' END))
   FROM (SELECT DISTINCT ON (a.request_id) * FROM (SELECT e.lead_id request_id,e.version,(e.result#>>'{customer,grossMinor}')::numeric/100 gross,e.lead_revision,e.created_at,e.id,'multi' kind,EXISTS(SELECT 1 FROM crm_finance_lab.orders f WHERE f.estimate_id=e.id) linked FROM crm_finance_lab.estimates e WHERE e.lead_id IN (SELECT value::uuid FROM jsonb_array_elements_text(p->'ids')) UNION ALL SELECT s.request_id,(s.catalogue->>'version')::bigint,(s.result#>>'{customer,gross}')::numeric,s.lead_updated_at,s.created_at,s.id::text,'single',EXISTS(SELECT 1 FROM crm_v05.snapshot_order_links sl WHERE sl.snapshot_id=s.id) FROM crm_tariff.snapshots s WHERE s.request_id IN (SELECT value::uuid FROM jsonb_array_elements_text(p->'ids'))) a ORDER BY a.request_id,a.linked DESC,a.created_at DESC,a.id DESC) z
   JOIN public.crm_leads l ON l.request_id=z.request_id LEFT JOIN crm_v05.orders n ON n.lead_id=z.request_id LEFT JOIN crm_finance_lab.orders f ON f.native_id=n.id),'[]'::jsonb);
 WHEN 'estimates' THEN
  PERFORM crm_tariff.req(p-ARRAY['lead_id']='{}'::jsonb AND p?'lead_id','INVALID_PAYLOAD');
  RETURN coalesce((SELECT jsonb_agg(z.obj) FROM (SELECT to_jsonb(e)-'actor'-'catalogue' obj FROM crm_finance_lab.estimates e WHERE lead_id=(p->>'lead_id')::uuid ORDER BY created_at DESC LIMIT 100) z),'[]');
 WHEN 'prepare' THEN
  PERFORM crm_tariff.req(p-ARRAY['estimate_id','district','due_on','confirm']='{}'::jsonb,'INVALID_PAYLOAD');
  RETURN crm_finance_lab.prepare_order(p->>'estimate_id',p->>'district',(p->>'due_on')::date);
 WHEN 'publish' THEN
  PERFORM crm_tariff.req(p-ARRAY['order_id','confirm']='{}'::jsonb,'INVALID_PAYLOAD');
  RETURN crm_finance_lab.publish_order(p->>'order_id');
 WHEN 'orders' THEN
  RETURN coalesce((SELECT jsonb_agg(z.obj) FROM (SELECT to_jsonb(o)||jsonb_build_object('native_state',n.state,'due_on',n.due_on,'district',n.district,'summary',crm_finance_lab.summary(o.id)) obj FROM crm_finance_lab.orders o JOIN crm_v05.orders n ON n.id=o.native_id ORDER BY o.created_at DESC LIMIT 100) z),'[]');
 WHEN 'post' THEN
  PERFORM crm_tariff.req(p-ARRAY['id','order_id','kind','cash_minor','cost_minor','ref','note','confirm']='{}'::jsonb,'INVALID_PAYLOAD');
  RETURN crm_finance_lab.post(p->>'id',p->>'order_id',p->>'kind',(p->>'cash_minor')::bigint,(p->>'cost_minor')::bigint,p->>'ref',p->>'note');
 WHEN 'ledger' THEN
  PERFORM crm_tariff.req(p-ARRAY['order_id']='{}'::jsonb AND p?'order_id','INVALID_PAYLOAD');
  oid:=p->>'order_id';v:=crm_finance_lab.summary(oid);
  RETURN jsonb_build_object('summary',v,'entries',coalesce((SELECT jsonb_agg(z.obj) FROM (SELECT to_jsonb(e) obj FROM crm_finance_lab.ledger e WHERE order_id=oid ORDER BY created_at DESC LIMIT 200) z),'[]'));
 WHEN 'close' THEN
  PERFORM crm_tariff.req(p-ARRAY['order_id','costs_confirmed','confirm']='{}'::jsonb,'INVALID_PAYLOAD');
  RETURN crm_finance_lab.close_order(p->>'order_id',(p->>'costs_confirmed')::boolean);
 WHEN 'business.post' THEN
  PERFORM crm_tariff.req(p-ARRAY['id','kind','cash_minor','cost_minor','ref','note','confirm']='{}'::jsonb,'INVALID_PAYLOAD');
  RETURN crm_finance_lab.business_post(p->>'id',p->>'kind',(p->>'cash_minor')::bigint,(p->>'cost_minor')::bigint,p->>'ref',p->>'note');
 WHEN 'stock.receive' THEN RETURN crm_finance_lab.stock_receive(p);
 WHEN 'stock.cut' THEN RETURN crm_finance_lab.stock_cut(p);
 WHEN 'stock' THEN RETURN jsonb_build_object('pieces',coalesce((SELECT jsonb_agg(z.obj) FROM (SELECT to_jsonb(s)-'actor' obj FROM crm_finance_lab.stock s WHERE active ORDER BY id LIMIT 500) z),'[]'),'events',coalesce((SELECT jsonb_agg(z.obj) FROM (SELECT to_jsonb(e)-'request' obj FROM crm_finance_lab.stock_events e ORDER BY created_at DESC LIMIT 100) z),'[]'));
 WHEN 'business' THEN
  RETURN jsonb_build_object('summary',crm_finance_lab.business_summary(),'entries',coalesce((SELECT jsonb_agg(z.obj) FROM (SELECT to_jsonb(e) obj FROM crm_finance_lab.business_ledger e ORDER BY created_at DESC LIMIT 200) z),'[]'));
 ELSE PERFORM crm_tariff.req(false,'UNKNOWN_ACTION');
 END CASE;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.crm_multi_flow(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_multi_flow(text,jsonb) TO authenticated;
