-- Управленческий LAB-отчёт. Dates in Europe/Moscow, immutable report snapshot, no actual bank movement.
CREATE SCHEMA crm_reports_lab;
REVOKE ALL ON SCHEMA crm_reports_lab FROM PUBLIC,anon,authenticated;
CREATE TABLE crm_reports_lab.finance_reports(id uuid PRIMARY KEY,date_from date NOT NULL,date_to date NOT NULL,actor uuid NOT NULL REFERENCES auth.users(id),request jsonb NOT NULL,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE crm_reports_lab.finance_reports ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER finance_reports_immutable BEFORE UPDATE OR DELETE ON crm_reports_lab.finance_reports FOR EACH ROW EXECUTE FUNCTION crm_v05.immutable_row();
CREATE FUNCTION crm_reports_lab.calculate(p_from date,p_to date) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH order_cash AS (
 SELECT l.order_id,coalesce(md.paid_on,(l.created_at AT TIME ZONE 'Europe/Moscow')::date) event_day,l.kind,l.cash_minor
 FROM crm_finance_lab.ledger l LEFT JOIN crm_finance_lab.payment_details md ON md.ledger_id=l.id WHERE l.kind IN ('receipt','refund','expense_payment')
), business_cash AS (
 SELECT (b.created_at AT TIME ZONE 'Europe/Moscow')::date event_day,CASE r.kind WHEN 'inventory_purchase' THEN 'stock_payment' ELSE 'general_payment' END kind,b.cash_minor
 FROM crm_finance_lab.business_ledger b JOIN crm_finance_lab.business_ledger r ON r.id=b.ref WHERE b.kind='payment'
), cash AS (
 SELECT event_day,kind,cash_minor FROM order_cash UNION ALL SELECT event_day,kind,cash_minor FROM business_cash
), close_orders AS (
 SELECT (o.closed_at AT TIME ZONE 'Europe/Moscow')::date event_day,(e.result#>>'{customer,netMinor}')::bigint revenue,
 coalesce((SELECT sum(l.cost_minor) FROM crm_finance_lab.ledger l WHERE l.order_id=o.id AND l.kind IN ('expense','stock_use')),0)::bigint cost
 FROM crm_finance_lab.orders o JOIN crm_finance_lab.estimates e ON e.id=o.estimate_id WHERE o.closed_at IS NOT NULL
), incurred AS (
 SELECT (l.created_at AT TIME ZONE 'Europe/Moscow')::date event_day,'order' kind,l.cost_minor FROM crm_finance_lab.ledger l WHERE l.kind IN ('expense','stock_use')
 UNION ALL SELECT (b.created_at AT TIME ZONE 'Europe/Moscow')::date,'general',b.cost_minor FROM crm_finance_lab.business_ledger b WHERE b.kind='expense'
), ctot AS (
 SELECT coalesce(sum(cash_minor) FILTER(WHERE kind='receipt' AND event_day BETWEEN p_from AND p_to),0) receipts,
 coalesce(sum(cash_minor) FILTER(WHERE kind='refund' AND event_day BETWEEN p_from AND p_to),0) refunds,
 coalesce(sum(cash_minor) FILTER(WHERE kind='expense_payment' AND event_day BETWEEN p_from AND p_to),0) order_paid,
 coalesce(sum(cash_minor) FILTER(WHERE kind='general_payment' AND event_day BETWEEN p_from AND p_to),0) general_paid,
 coalesce(sum(cash_minor) FILTER(WHERE kind='stock_payment' AND event_day BETWEEN p_from AND p_to),0) stock_paid,
 coalesce(sum(CASE WHEN kind='receipt' THEN cash_minor ELSE -cash_minor END) FILTER(WHERE event_day<p_from),0) prior_flow
 FROM cash
), profit AS (
 SELECT count(*) completed,coalesce(sum(revenue),0) revenue,coalesce(sum(cost),0) order_cost FROM close_orders WHERE event_day BETWEEN p_from AND p_to
), inc AS (
 SELECT coalesce(sum(cost_minor) FILTER(WHERE kind='order'),0) entered_order_cost,coalesce(sum(cost_minor) FILTER(WHERE kind='general'),0) general_cost FROM incurred WHERE event_day BETWEEN p_from AND p_to
), receivables AS (
 SELECT coalesce(sum((e.result#>>'{customer,grossMinor}')::bigint-coalesce((SELECT sum(CASE k.kind WHEN 'receipt' THEN k.cash_minor WHEN 'refund' THEN -k.cash_minor ELSE 0 END) FROM order_cash k WHERE k.order_id=o.id AND k.event_day<=p_to),0)),0) due
 FROM crm_finance_lab.orders o JOIN crm_finance_lab.estimates e ON e.id=o.estimate_id WHERE (o.created_at AT TIME ZONE 'Europe/Moscow')::date<=p_to
), liabilities AS (
 SELECT coalesce((SELECT sum(l.cash_minor) FROM crm_finance_lab.ledger l WHERE l.kind='expense' AND (l.created_at AT TIME ZONE 'Europe/Moscow')::date<=p_to),0)-coalesce((SELECT sum(k.cash_minor) FROM order_cash k WHERE k.kind='expense_payment' AND event_day<=p_to),0) order_due,
 coalesce((SELECT sum(b.cash_minor) FROM crm_finance_lab.business_ledger b WHERE kind='expense' AND (b.created_at AT TIME ZONE 'Europe/Moscow')::date<=p_to),0)-coalesce((SELECT sum(k.cash_minor) FROM business_cash k WHERE k.kind='general_payment' AND event_day<=p_to),0) general_due,
 coalesce((SELECT sum(b.cash_minor) FROM crm_finance_lab.business_ledger b WHERE kind='inventory_purchase' AND (b.created_at AT TIME ZONE 'Europe/Moscow')::date<=p_to),0)-coalesce((SELECT sum(k.cash_minor) FROM business_cash k WHERE k.kind='stock_payment' AND event_day<=p_to),0) stock_due
), days AS (
 SELECT event_day FROM cash WHERE event_day BETWEEN p_from AND p_to UNION SELECT event_day FROM close_orders WHERE event_day BETWEEN p_from AND p_to UNION SELECT event_day FROM incurred WHERE event_day BETWEEN p_from AND p_to
), daily AS (
 SELECT coalesce(jsonb_agg(jsonb_build_object('day',d.event_day,'receivedMinor',coalesce((SELECT sum(cash_minor) FROM cash WHERE event_day=d.event_day AND kind='receipt'),0),'cashOutMinor',coalesce((SELECT sum(cash_minor) FROM cash WHERE event_day=d.event_day AND kind<>'receipt'),0),'closedRevenueMinor',coalesce((SELECT sum(revenue) FROM close_orders WHERE event_day=d.event_day),0),'closedOrderCostMinor',coalesce((SELECT sum(cost) FROM close_orders WHERE event_day=d.event_day),0),'generalIncurredMinor',coalesce((SELECT sum(cost_minor) FROM incurred WHERE event_day=d.event_day AND kind='general'),0)) ORDER BY d.event_day),'[]') rows FROM days d
)
SELECT jsonb_build_object('mode','LAB_MANAGEMENT_REPORT','from',p_from,'to',p_to,'timezone','Europe/Moscow','generatedAt',clock_timestamp(),
 'receivedMinor',c.receipts,'refundMinor',c.refunds,'orderPaidMinor',c.order_paid,'generalPaidMinor',c.general_paid,'stockPaidMinor',c.stock_paid,
 'cashOutMinor',c.refunds+c.order_paid+c.general_paid+c.stock_paid,
 'cashNetMinor',c.receipts-c.refunds-c.order_paid-c.general_paid-c.stock_paid,'priorTrackedFlowMinor',c.prior_flow,'cumulativeTrackedFlowMinor',c.prior_flow+c.receipts-c.refunds-c.order_paid-c.general_paid-c.stock_paid,
 'closedOrderCount',p.completed,'recognizedNetRevenueMinor',p.revenue,'recognizedOrderCostMinor',p.order_cost,'closedOrderProfitMinor',CASE WHEN p.completed>0 THEN p.revenue-p.order_cost END,'generalIncurredMinor',i.general_cost,'operatingResultMinor',p.revenue-p.order_cost-i.general_cost,'enteredOrderCostsMinor',i.entered_order_cost,
 'receivableAtEndMinor',r.due,'orderPayableAtEndMinor',l.order_due,'generalPayableAtEndMinor',l.general_due,'stockPayableAtEndMinor',l.stock_due,'daily',d.rows,
 'notice','Данные только по зарегистрированным операциям LAB. Поступления/возвраты — по дате платежа, остальные записи — по дате фиксации, прибыль заказов — по дате финансового закрытия. Накопленный поток не остаток счёта; начальные остатки, налоговый и официальный бухгалтерский учёт не подключены. Отмены и корректировки договорных сумм требуют отдельной сверки.')
FROM ctot c CROSS JOIN profit p CROSS JOIN inc i CROSS JOIN receivables r CROSS JOIN liabilities l CROSS JOIN daily d
$$;
CREATE FUNCTION public.crm_finance_report(p_action text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid;f date;t date;op uuid;d crm_reports_lab.finance_reports%ROWTYPE;payload jsonb;
BEGIN
 u:=crm_tariff.require_admin();PERFORM crm_tariff.req(jsonb_typeof(p)='object','INVALID_PAYLOAD');
 IF p_action='list' THEN RETURN coalesce((SELECT jsonb_agg(z.obj) FROM (SELECT to_jsonb(r)-'request'-'actor' obj FROM crm_reports_lab.finance_reports r ORDER BY created_at DESC LIMIT 50) z),'[]');END IF;
 IF p_action='get' THEN SELECT * INTO d FROM crm_reports_lab.finance_reports WHERE id=(p->>'id')::uuid;PERFORM crm_tariff.req(FOUND,'REPORT_NOT_FOUND');RETURN to_jsonb(d)-'request'-'actor';END IF;
 PERFORM crm_tariff.req(p_action IN ('preview','save') AND p-ARRAY['id','from','to','confirm']='{}'::jsonb,'INVALID_PAYLOAD');
 f:=(p->>'from')::date;t:=(p->>'to')::date;PERFORM crm_tariff.req(f>=DATE '2020-01-01' AND f<=t AND t<=(clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date AND t-f<=365,'INVALID_PERIOD');
 IF p_action='preview' THEN RETURN crm_reports_lab.calculate(f,t);END IF;
 PERFORM crm_tariff.req(p->'confirm'='true'::jsonb AND p?'id','CONFIRM_REQUIRED');op:=(p->>'id')::uuid;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('report:'||op::text,0));
 SELECT * INTO d FROM crm_reports_lab.finance_reports WHERE id=op;IF FOUND THEN PERFORM crm_tariff.req(d.actor=u AND d.request=p,'OPERATION_CONFLICT');RETURN to_jsonb(d)-'request'-'actor';END IF;
 payload:=crm_reports_lab.calculate(f,t);
 INSERT INTO crm_reports_lab.finance_reports(id,date_from,date_to,actor,request,payload) VALUES(op,f,t,u,p,payload) RETURNING * INTO d;RETURN to_jsonb(d)-'actor'-'request';
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA crm_reports_lab FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA crm_reports_lab FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.crm_finance_report(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_finance_report(text,jsonb) TO authenticated;
