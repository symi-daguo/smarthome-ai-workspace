-- 1.3.2：删除档权限 + 产物软删

-- ① 产物删除改软删：行保留（打 deletedAt 标记），物理文件保留，快照还原可完整恢复。
--    物理回收只发生在 storage/cleanup（不可回滚）。
ALTER TABLE "MediaAsset" ADD COLUMN "deletedAt" TIMESTAMP(3);
CREATE INDEX "MediaAsset_deletedAt_idx" ON "MediaAsset"("deletedAt");

-- ② 删除档权限：破坏性删除不再只要 write 级权限。
--    ②③ 可单独补跑（都用 ON CONFLICT）；① 建列不可重入，重复执行会因列已存在而失败。
INSERT INTO "Permission" ("id", "action", "description")
SELECT gen_random_uuid()::text, a, a
FROM unnest(ARRAY[
  'quote:delete',
  'order:delete',
  'content:delete',
  'knowledge:delete',
  'benchmark:delete',
  'cs:delete'
]) AS a
ON CONFLICT ("action") DO NOTHING;

-- ③ 存量管理员回填：新 action 不会自动落到已有角色上，
--    不回填的话升级后没人能删（这正是 1.3.2 要修的洞之一）。
--    只回填管理员角色；普通岗位角色按最小权限保持不给 —— 需要时由管理员在「团队与接入」里显式授予。
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p
  ON p."action" IN ('quote:delete', 'order:delete', 'content:delete', 'knowledge:delete', 'benchmark:delete', 'cs:delete')
WHERE r."key" IN ('super_admin', 'tenant_admin')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;