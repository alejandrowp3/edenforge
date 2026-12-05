ALTER TABLE edenforge.team_receipt_counts
  DROP CONSTRAINT team_receipt_counts_receipts_check,
  ADD CONSTRAINT team_receipt_counts_receipts_check CHECK (receipts BETWEEN 0 AND 306);
