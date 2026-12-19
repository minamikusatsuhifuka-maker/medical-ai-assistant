-- 2026-12-20 summarize-next-adjust §2: 処方の取り出し結果を、その記録（records）に残す列を足す（追加だけ・既存の行は null のまま）
-- 「⚡要約して次へ」で処方の取り出しを待たずに切り替えるため、遅れて返った結果を記録の id で書き戻す
alter table public.records add column if not exists rx_items jsonb;
comment on column public.records.rx_items is '要約から取り出した処方（/api/extract-rx の items）。取り出しが済んだら記録の id で書く';
