-- LAB candidate only. No RPC, data/table writes, payment or deployment.
-- Business policy to approve: max of selected service minima once per order.
CREATE FUNCTION crm_tariff.calculate_multi_candidate(c jsonb, i jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path TO ''
AS $fn$
DECLARE
 s jsonb:=c->'settings'; lc jsonb; x jsonb; r jsonb; service jsonb; line jsonb;
 ids text[]:='{}'; lines jsonb:='[]'; id text; cost jsonb;
 gross numeric:=0; net numeric; vat numeric; v numeric:=(s->>'vat')::numeric;
 direct numeric:=0; transport numeric; fee numeric; total numeric; full_cost numeric; profit numeric;
 acquiring numeric; reserve numeric; margin numeric; floor_g numeric; min_order numeric:=0;
 raw_price numeric:=0; indicative numeric; suggested numeric; step numeric:=(s->>'rounding')::numeric;
 amount numeric; price_missing boolean:=false; cost_missing boolean:=false; indicative_missing boolean:=false;
 blocked boolean; scale numeric; denom numeric;
BEGIN
 PERFORM crm_tariff.req(jsonb_typeof(i)='object','INPUT_SCHEMA');
 PERFORM crm_tariff.req(NOT EXISTS(SELECT 1 FROM jsonb_object_keys(i) k WHERE k NOT IN ('lines','transportCost')),'INPUT_FIELD');
 PERFORM crm_tariff.req(jsonb_typeof(i->'lines')='array','LINES_REQUIRED');
 PERFORM crm_tariff.req(jsonb_array_length(i->'lines') BETWEEN 1 AND 50,'LINES_LIMIT');
 IF i->>'transportCost' IS NULL THEN cost_missing:=true;
 ELSE transport:=crm_tariff.n(i->'transportCost',0,1e9);
  PERFORM crm_tariff.req(transport=round(transport,2),'TRANSPORT_PRECISION'); END IF;
 fee:=round((s->>'clientTransportNet')::numeric*(1+v),2);
 scale:=(1+v)/(1+(s->>'referenceVat')::numeric)*(1+(s->>'adjustment')::numeric);
 lc:=jsonb_set(c,'{settings,clientTransportNet}','0');
 FOR x IN SELECT value FROM jsonb_array_elements(i->'lines') LOOP
  PERFORM crm_tariff.req(jsonb_typeof(x)='object','LINE_SCHEMA');
  id:=x->>'lineId';
  PERFORM crm_tariff.req(jsonb_typeof(x->'lineId')='string' AND id ~ '^[A-Za-z0-9_-]{1,64}$' AND NOT id=ANY(ids),'LINE_ID');
  ids:=array_append(ids,id);
  cost:=x->'costs';
  PERFORM crm_tariff.req(jsonb_typeof(cost)='object' AND NOT (cost?'transport'),'SHARED_TRANSPORT_ONLY');
  -- Legacy validator/calculator handles units, numeric bounds and detailed direct costs.
  r:=crm_tariff.calculate(lc,(x-'lineId')||jsonb_build_object('costs',cost||'{"transport":0}'::jsonb));
  service:=r->'service';
  min_order:=greatest(min_order,coalesce((r#>>'{customer,minimumGross}')::numeric,0));
  IF service->>'rateGross' IS NULL THEN indicative_missing:=true;
  ELSE raw_price:=raw_price+(r->>'quantity')::numeric*(service->>'rateGross')::numeric*scale*(r->>'complexity')::numeric*(r->>'urgency')::numeric*(1-(r->>'discount')::numeric); END IF;
  IF r#>>'{economics,directCost}' IS NULL THEN cost_missing:=true;
  ELSE direct:=direct+(r#>>'{economics,directCost}')::numeric; END IF;
  amount:=NULL;
  IF x->>'customerGross' IS NULL THEN price_missing:=true;
  ELSE amount:=crm_tariff.n(x->'customerGross',0,1e12);
   PERFORM crm_tariff.req(amount=round(amount,2),'PRICE_PRECISION');
   IF amount<=0 THEN price_missing:=true; ELSE gross:=gross+amount; END IF;
  END IF;
  line:=jsonb_build_object('lineId',id,'serviceId',service->>'id','name',service->>'name','unit',service->>'unit','quantity',r->'quantity','complexity',r->'complexity','urgency',r->'urgency','discount',r->'discount','grossMinor',(amount*100)::bigint,'directMinor',((r#>>'{economics,directCost}')::numeric*100)::bigint,'materialMinor',((r#>>'{economics,material}')::numeric*100)::bigint,'crewMinor',((r#>>'{economics,crewPayout}')::numeric*100)::bigint,'category',service->>'category','missingCosts',r#>'{economics,missing}');
  lines:=lines||jsonb_build_array(line);
 END LOOP;
 IF NOT indicative_missing THEN indicative:=ceil((greatest(min_order,raw_price+fee)-.0000001)/step)*step; END IF;
 IF NOT cost_missing THEN
  direct:=direct+transport;
  total:=round(direct*(1+(s->>'overhead')::numeric+(s->>'rework')::numeric),2);
  denom:=1-(s->>'targetMargin')::numeric-(s->>'taxReserve')::numeric-(s->>'acquiring')::numeric*(1+v);
  PERFORM crm_tariff.req(denom>0,'MARGIN_CONFIGURATION');
  floor_g:=ceil((total/denom*(1+v)-.0000001)/step)*step;
 ELSE direct:=NULL; END IF;
 IF price_missing THEN gross:=NULL; ELSE gross:=gross+fee; END IF;
 IF gross IS NOT NULL THEN
  net:=round(gross/(1+v),2); vat:=gross-net;
  acquiring:=round(gross*(s->>'acquiring')::numeric,2);
  reserve:=round(net*(s->>'taxReserve')::numeric,2);
  IF total IS NOT NULL THEN full_cost:=total+acquiring+reserve; profit:=net-full_cost; IF net>0 THEN margin:=profit/net; END IF; END IF;
 END IF;
 IF indicative IS NOT NULL OR floor_g IS NOT NULL THEN suggested:=greatest(indicative,floor_g,min_order); END IF;
 PERFORM crm_tariff.req(greatest(coalesce(gross,0),coalesce(indicative,0),coalesce(full_cost,0),coalesce(floor_g,0),coalesce(direct,0))<=1e12,'AMOUNT_LIMIT');
 blocked:=price_missing OR cost_missing OR gross IS NULL OR gross<=0 OR gross<min_order OR floor_g IS NULL OR gross<floor_g OR margin IS NULL OR margin<(s->>'targetMargin')::numeric;
 RETURN jsonb_build_object('mode','LAB','contract','multi-estimate-v1-candidate','version',(c->>'version')::bigint,'minimumPolicy','max-service-minimum-once','lines',lines,'quoteBlocked',blocked,
 'customer',jsonb_build_object('grossMinor',(gross*100)::bigint,'netMinor',(net*100)::bigint,'vatMinor',(vat*100)::bigint,'vatRate',v,'transportGrossMinor',(fee*100)::bigint,'minOrderMinor',(min_order*100)::bigint,'indicativeGrossMinor',(indicative*100)::bigint,'suggestedGrossMinor',(suggested*100)::bigint),
 'economics',jsonb_build_object('transportCostMinor',(transport*100)::bigint,'directMinor',(direct*100)::bigint,'costWithOverheadMinor',(total*100)::bigint,'acquiringMinor',(acquiring*100)::bigint,'taxReserveMinor',(reserve*100)::bigint,'fullCostMinor',(full_cost*100)::bigint,'profitMinor',(profit*100)::bigint,'margin',margin,'minimumGrossAtTargetMinor',(floor_g*100)::bigint,'missingCosts',cost_missing,'missingPrices',price_missing));
END $fn$;

REVOKE EXECUTE ON FUNCTION crm_tariff.calculate_multi_candidate(jsonb,jsonb) FROM PUBLIC,anon,authenticated;

-- LAB migration candidate; no live changes
CREATE SCHEMA crm_finance_lab;
REVOKE ALL ON SCHEMA crm_finance_lab FROM PUBLIC,anon,authenticated;
CREATE TABLE crm_finance_lab.estimates(id text PRIMARY KEY,lead_id uuid NOT NULL REFERENCES public.crm_leads(request_id),lead_revision timestamptz NOT NULL,actor uuid NOT NULL REFERENCES auth.users(id),version bigint NOT NULL,inputs jsonb NOT NULL,result jsonb NOT NULL,catalogue jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE crm_finance_lab.orders(id text PRIMARY KEY,native_id uuid UNIQUE NOT NULL REFERENCES crm_v05.orders(id),estimate_id text UNIQUE NOT NULL REFERENCES crm_finance_lab.estimates,closed_at timestamptz,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE crm_finance_lab.ledger(id text PRIMARY KEY,order_id text NOT NULL REFERENCES crm_finance_lab.orders,kind text NOT NULL CHECK(kind IN ('receipt','refund','expense','stock_use','expense_payment')),cash_minor bigint NOT NULL CHECK(cash_minor>=0),cost_minor bigint NOT NULL CHECK(cost_minor>=0),ref text REFERENCES crm_finance_lab.ledger(id),note text NOT NULL,actor uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX ON crm_finance_lab.ledger(order_id);
CREATE INDEX ON crm_finance_lab.ledger(ref);
CREATE FUNCTION crm_finance_lab.no_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN PERFORM crm_tariff.req(false,'IMMUTABLE_RECORD'); RETURN NULL; END $$;
CREATE TRIGGER protect_estimates BEFORE UPDATE OR DELETE ON crm_finance_lab.estimates FOR EACH ROW EXECUTE FUNCTION crm_finance_lab.no_mutation();
CREATE TRIGGER protect_ledger BEFORE UPDATE OR DELETE ON crm_finance_lab.ledger FOR EACH ROW EXECUTE FUNCTION crm_finance_lab.no_mutation();
CREATE FUNCTION crm_finance_lab.summary(p_order text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE o crm_finance_lab.orders%ROWTYPE;r jsonb;g bigint;n bigint;v bigint;planned bigint; receipts bigint;refunds bigint;payments bigint;expenses bigint;costs bigint;
BEGIN
 SELECT * INTO o FROM crm_finance_lab.orders WHERE id=p_order;PERFORM crm_tariff.req(FOUND,'ORDER_NOT_FOUND');
 SELECT result INTO r FROM crm_finance_lab.estimates WHERE id=o.estimate_id;
 g:=(r#>>'{customer,grossMinor}')::bigint;n:=(r#>>'{customer,netMinor}')::bigint;v:=(r#>>'{customer,vatMinor}')::bigint;planned:=(r#>>'{economics,profitMinor}')::bigint;
 SELECT coalesce(sum(cash_minor) FILTER(WHERE kind='receipt'),0),coalesce(sum(cash_minor) FILTER(WHERE kind='refund'),0),coalesce(sum(cash_minor) FILTER(WHERE kind='expense_payment'),0),coalesce(sum(cash_minor) FILTER(WHERE kind='expense'),0),coalesce(sum(cost_minor) FILTER(WHERE kind IN ('expense','stock_use')),0)
 INTO receipts,refunds,payments,expenses,costs FROM crm_finance_lab.ledger WHERE order_id=p_order;
 RETURN jsonb_build_object('orderId',p_order,'estimateId',o.estimate_id,'closed',o.closed_at IS NOT NULL,'contractGrossMinor',g,'contractNetMinor',n,'contractVatMinor',v,'recognizedNetMinor',CASE WHEN o.closed_at IS NOT NULL THEN n END,'cashInMinor',receipts,'cashRefundMinor',refunds,'expenseCashOutMinor',payments,'cashOutMinor',payments+refunds,'cashNetMinor',receipts-refunds-payments,'receivableMinor',g-receipts+refunds,'payableMinor',expenses-payments,'incurredCostMinor',costs,'plannedProfitMinor',planned,'actualProfitMinor',CASE WHEN o.closed_at IS NOT NULL THEN n-costs END);
END $$;
CREATE FUNCTION crm_finance_lab.post(p_id text,p_order text,p_kind text,p_cash bigint,p_cost bigint,p_ref text,p_note text) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE o crm_finance_lab.orders%ROWTYPE; e crm_finance_lab.ledger%ROWTYPE; refrow crm_finance_lab.ledger%ROWTYPE; st jsonb; paid bigint;
BEGIN
 PERFORM crm_tariff.req(p_id ~ '^[A-Za-z0-9_-]{1,64}$' AND p_cash BETWEEN 0 AND 1000000000000 AND p_cost BETWEEN 0 AND 1000000000000 AND length(btrim(p_note)) BETWEEN 1 AND 500,'INVALID_LEDGER_INPUT');
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ledger:'||p_id,0));
 SELECT * INTO e FROM crm_finance_lab.ledger WHERE id=p_id;
 IF FOUND THEN PERFORM crm_tariff.req(e.order_id=p_order AND e.kind=p_kind AND e.cash_minor=p_cash AND e.cost_minor=p_cost AND e.ref IS NOT DISTINCT FROM p_ref AND e.note=btrim(p_note),'OPERATION_CONFLICT');RETURN to_jsonb(e);END IF;
 SELECT * INTO o FROM crm_finance_lab.orders WHERE id=p_order FOR UPDATE;PERFORM crm_tariff.req(FOUND,'ORDER_NOT_FOUND');
 PERFORM 1 FROM crm_v05.orders WHERE id=o.native_id AND (state<>'CANCELLED' OR p_kind IN ('refund','expense_payment')) FOR UPDATE;PERFORM crm_tariff.req(FOUND,'NATIVE_ORDER_CANCELLED');
 st:=crm_finance_lab.summary(p_order);
 CASE p_kind
 WHEN 'receipt' THEN PERFORM crm_tariff.req(p_cash>0 AND p_cost=0 AND p_ref IS NULL AND p_cash<=(st->>'receivableMinor')::bigint,'RECEIPT_LIMIT');
 WHEN 'refund' THEN PERFORM crm_tariff.req(p_cash>0 AND p_cost=0 AND p_ref IS NULL AND p_cash<=(st->>'cashInMinor')::bigint-(st->>'cashRefundMinor')::bigint,'REFUND_LIMIT');
 WHEN 'expense' THEN PERFORM crm_tariff.req(o.closed_at IS NULL AND p_cash>0 AND p_cost<=p_cash AND p_ref IS NULL,'INVALID_EXPENSE');
 WHEN 'stock_use' THEN PERFORM crm_tariff.req(false,'INVENTORY_LINK_REQUIRED');
 WHEN 'expense_payment' THEN
  PERFORM crm_tariff.req(p_cash>0 AND p_cost=0 AND p_ref IS NOT NULL,'INVALID_EXPENSE_PAYMENT');
  SELECT * INTO refrow FROM crm_finance_lab.ledger WHERE id=p_ref;PERFORM crm_tariff.req(FOUND AND refrow.order_id=p_order AND refrow.kind='expense','INVALID_EXPENSE_REF');
  SELECT coalesce(sum(cash_minor),0) INTO paid FROM crm_finance_lab.ledger WHERE kind='expense_payment' AND ref=p_ref;
  PERFORM crm_tariff.req(p_cash<=refrow.cash_minor-paid,'EXPENSE_PAYMENT_LIMIT');
 ELSE PERFORM crm_tariff.req(false,'UNKNOWN_KIND');
 END CASE;
 INSERT INTO crm_finance_lab.ledger(id,order_id,kind,cash_minor,cost_minor,ref,note) VALUES(p_id,p_order,p_kind,p_cash,p_cost,p_ref,btrim(p_note)) RETURNING * INTO e;RETURN to_jsonb(e);
END $$;
CREATE FUNCTION crm_finance_lab.save_estimate(p_id text,p_lead uuid,p_rev timestamptz,p_ver bigint,p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE u uuid;e crm_finance_lab.estimates%ROWTYPE;h crm_tariff.head%ROWTYPE;l public.crm_leads%ROWTYPE;c jsonb;r jsonb;
BEGIN
 u:=crm_tariff.require_admin();PERFORM crm_tariff.req(p_id ~ '^[A-Za-z0-9_-]{1,64}$','ESTIMATE_ID');
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('multi-estimate:'||p_id,0));
 SELECT * INTO e FROM crm_finance_lab.estimates WHERE id=p_id;
 IF FOUND THEN PERFORM crm_tariff.req(e.actor=u AND e.lead_id=p_lead AND e.lead_revision=p_rev AND e.version=p_ver AND e.inputs=p_input,'OPERATION_CONFLICT');RETURN to_jsonb(e)-'actor';END IF;
 SELECT * INTO l FROM public.crm_leads WHERE request_id=p_lead FOR UPDATE;
 PERFORM crm_tariff.req(FOUND AND l.archived_at IS NULL AND l.updated_at=p_rev AND l.source='LAB' AND l.client_name ~ '^LAB (клиент|тест|вымышленный клиент)( [0-9]{1,3})?$' AND l.phone~'^\+10000000[0-9]{3}$','STALE_OR_NON_SYNTHETIC_LEAD');
 SELECT * INTO h FROM crm_tariff.head FOR SHARE;PERFORM crm_tariff.req(h.id IS NOT NULL AND h.version=p_ver,'STALE_VERSION');
 SELECT catalogue INTO c FROM crm_tariff.versions WHERE id=h.id;
 r:=crm_tariff.calculate_multi_candidate(c,p_input);PERFORM crm_tariff.req(r->'quoteBlocked'='false'::jsonb,'QUOTE_BLOCKED');
 INSERT INTO crm_finance_lab.estimates(id,lead_id,lead_revision,actor,version,inputs,result,catalogue) VALUES(p_id,p_lead,p_rev,u,h.version,p_input,r,c) RETURNING * INTO e;
 RETURN to_jsonb(e)-'actor';
END $$;
CREATE FUNCTION crm_finance_lab.prepare_order(p_estimate text,p_district text,p_due date) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE u uuid;s crm_finance_lab.estimates%ROWTYPE;o crm_finance_lab.orders%ROWTYPE;l public.crm_leads%ROWTYPE;n crm_v05.orders%ROWTYPE;cats text[];sp text;spname text;col text;native_oid uuid;lines jsonb;
BEGIN
 u:=crm_tariff.require_admin();SELECT * INTO s FROM crm_finance_lab.estimates WHERE id=p_estimate;PERFORM crm_tariff.req(FOUND,'ESTIMATE_NOT_FOUND');
 SELECT * INTO l FROM public.crm_leads WHERE request_id=s.lead_id FOR UPDATE;
 SELECT * INTO o FROM crm_finance_lab.orders WHERE estimate_id=s.id;
 IF FOUND THEN SELECT * INTO n FROM crm_v05.orders WHERE id=o.native_id;PERFORM crm_tariff.req(n.district=p_district AND n.due_on=p_due,'OPERATION_CONFLICT');RETURN to_jsonb(o);END IF;
 PERFORM crm_tariff.req(l.archived_at IS NULL AND l.updated_at=s.lead_revision AND l.source='LAB' AND l.client_name ~ '^LAB (клиент|тест|вымышленный клиент)( [0-9]{1,3})?$' AND l.phone~'^\+10000000[0-9]{3}$','STALE_OR_NON_SYNTHETIC_LEAD');
 PERFORM crm_tariff.req(p_district IN ('LAB Центр','LAB Север','LAB Юг','LAB Восток','LAB Запад') AND p_due BETWEEN current_date AND current_date+365,'INVALID_LAB_SCHEDULE');
 PERFORM crm_tariff.req(NOT EXISTS(SELECT 1 FROM crm_v05.orders WHERE lead_id=l.request_id),'ORDER_ALREADY_EXISTS');
 SELECT array_agg(DISTINCT x->>'category') INTO cats FROM jsonb_array_elements(s.result->'lines') x;
 PERFORM crm_tariff.req(cardinality(cats)=1,'MULTI_SPECIALIZATION_REQUIRES_SPLIT');
 CASE cats[1] WHEN 'interior' THEN sp:='lab_detailing';spname:='LAB · Детейлинг';col:='bronze';WHEN 'landscape' THEN sp:='lab_landscape';spname:='LAB · Озеленение';col:='muted_green';WHEN 'maintenance' THEN sp:='lab_maintenance';spname:='LAB · Обслуживание';col:='graphite_blue';ELSE PERFORM crm_tariff.req(false,'UNKNOWN_CATEGORY');END CASE;
 INSERT INTO crm_v05.specializations(code,label,active,color) VALUES(sp,spname,true,col) ON CONFLICT(code) DO NOTHING;
 PERFORM crm_tariff.req(EXISTS(SELECT 1 FROM crm_v05.specializations WHERE code=sp AND active AND label=spname),'LAB_SPEC_CONFLICT');
 SELECT jsonb_agg(jsonb_build_object('label',x->>'name','qty',x->'quantity','unit',x->>'unit')) INTO lines FROM jsonb_array_elements(s.result->'lines') x;
 native_oid:=(crm_v05.dispatch('order.create',jsonb_build_object('lead_id',l.request_id,'spec',sp,'district',p_district,'summary','LAB · Многопозиционная смета','due_on',p_due,'priority',1,'contact_name',l.client_name,'contact_phone',l.phone,'address','LAB вымышленный адрес, не выезд','lines',lines))->>'id')::uuid;
 INSERT INTO crm_finance_lab.orders(id,native_id,estimate_id) VALUES(native_oid::text,native_oid,s.id) RETURNING * INTO o;
 PERFORM crm_v05.event('MULTI_ESTIMATE_LINKED',native_oid,jsonb_build_object('estimate_id',s.id,'version',s.version));
 RETURN to_jsonb(o);
END $$;
CREATE FUNCTION crm_finance_lab.close_order(p_order text,p_costs_confirmed boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE o crm_finance_lab.orders%ROWTYPE;
BEGIN
 PERFORM crm_tariff.req(p_costs_confirmed,'CONFIRM_ACTUAL_COSTS');
 SELECT * INTO o FROM crm_finance_lab.orders WHERE id=p_order FOR UPDATE;PERFORM crm_tariff.req(FOUND,'ORDER_NOT_FOUND');
 PERFORM 1 FROM crm_v05.orders WHERE id=o.native_id AND state='COMPLETE' FOR UPDATE;PERFORM crm_tariff.req(FOUND,'OPERATIONS_NOT_COMPLETE');
 IF o.closed_at IS NULL THEN UPDATE crm_finance_lab.orders SET closed_at=clock_timestamp() WHERE id=p_order;END IF;
 RETURN crm_finance_lab.summary(p_order);
END $$;
-- Block old actual.set for newly linked orders to avoid a second copy of money.
CREATE FUNCTION crm_finance_lab.guard_legacy_actual() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM crm_tariff.req(NOT EXISTS(SELECT 1 FROM crm_finance_lab.orders WHERE native_id=NEW.order_id),'USE_FINANCE_JOURNAL');
 RETURN NEW;
END $$;
CREATE TRIGGER multi_actual_guard BEFORE INSERT OR UPDATE ON crm_v05.actuals FOR EACH ROW EXECUTE FUNCTION crm_finance_lab.guard_legacy_actual();
ALTER TABLE crm_finance_lab.estimates ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_finance_lab.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_finance_lab.ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA crm_finance_lab FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA crm_finance_lab FROM PUBLIC,anon,authenticated;
-- General overhead and inventory procurement, not bank statements. Synthetic LAB.
CREATE TABLE crm_finance_lab.business_ledger(id text PRIMARY KEY,kind text NOT NULL CHECK(kind IN ('expense','inventory_purchase','payment')),cash_minor bigint NOT NULL CHECK(cash_minor>0),cost_minor bigint NOT NULL CHECK(cost_minor>=0),ref text REFERENCES crm_finance_lab.business_ledger(id),note text NOT NULL,actor uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX ON crm_finance_lab.business_ledger(ref);
CREATE TRIGGER protect_business BEFORE UPDATE OR DELETE ON crm_finance_lab.business_ledger FOR EACH ROW EXECUTE FUNCTION crm_finance_lab.no_mutation();
CREATE FUNCTION crm_finance_lab.business_post(p_id text,p_kind text,p_cash bigint,p_cost bigint,p_ref text,p_note text) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE e crm_finance_lab.business_ledger%ROWTYPE;r crm_finance_lab.business_ledger%ROWTYPE;paid bigint;
BEGIN
 PERFORM crm_tariff.req(p_id ~ '^[A-Za-z0-9_-]{1,64}$' AND p_cash BETWEEN 1 AND 1000000000000 AND p_cost BETWEEN 0 AND 1000000000000 AND length(btrim(p_note)) BETWEEN 1 AND 500,'INVALID_BUSINESS_INPUT');
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('business:'||p_id,0));
 SELECT * INTO e FROM crm_finance_lab.business_ledger WHERE id=p_id;
 IF FOUND THEN PERFORM crm_tariff.req(e.kind=p_kind AND e.cash_minor=p_cash AND e.cost_minor=p_cost AND e.ref IS NOT DISTINCT FROM p_ref AND e.note=btrim(p_note),'OPERATION_CONFLICT');RETURN to_jsonb(e);END IF;
 CASE p_kind
 WHEN 'expense' THEN PERFORM crm_tariff.req(p_cost<=p_cash AND p_ref IS NULL,'INVALID_GENERAL_EXPENSE');
 WHEN 'inventory_purchase' THEN PERFORM crm_tariff.req(p_cost=0 AND p_ref IS NULL,'INVENTORY_NOT_EXPENSE');
 WHEN 'payment' THEN
  PERFORM crm_tariff.req(p_cost=0 AND p_ref IS NOT NULL,'INVALID_GENERAL_PAYMENT');
  -- Row lock serializes competing payments of this liability.
  SELECT * INTO r FROM crm_finance_lab.business_ledger WHERE id=p_ref FOR UPDATE;
  PERFORM crm_tariff.req(FOUND AND r.kind IN ('expense','inventory_purchase'),'INVALID_GENERAL_REF');
  SELECT coalesce(sum(cash_minor),0) INTO paid FROM crm_finance_lab.business_ledger WHERE kind='payment' AND ref=p_ref;
  PERFORM crm_tariff.req(p_cash<=r.cash_minor-paid,'GENERAL_PAYMENT_LIMIT');
 ELSE PERFORM crm_tariff.req(false,'UNKNOWN_KIND');
 END CASE;
 INSERT INTO crm_finance_lab.business_ledger(id,kind,cash_minor,cost_minor,ref,note) VALUES(p_id,p_kind,p_cash,p_cost,p_ref,btrim(p_note)) RETURNING * INTO e;
 RETURN to_jsonb(e);
END $$;
CREATE FUNCTION crm_finance_lab.business_summary() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE oi bigint;oo bigint;rec bigint;pay bigint;closedprofit bigint;closedn bigint;openn bigint;generalcost bigint;generalowed bigint;generalpaid bigint;stockowed bigint;stockpaid bigint;
BEGIN
 SELECT coalesce(sum((s->>'cashInMinor')::bigint),0),coalesce(sum((s->>'cashOutMinor')::bigint),0),coalesce(sum((s->>'receivableMinor')::bigint),0),coalesce(sum((s->>'payableMinor')::bigint),0),coalesce(sum((s->>'actualProfitMinor')::bigint),0),count(*) FILTER(WHERE (s->>'closed')::boolean),count(*) FILTER(WHERE NOT (s->>'closed')::boolean)
 INTO oi,oo,rec,pay,closedprofit,closedn,openn FROM (SELECT crm_finance_lab.summary(id) s FROM crm_finance_lab.orders) t;
 SELECT coalesce(sum(cost_minor) FILTER(WHERE kind='expense'),0),coalesce(sum(cash_minor) FILTER(WHERE kind='expense'),0),coalesce(sum(cash_minor) FILTER(WHERE kind='inventory_purchase'),0) INTO generalcost,generalowed,stockowed FROM crm_finance_lab.business_ledger;
 SELECT coalesce(sum(p.cash_minor) FILTER(WHERE r.kind='expense'),0),coalesce(sum(p.cash_minor) FILTER(WHERE r.kind='inventory_purchase'),0) INTO generalpaid,stockpaid FROM crm_finance_lab.business_ledger p JOIN crm_finance_lab.business_ledger r ON r.id=p.ref WHERE p.kind='payment';
 RETURN jsonb_build_object('orderCashInMinor',oi,'orderCashOutMinor',oo,'orderCashNetMinor',oi-oo,'generalCashOutMinor',generalpaid,'stockPurchaseCashOutMinor',stockpaid,'trackedCashNetMinor',oi-oo-generalpaid-stockpaid,'clientReceivableMinor',rec,'orderPayableMinor',pay,'generalPayableMinor',generalowed-generalpaid,'stockPurchasePayableMinor',stockowed-stockpaid,'generalIncurredMinor',generalcost,'closedOrderProfitMinor',closedprofit,'openOrderCount',openn,'closedOrderCount',closedn,'trackedOperatingResultMinor',closedprofit-generalcost,'scope','LAB: recorded orders and business expenses only, not accounting or bank balance');
END $$;
ALTER TABLE crm_finance_lab.business_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA crm_finance_lab FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA crm_finance_lab FROM PUBLIC,anon,authenticated;
-- Only explicit crew amount in the saved synthetic estimate; no automatic 35%.
CREATE FUNCTION crm_finance_lab.quote_values(p_order uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE e crm_finance_lab.estimates%ROWTYPE;v jsonb;a jsonb;ln crm_v05.lines%ROWTYPE;used uuid[]:='{}';rows jsonb:='[]';n numeric;g numeric;vat numeric;m numeric:=0;crew numeric:=0;other numeric;tax numeric;mm numeric;cap numeric;
BEGIN
 SELECT s.* INTO e FROM crm_finance_lab.orders f JOIN crm_finance_lab.estimates s ON s.id=f.estimate_id WHERE f.native_id=p_order;
 PERFORM crm_tariff.req(FOUND,'MULTI_LINK_REQUIRED');v:=e.result;
 n:=(v#>>'{customer,netMinor}')::numeric/100;g:=(v#>>'{customer,grossMinor}')::numeric/100;vat:=(v#>>'{customer,vatRate}')::numeric;
 PERFORM crm_tariff.req(round(n*(1+vat),2)=g,'LEGACY_GROSS_ROUNDING_MISMATCH');
 FOR a IN SELECT value FROM jsonb_array_elements(v->'lines') ORDER BY value->>'lineId' LOOP
  SELECT * INTO ln FROM crm_v05.lines WHERE order_id=p_order AND label=a->>'name' AND qty=(a->>'quantity')::numeric AND unit=a->>'unit' AND NOT id=ANY(used) ORDER BY id LIMIT 1;
  PERFORM crm_tariff.req(FOUND,'ORDER_LINE_MISMATCH');used:=array_append(used,ln.id);
  m:=m+(a->>'materialMinor')::numeric/100;crew:=crew+(a->>'crewMinor')::numeric/100;
  rows:=rows||jsonb_build_array(jsonb_build_object('line_id',ln.id,'source','multi_estimate','estimate_id',e.id,'source_line_id',a->>'lineId','qty',ln.qty,'unit',ln.unit,'amount',(a->>'crewMinor')::numeric/100));
 END LOOP;
 PERFORM crm_tariff.req(cardinality(used)=(SELECT count(*) FROM crm_v05.lines WHERE order_id=p_order),'ORDER_LINE_COUNT');
 other:=(v#>>'{economics,costWithOverheadMinor}')::numeric/100-m-crew;
 tax:=((v#>>'{economics,acquiringMinor}')::numeric+(v#>>'{economics,taxReserveMinor}')::numeric)/100;
 SELECT ceil(greatest((e.catalogue#>>'{settings,targetMargin}')::numeric,min_margin)*10000)/10000 INTO mm FROM crm_v05.settings WHERE singleton;
 cap:=least(1000000000,floor((n*(1-mm)-m-other-tax)*100)/100);
 PERFORM crm_tariff.req(n>0 AND n<=1000000000 AND m>=0 AND other>=0 AND tax>=0 AND crew>0 AND crew<=cap AND mm BETWEEN 0 AND .9 AND n-m-other-tax-crew=(v#>>'{economics,profitMinor}')::numeric/100,'CREW_BUDGET_OR_MARGIN_BLOCKED');
 RETURN jsonb_build_object('customer_net',n,'vat',vat,'materials',m,'other_cost',other,'tax_overhead',tax,'payout_cap',cap,'min_margin',mm,'lines',rows,'base_total',crew);
END $$;
CREATE FUNCTION crm_finance_lab.guard_legacy_quote() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM crm_finance_lab.orders WHERE native_id=NEW.order_id) THEN RETURN NEW;END IF;
 v:=crm_finance_lab.quote_values(NEW.order_id);
 PERFORM crm_tariff.req(NEW.customer_net=(v->>'customer_net')::numeric AND NEW.vat=(v->>'vat')::numeric AND NEW.materials=(v->>'materials')::numeric AND NEW.other_cost=(v->>'other_cost')::numeric AND NEW.tax_overhead=(v->>'tax_overhead')::numeric AND NEW.payout_cap=(v->>'payout_cap')::numeric AND NEW.min_margin=(v->>'min_margin')::numeric AND NEW.lines=v->'lines' AND NEW.base_total=(v->>'base_total')::numeric AND NEW.manual_delta=0 AND NEW.manual_reason='LAB: многопозиционная зафиксированная смета' AND NEW.override_reason='','FROZEN_MULTI_ESTIMATE_REQUIRED');
 RETURN NEW;
END $$;
CREATE TRIGGER multi_quote_guard BEFORE INSERT ON crm_v05.quotes FOR EACH ROW EXECUTE FUNCTION crm_finance_lab.guard_legacy_quote();
CREATE FUNCTION crm_finance_lab.publish_order(p_order text) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE u uuid;f crm_finance_lab.orders%ROWTYPE;o crm_v05.orders%ROWTYPE;e crm_finance_lab.estimates%ROWTYPE;l public.crm_leads%ROWTYPE;q crm_v05.quotes%ROWTYPE;v jsonb;
BEGIN
 u:=crm_tariff.require_admin();SELECT * INTO f FROM crm_finance_lab.orders WHERE id=p_order;PERFORM crm_tariff.req(FOUND,'ORDER_NOT_FOUND');
 SELECT * INTO e FROM crm_finance_lab.estimates WHERE id=f.estimate_id;
 SELECT * INTO l FROM public.crm_leads WHERE request_id=e.lead_id FOR UPDATE;
 SELECT * INTO o FROM crm_v05.orders WHERE id=f.native_id FOR UPDATE;
 IF o.state<>'DRAFT' THEN SELECT * INTO q FROM crm_v05.quotes WHERE order_id=o.id;PERFORM crm_tariff.req(FOUND,'INVALID_STATE');RETURN jsonb_build_object('order_id',o.id,'quote_id',q.id,'state',o.state,'replayed',true);END IF;
 PERFORM crm_tariff.req(l.archived_at IS NULL AND l.updated_at=e.lead_revision,'STALE_LEAD');
 PERFORM 1 FROM crm_v05.settings WHERE singleton FOR SHARE;
 v:=crm_finance_lab.quote_values(o.id);
 INSERT INTO crm_v05.quotes(order_id,customer_net,vat,materials,other_cost,tax_overhead,payout_cap,min_margin,lines,base_total,manual_delta,manual_reason,override_reason,actor)
 VALUES(o.id,(v->>'customer_net')::numeric,(v->>'vat')::numeric,(v->>'materials')::numeric,(v->>'other_cost')::numeric,(v->>'tax_overhead')::numeric,(v->>'payout_cap')::numeric,(v->>'min_margin')::numeric,v->'lines',(v->>'base_total')::numeric,0,'LAB: многопозиционная зафиксированная смета','',u) RETURNING * INTO q;
 PERFORM crm_tariff.req((crm_v05.offer_for(o.id,null)->>'eligible')::boolean,'CREW_BUDGET_BLOCKED');
 UPDATE crm_v05.orders SET state='AVAILABLE' WHERE id=o.id;PERFORM crm_v05.event('MULTI_ESTIMATE_PUBLISHED',o.id,jsonb_build_object('estimate_id',e.id,'quote_id',q.id));
 RETURN jsonb_build_object('order_id',o.id,'quote_id',q.id,'state','AVAILABLE');
END $$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA crm_finance_lab FROM PUBLIC,anon,authenticated;
-- Private material ledger, same order ID and economic journal. Proposed LAB geometry policy.
CREATE TABLE crm_finance_lab.stock(id text PRIMARY KEY,sku text NOT NULL,width int NOT NULL CHECK(width BETWEEN 1 AND 10000),length int NOT NULL CHECK(length BETWEEN 1 AND 100000),cost_minor bigint NOT NULL CHECK(cost_minor>=0),revision bigint NOT NULL DEFAULT 1,parent_id text,actor uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),active boolean NOT NULL DEFAULT true);
CREATE TABLE crm_finance_lab.stock_events(id text PRIMARY KEY,stock_id text NOT NULL,order_id text REFERENCES crm_finance_lab.orders(id),kind text NOT NULL CHECK(kind IN ('receipt','cut')),request jsonb NOT NULL,result jsonb NOT NULL,actor uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TRIGGER stock_events_immutable BEFORE UPDATE OR DELETE ON crm_finance_lab.stock_events FOR EACH ROW EXECUTE FUNCTION crm_finance_lab.no_mutation();
ALTER TABLE crm_finance_lab.stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_finance_lab.stock_events ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION crm_finance_lab.stock_receive(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE op text:=p->>'id';sid text:=p->>'stock_id';sk text:=btrim(p->>'sku');w int:=(p->>'width')::int;h int:=(p->>'length')::int;value bigint:=(p->>'cost_minor')::bigint;gross bigint:=(p->>'purchase_minor')::bigint;e crm_finance_lab.stock_events%ROWTYPE;r jsonb;u uuid;
BEGIN
 u:=crm_tariff.require_admin();
 PERFORM crm_tariff.req(p-ARRAY['id','stock_id','sku','width','length','cost_minor','purchase_minor','note','confirm']='{}'::jsonb AND op~'^[A-Za-z0-9_-]{1,50}$' AND sid~'^[A-Za-z0-9_-]{1,64}$' AND length(sk) BETWEEN 1 AND 100 AND w BETWEEN 1 AND 10000 AND h BETWEEN 1 AND 100000 AND value BETWEEN 0 AND 1000000000000 AND length(btrim(p->>'note')) BETWEEN 1 AND 500,'INVALID_STOCK_RECEIPT');
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stock:'||op,0));
 SELECT * INTO e FROM crm_finance_lab.stock_events WHERE id=op;
 IF FOUND THEN PERFORM crm_tariff.req(e.actor=u AND e.request=p,'OPERATION_CONFLICT');RETURN e.result;END IF;
 IF gross IS NOT NULL THEN
  PERFORM crm_tariff.req(gross>0 AND value<=gross,'STOCK_PURCHASE_AMOUNT');
  PERFORM crm_finance_lab.business_post('stock-buy-'||op,'inventory_purchase',gross,0,NULL,p->>'note');
 END IF;
 INSERT INTO crm_finance_lab.stock(id,sku,width,length,cost_minor) VALUES(sid,sk,w,h,value);
 r:=jsonb_build_object('stock_id',sid,'revision',1,'valueMinor',value);
 INSERT INTO crm_finance_lab.stock_events(id,stock_id,kind,request,result) VALUES(op,sid,'receipt',p,r);RETURN r;
END $$;
CREATE FUNCTION crm_finance_lab.stock_cut(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE op text:=p->>'id';sid text:=p->>'stock_id';oid text:=p->>'order_id';s crm_finance_lab.stock%ROWTYPE;f crm_finance_lab.orders%ROWTYPE;e crm_finance_lab.stock_events%ROWTYPE;used int:=(p->>'used')::int;mg int:=(p->>'margin')::int;minside int:=(p->>'min_offcut')::int; cells jsonb:='[]'; a jsonb;b jsonb;r jsonb;net bigint:=0;reusable bigint:=0;area bigint;whole bigint;tail bigint;gross bigint;remaining bigint;scrap bigint;ap bigint;prior bigint:=0;cum bigint:=0;next bigint;idx int:=0;cx int;cy int;cw int;ch int;kind text;keep boolean;newid text;ids jsonb:='[]';u uuid;
BEGIN
 u:=crm_tariff.require_admin();
 PERFORM crm_tariff.req(p-ARRAY['id','stock_id','order_id','revision','used','margin','min_offcut','cells','confirm']='{}'::jsonb AND op~'^[A-Za-z0-9_-]{1,50}$' AND mg BETWEEN 0 AND 500 AND minside BETWEEN 1 AND 10000 AND jsonb_typeof(p->'cells')='array' AND jsonb_array_length(p->'cells') BETWEEN 1 AND 600,'INVALID_CUT');
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stock:'||op,0));
 SELECT * INTO e FROM crm_finance_lab.stock_events WHERE id=op;IF FOUND THEN PERFORM crm_tariff.req(e.actor=u AND e.request=p,'OPERATION_CONFLICT');RETURN e.result;END IF;
 SELECT * INTO f FROM crm_finance_lab.orders WHERE id=oid FOR UPDATE;PERFORM crm_tariff.req(FOUND AND f.closed_at IS NULL,'ORDER_NOT_OPEN');
 PERFORM 1 FROM crm_v05.orders WHERE id=f.native_id AND state<>'CANCELLED' FOR UPDATE;PERFORM crm_tariff.req(FOUND,'NATIVE_ORDER_NOT_OPEN');
 SELECT * INTO s FROM crm_finance_lab.stock WHERE id=sid FOR UPDATE;PERFORM crm_tariff.req(FOUND AND s.active AND s.revision=(p->>'revision')::bigint AND used BETWEEN 1 AND s.length,'STOCK_STALE_OR_SHORT');
 area:=s.width::bigint*used;whole:=s.width::bigint*s.length;
 FOR a IN SELECT value FROM jsonb_array_elements(p->'cells') LOOP
  PERFORM crm_tariff.req(a-ARRAY['x','y','w','h','kind','keep']='{}'::jsonb AND jsonb_typeof(a->'x')='number' AND jsonb_typeof(a->'y')='number' AND jsonb_typeof(a->'w')='number' AND jsonb_typeof(a->'h')='number','INVALID_CELL');
  cx:=(a->>'x')::int;cy:=(a->>'y')::int;cw:=(a->>'w')::int;ch:=(a->>'h')::int;kind:=a->>'kind';
  PERFORM crm_tariff.req(cx>=0 AND cy>=0 AND cw>0 AND ch>0 AND cx::bigint+cw<=s.width AND cy::bigint+ch<=used AND kind IN ('rect','circle','offcut'),'CELL_BOUNDS');
  FOR b IN SELECT value FROM jsonb_array_elements(cells) LOOP
   PERFORM crm_tariff.req(cx+cw<=(b->>'x')::int OR cy+ch<=(b->>'y')::int OR (b->>'x')::int+(b->>'w')::int<=cx OR (b->>'y')::int+(b->>'h')::int<=cy,'CELL_OVERLAP');
  END LOOP;
  cells:=cells||jsonb_build_array(a);
  IF kind='offcut' THEN
   PERFORM crm_tariff.req(jsonb_typeof(a->'keep')='boolean','OFFCUT_CONFIRM_REQUIRED');keep:=(a->>'keep')::boolean;
   IF keep THEN PERFORM crm_tariff.req(cw>=minside AND ch>=minside,'OFFCUT_TOO_SMALL');reusable:=reusable+cw::bigint*ch;END IF;
  ELSE
   PERFORM crm_tariff.req(cw>2*mg AND ch>2*mg AND (kind<>'circle' OR cw=ch),'INVALID_SURFACE');
   net:=net+CASE WHEN kind='circle' THEN round(pi()::numeric*(cw-2*mg)::numeric*(cw-2*mg)/4)::bigint ELSE (cw-2*mg)::bigint*(ch-2*mg) END;
  END IF;
 END LOOP;
 SELECT sum((x->>'w')::bigint*(x->>'h')::bigint) INTO ap FROM jsonb_array_elements(cells) x;
 PERFORM crm_tariff.req(ap=area AND net>0 AND area>=net+reusable,'CUT_AREA_RECONCILIATION');
 tail:=round(s.cost_minor::numeric*(whole-area)/whole)::bigint;gross:=s.cost_minor-tail;remaining:=s.length-used;scrap:=area-net-reusable;
 UPDATE crm_finance_lab.stock SET length=CASE WHEN remaining=0 THEN length ELSE remaining::int END,cost_minor=tail,active=remaining>0,revision=revision+1 WHERE id=sid;
 FOR a IN SELECT value FROM jsonb_array_elements(cells) WHERE value->>'kind'='offcut' AND (value->>'keep')::boolean LOOP
  cum:=cum+(a->>'w')::bigint*(a->>'h')::bigint;next:=round(gross::numeric*cum/area)::bigint;idx:=idx+1;newid:='O-'||op||'-'||idx;
  INSERT INTO crm_finance_lab.stock(id,sku,width,length,cost_minor,parent_id) VALUES(newid,s.sku,(a->>'w')::int,(a->>'h')::int,next-prior,sid);prior:=next;ids:=ids||jsonb_build_array(newid);
 END LOOP;
 -- Direct stock-use posting is denied by public post; only this checked transaction writes it.
 IF gross-prior>0 THEN INSERT INTO crm_finance_lab.ledger(id,order_id,kind,cash_minor,cost_minor,ref,note) VALUES('stock-cut-'||op,oid,'stock_use',0,gross-prior,NULL,'Раскрой склада: '||sid);END IF;
 r:=jsonb_build_object('stock_id',sid,'order_id',oid,'usedMm',used,'netMm2',net,'reusableMm2',reusable,'scrapMm2',scrap,'costMinor',gross-prior,'reusableCostMinor',prior,'newStockIds',ids,'remainingMm',remaining);
 INSERT INTO crm_finance_lab.stock_events(id,stock_id,order_id,kind,request,result) VALUES(op,sid,oid,'cut',p,r);RETURN r;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA crm_finance_lab FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA crm_finance_lab FROM PUBLIC,anon,authenticated;
-- One narrow admin RPC; private schema and audit actors. No anonymous access.
CREATE FUNCTION public.crm_multi_flow(p_action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('request_id',z.request_id,'version',z.version,'gross',z.gross,'lead_updated_at',z.lead_revision,'stale',z.lead_revision IS DISTINCT FROM l.updated_at,'kind',z.kind)) FROM (SELECT DISTINCT ON (a.request_id) * FROM (SELECT e.lead_id request_id,e.version,(e.result#>>'{customer,grossMinor}')::numeric/100 gross,e.lead_revision,e.created_at,e.id,'multi' kind FROM crm_finance_lab.estimates e WHERE e.lead_id IN (SELECT value::uuid FROM jsonb_array_elements_text(p->'ids')) UNION ALL SELECT s.request_id,(s.catalogue->>'version')::bigint,(s.result#>>'{customer,gross}')::numeric,s.lead_updated_at,s.created_at,s.id::text,'single' FROM crm_tariff.snapshots s WHERE s.request_id IN (SELECT value::uuid FROM jsonb_array_elements_text(p->'ids'))) a ORDER BY a.request_id,a.created_at DESC,a.id DESC) z JOIN public.crm_leads l ON l.request_id=z.request_id),'[]'::jsonb);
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
