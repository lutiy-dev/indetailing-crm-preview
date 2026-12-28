-- Actual snapshot count and actual cash ledger metrics for the main demo dashboard.
CREATE FUNCTION public.crm_finance_overview() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s jsonb;quoted bigint;gross bigint;
BEGIN
 PERFORM crm_tariff.require_admin();s:=crm_finance_lab.business_summary();
 SELECT count(*),coalesce(sum(z.gross_minor),0) INTO quoted,gross FROM (
 SELECT DISTINCT ON (q.lead_id) q.lead_id,q.gross_minor FROM (
  SELECT e.lead_id,(e.result#>>'{customer,grossMinor}')::bigint gross_minor,e.created_at,e.id,EXISTS(SELECT 1 FROM crm_finance_lab.orders f WHERE f.estimate_id=e.id) linked FROM crm_finance_lab.estimates e
  UNION ALL SELECT t.request_id,((t.result#>>'{customer,gross}')::numeric*100)::bigint,t.created_at,t.id::text,EXISTS(SELECT 1 FROM crm_v05.snapshot_order_links f WHERE f.snapshot_id=t.id) FROM crm_tariff.snapshots t
 ) q JOIN public.crm_leads l ON l.request_id=q.lead_id WHERE l.archived_at IS NULL ORDER BY q.lead_id,q.linked DESC,q.created_at DESC,q.id DESC
 ) z;
 RETURN jsonb_build_object('activeQuoted',quoted,'quotedGrossMinor',CASE WHEN quoted>0 THEN gross END,'cashInMinor',s->'orderCashInMinor','cashOutMinor',(s->>'orderCashOutMinor')::bigint+(s->>'generalCashOutMinor')::bigint+(s->>'stockPurchaseCashOutMinor')::bigint,'cashNetMinor',s->'trackedCashNetMinor','receivableMinor',s->'clientReceivableMinor','payableMinor',(s->>'orderPayableMinor')::bigint+(s->>'generalPayableMinor')::bigint+(s->>'stockPurchasePayableMinor')::bigint,'closedOrderCount',s->'closedOrderCount','closedOrderProfitMinor',CASE WHEN (s->>'closedOrderCount')::bigint>0 THEN s->'closedOrderProfitMinor' END,'operatingResultMinor',s->'trackedOperatingResultMinor','scope','saved LAB snapshots and linked journal; not bank balance');
END $$;
REVOKE ALL ON FUNCTION public.crm_finance_overview() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_finance_overview() TO authenticated;
