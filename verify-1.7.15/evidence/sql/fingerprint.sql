SELECT s.relname || '|' || s.cnt || '|' || COALESCE(s.fp, '-')
FROM (
  SELECT c.relname,
         ((xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', c.relname), false, true, '')))[1]::text)::bigint AS cnt,
         (xpath('/row/c/text()', query_to_xml(format('SELECT md5(COALESCE(string_agg(t::text, ''~'' ORDER BY t::text), '''')) AS c FROM public.%I t', c.relname), false, true, '')))[1]::text AS fp
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r'
) s
ORDER BY 1
