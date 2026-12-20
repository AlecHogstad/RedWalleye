-- Total yardage per tee set, as printed on the scorecard. Per-hole yards live
-- in hole_data but are often only known for one tee; the card's total is
-- what the tee picker shows and sorts by.
alter table public.tees add column yardage integer;
