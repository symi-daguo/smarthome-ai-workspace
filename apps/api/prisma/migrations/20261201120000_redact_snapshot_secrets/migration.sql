-- 1.3.5：一次性清洗历史快照里的明文密钥
--
-- 1.3.2 起写入快照时会脱敏 apiKey / comfyApiKey，但更早写下的 ChangeSnapshot.data
-- 仍是整行副本（明文 Key 在内），而且 1.3.5 之前的导出接口会把整表原样带出去
-- （下载文件 + uploads/backups 各一份）。
--
-- 这里把历史 data 里**任意层级**的 apiKey / comfyApiKey 就地删除：
-- 快照只是还原点副本，密钥不该存在里面（快照还原本来也不回滚密钥）。
--
-- 不可逆：升级前先 GET /api/admin/backup 导出留底；执行后需要密钥的配置
-- 仍以现库 ModelSetting / ModelProfile 为准。uploads/backups 下的旧文件
-- 不受本迁移影响，需运维手工清理（1.3.5 起新导出的文件已不含快照数据）。

CREATE OR REPLACE FUNCTION "_strip_snapshot_secrets"(node jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  out jsonb;
  k text;
  v jsonb;
BEGIN
  IF node IS NULL THEN
    RETURN NULL;
  END IF;
  CASE jsonb_typeof(node)
    WHEN 'object' THEN
      out := '{}'::jsonb;
      FOR k, v IN SELECT key, value FROM jsonb_each(node) LOOP
        CONTINUE WHEN k IN ('apiKey', 'comfyApiKey');
        out := jsonb_set(out, ARRAY[k], "_strip_snapshot_secrets"(v), true);
      END LOOP;
      RETURN out;
    WHEN 'array' THEN
      SELECT coalesce(jsonb_agg("_strip_snapshot_secrets"(elem)), '[]'::jsonb)
        INTO out
        FROM jsonb_array_elements(node) AS elem;
      RETURN out;
    ELSE
      RETURN node;
  END CASE;
END;
$$;

-- 命中判断不区分大小写：两种 Key 字段名大小写不同，一次扫完。
DO $$
DECLARE
  affected integer;
BEGIN
  UPDATE "ChangeSnapshot"
     SET data = "_strip_snapshot_secrets"(data)
   WHERE data::text ILIKE '%apikey%';
  GET DIAGNOSTICS affected = ROW_COUNT;
  RAISE NOTICE '1.3.5 redact snapshot secrets: % rows updated', affected;
END;
$$;

DROP FUNCTION "_strip_snapshot_secrets"(jsonb);