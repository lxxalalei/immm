UPDATE issue
SET priority = CASE priority
  WHEN '9' THEN 'urgent'
  WHEN '8' THEN 'urgent'
  WHEN '7' THEN 'high'
  WHEN '6' THEN 'high'
  WHEN '5' THEN 'medium'
  WHEN '4' THEN 'medium'
  WHEN '3' THEN 'low'
  WHEN '2' THEN 'low'
  WHEN '1' THEN 'low'
  ELSE priority
END
WHERE priority IN ('1', '2', '3', '4', '5', '6', '7', '8', '9');

ALTER TABLE issue DROP CONSTRAINT IF EXISTS issue_priority_check;
ALTER TABLE issue
  ADD CONSTRAINT issue_priority_check
  CHECK (priority IN ('urgent', 'high', 'medium', 'low', 'none'));
