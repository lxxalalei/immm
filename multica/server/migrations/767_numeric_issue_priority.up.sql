-- Support 1-9 numeric issue priorities alongside 'none' and legacy string keys.
ALTER TABLE issue DROP CONSTRAINT IF EXISTS issue_priority_check;
ALTER TABLE issue
  ADD CONSTRAINT issue_priority_check
  CHECK (priority IN ('1', '2', '3', '4', '5', '6', '7', '8', '9', 'none', 'urgent', 'high', 'medium', 'low'));

UPDATE issue
SET priority = CASE priority
  WHEN 'urgent' THEN '9'
  WHEN 'high' THEN '7'
  WHEN 'medium' THEN '5'
  WHEN 'low' THEN '3'
  ELSE priority
END
WHERE priority IN ('urgent', 'high', 'medium', 'low');
