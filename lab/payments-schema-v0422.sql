CREATE OR REPLACE FUNCTION crm_finance_lab.summary(p_order text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE o crm_finance_lab.orders%ROWTYPE;r jsonb;g bigint;n bigint;v bigint;planned bigint; receipts bigint;refunds bigint;payments bigint;expenses bigint;costs bigint;
BEGIN
 SELECT * INTO o FROM crm_finance_lab.orders WHERE id=p_order;PERFORM crm_tariff.req(FOUND,'ORDER_NOT_FOUND');
 SELECT result INTO r FROM crm_finance_lab.estimates WHERE id=o.estimate_id;
 g:=(r#>>'{customer,grossMinor}')::bigint;n:=(r#>>'{customer,netMinor}')::bigint;v:=(r#>>'{customer,vatMinor}')::bigint;planned:=(r#>>'{economics,profitMinor}')::bigint;
 SELECT coalesce(sum(cash_minor) FILTER(WHERE kind='receipt'),0),coalesce(sum(cash_minor) FILTER(WHERE kind='refund'),0),coalesce(sum(cash_minor) FILTER(WHERE kind='expense_payment'),0),coalesce(sum(cash_minor) FILTER(WHERE kind='expense'),0),coalesce(sum(cost_minor) FILTER(WHERE kind IN ('expense','stock_use')),0)
 INTO receipts,refunds,payments,expenses,costs FROM crm_finance_lab.ledger WHERE order_id=p_order;
 RETURN jsonb_build_object('orderId',p_order,'estimateId',o.estimate_id,'closed',o.closed_at IS NOT NULL,'contractGrossMinor',g,'contractNetMinor',n,'contractVatMinor',v,'recognizedNetMinor',CASE WHEN o.closed_at IS NOT NULL THEN n END,'cashInMinor',receipts,'cashRefundMinor',refunds,'expenseCashOutMinor',payments,'cashOutMinor',payments+refunds,'cashNetMinor',receipts-refunds-payments,'receivableMinor',g-receipts+refunds,'netReceivedMinor',receipts-refunds,'paymentStatus',CASE WHEN receipts-refunds=0 THEN 'UNPAID' WHEN receipts-refunds=g THEN 'PAID' ELSE 'PARTIAL' END,'payableMinor',expenses-payments,'incurredCostMinor',costs,'plannedProfitMinor',planned,'actualProfitMinor',CASE WHEN o.closed_at IS NOT NULL THEN n-costs END);
END $$;
-- Explicit manual customer payment record, never a charge or bank transfer.
CREATE TABLE crm_finance_lab.payment_details(ledger_id text PRIMARY KEY REFERENCES crm_finance_lab.ledger(id),method text NOT NULL CHECK(method IN ('bank','cash','card','other')),paid_on date NOT NULL,reference text NOT NULL,note text NOT NULL,actor uuid NOT NULL REFERENCES auth.users(id),request jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE crm_finance_lab.payment_details ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER payment_details_immutable BEFORE UPDATE OR DELETE ON crm_finance_lab.payment_details FOR EACH ROW EXECUTE FUNCTION crm_finance_lab.no_mutation();
REVOKE ALL ON crm_finance_lab.payment_details FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.crm_payment_flow(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid;op text;md crm_finance_lab.payment_details%ROWTYPE;e jsonb;kind text;method text;dt date;amount bigint;ref text;note text;
BEGIN
 u:=crm_tariff.require_admin();PERFORM crm_tariff.req(jsonb_typeof(p)='object' AND p-ARRAY['id','order_id','kind','method','paid_on','amount_minor','reference','note','confirm']='{}'::jsonb AND p->'confirm'='true'::jsonb,'CONFIRM_REQUIRED');
 op:=p->>'id';kind:=p->>'kind';method:=p->>'method';dt:=(p->>'paid_on')::date;amount:=(p->>'amount_minor')::bigint;ref:=coalesce(btrim(p->>'reference'),'');note:=coalesce(btrim(p->>'note'),'');
 PERFORM crm_tariff.req(op~'^[A-Za-z0-9_-]{1,64}$' AND kind IN ('receipt','refund') AND method IN ('bank','cash','card','other') AND dt BETWEEN DATE '2020-01-01' AND (clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date AND amount BETWEEN 1 AND 1000000000000 AND length(ref)<=120 AND length(note)<=300,'INVALID_PAYMENT');
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ledger:'||op,0));
 SELECT * INTO md FROM crm_finance_lab.payment_details WHERE ledger_id=op;
 IF FOUND THEN PERFORM crm_tariff.req(md.actor=u AND md.request=p,'OPERATION_CONFLICT');SELECT to_jsonb(l) INTO e FROM crm_finance_lab.ledger l WHERE id=op;RETURN jsonb_build_object('entry',e,'payment',to_jsonb(md)-'request','summary',crm_finance_lab.summary(p->>'order_id'));END IF;
 PERFORM crm_tariff.req(NOT EXISTS(SELECT 1 FROM crm_finance_lab.ledger WHERE id=op),'OPERATION_CONFLICT');
 e:=crm_finance_lab.post(op,p->>'order_id',kind,amount,0,NULL,CASE WHEN note='' THEN 'Ручная регистрация платежа LAB' ELSE note END);
 INSERT INTO crm_finance_lab.payment_details(ledger_id,method,paid_on,reference,note,actor,request) VALUES(op,method,dt,ref,note,u,p) RETURNING * INTO md;
 RETURN jsonb_build_object('entry',e,'payment',to_jsonb(md)-'request','summary',crm_finance_lab.summary(p->>'order_id'));
END $$;
REVOKE ALL ON FUNCTION public.crm_payment_flow(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_payment_flow(jsonb) TO authenticated;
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
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('request_id',z.request_id,'version',z.version,'gross',z.gross,'lead_updated_at',z.lead_revision,'stale',(z.lead_revision IS DISTINCT FROM l.updated_at) AND (n.state IS NULL OR n.state='DRAFT'),'source_changed',z.lead_revision IS DISTINCT FROM l.updated_at,'kind',z.kind,'order_id',n.id,'order_state',n.state,'finance_closed',f.closed_at IS NOT NULL,'payment_status',CASE WHEN f.id IS NOT NULL THEN crm_finance_lab.summary(f.id)->>'paymentStatus' END,'financial_state',CASE WHEN f.id IS NOT NULL AND f.closed_at IS NULL THEN 'OPEN' WHEN f.id IS NOT NULL AND (crm_finance_lab.summary(f.id)->>'receivableMinor')::bigint=0 AND (crm_finance_lab.summary(f.id)->>'payableMinor')::bigint=0 THEN 'SETTLED' WHEN f.id IS NOT NULL THEN 'BALANCE_DUE' END))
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
  PERFORM crm_tariff.req(p->>'kind' NOT IN ('receipt','refund'),'USE_PAYMENT_FORM');
  RETURN crm_finance_lab.post(p->>'id',p->>'order_id',p->>'kind',(p->>'cash_minor')::bigint,(p->>'cost_minor')::bigint,p->>'ref',p->>'note');
 WHEN 'ledger' THEN
  PERFORM crm_tariff.req(p-ARRAY['order_id']='{}'::jsonb AND p?'order_id','INVALID_PAYLOAD');
  oid:=p->>'order_id';v:=crm_finance_lab.summary(oid);
  RETURN jsonb_build_object('summary',v,'entries',coalesce((SELECT jsonb_agg(z.obj) FROM (SELECT to_jsonb(e)||jsonb_build_object('payment',to_jsonb(md)-'request') obj FROM crm_finance_lab.ledger e LEFT JOIN crm_finance_lab.payment_details md ON md.ledger_id=e.id WHERE e.order_id=oid ORDER BY e.created_at DESC LIMIT 200) z),'[]'));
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
