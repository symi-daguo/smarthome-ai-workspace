/**
 * 备份/恢复脚本的行为级检查（用假 docker 跑真实脚本，不碰真容器、不碰真数据）。
 *
 * **为什么单独写**：这两个脚本是「数据能不能回来」的最后一道保险，而它们的失败方式
 * 极其隐蔽 —— 脚本不报错、退出码是 0，只是**某一步根本没做**。
 *
 * 实测踩到过的真 bug（本次修复）：
 *   restore-full.sh 先 `docker compose stop api`（恢复期间必须停，防写入混合状态），
 *   紧接着又 `docker exec "$API_CID" tar ...` 去恢复产物卷 ——
 *   容器已经停了，exec 必然失败，于是**产物卷从来没被恢复过**，
 *   而脚本只 warn 一句、退出码仍是 0。预演模式测不出来（预演根本不执行这一步）。
 *   后果：数据库恢复了、文件没恢复 → MediaAsset 的行全在、文件全不在 → 方案残缺。
 *
 * 1.7.14 加固后又多了一批要守的行为（都是「脚本看起来成功、其实没做」的同类）：
 *   - manifest 必须带版本 / 迁移条数 / 表数 / 逐表行数 / sha256，缺一项恢复时就无从对账；
 *   - 恢复必须**先** `pg_restore --list` 回读，再真恢复 —— 截断的 dump 不能拿去盖好数据；
 *   - 恢复后逐表行数对账，不一致必须非零退出（不是 warn 一句就完）；
 *   - 恢复到「更脏」的库时，多余对象要逐表点名告警，不能静默；
 *   - dump 与 uploads 先写临时目录、manifest 最后落盘、整体原子改名，失败不留半成品；
 *   - 非 docker compose 的宿主直连 PG 模式（DATABASE_URL + UPLOADS_DIR）要与 docker 模式同语义。
 *
 * 运行：
 *   node apps/api/test/backup-scripts.mjs
 *
 * 退出码：0 全过 / 1 有断言失败。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');
const appVersion = readFileSync(join(repoRoot, 'VERSION'), 'utf8').trim();

let failed = 0;
let passed = 0;
function check(name, ok, extra = '') {
  if (ok) {
    passed += 1;
    console.log(`✓ ${name}`);
  } else {
    failed += 1;
    console.error(`✗ ${name}${extra ? ' —— ' + extra : ''}`);
  }
}

const tmp = mkdtempSync(join(tmpdir(), 'backup-scripts-'));
const binDir = join(tmp, 'bin');
mkdirSync(binDir, { recursive: true });

// 假 docker 放进 PATH 最前面，真 docker 永远不会被调到
const fakeDocker = join(binDir, 'docker');
writeFileSync(fakeDocker, `#!/usr/bin/env bash\nexec "${process.execPath}" "${join(here, 'fake-docker.mjs')}" "$@"\n`);
chmodSync(fakeDocker, 0o755);

/**
 * 继承环境里与「模式判定」相关的一切变量都要剥掉。
 *
 * **这是 CI 必红的根因**：两个脚本的模式判定是
 * `DB_MODE="${BACKUP_DB_MODE:-auto}"` → auto 时「有 DATABASE_URL 就 host」。
 * 本机没有 DATABASE_URL，auto 落到 docker、假 docker 全部生效；
 * 而 CI 的口径里 DATABASE_URL 一定存在（服务容器），auto 就落到 host ——
 * 于是用例拿着假 dump 去喂**真实的 pg_restore**、去连**真实数据库**，
 * 9 个 docker 用例整批失败（实测 20/57）。
 *
 * 用例必须自己声明模式，不能靠「环境里恰好没设什么」这种巧合：
 * 默认显式 `BACKUP_DB_MODE=docker`（个别用例用 env 参数覆盖成 host）。
 */
const INHERITED_ENV = { ...process.env };
for (const key of ['DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGOPTIONS', 'PGSSLMODE']) {
  delete INHERITED_ENV[key];
}

/** 跑一次脚本，把 docker 调用记进 log，返回 { code, log, raw } */
function runScript(script, args, env = {}) {
  const log = join(tmp, `docker-${Math.random().toString(36).slice(2)}.log`);
  const res = { code: 0, log: [], raw: '' };
  try {
    res.raw = execFileSync('bash', [join(repoRoot, 'scripts', script), ...args], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: {
        ...INHERITED_ENV,
        BACKUP_DB_MODE: 'docker',
        PATH: `${binDir}:${INHERITED_ENV.PATH ?? ''}`,
        FAKE_DOCKER_LOG: log,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    res.code = e.status ?? 1;
    res.raw = `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
  try {
    res.log = readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    res.log = [];
  }
  try {
    res.stderr = readFileSync(log.replace(/docker-/, 'stderr-'), 'utf8');
  } catch {
    // 不关心
  }
  return res;
}

/** 找出所有涉及 uploads 卷操作的 docker 调用 */
const volumeCalls = (log) => log.filter((a) => a.some((s) => typeof s === 'string' && s.includes('/repo/uploads')));
/** 「真的去恢复」的 pg_restore 调用（排除只读的 --list 回读） */
const isRestoreCall = (a) => {
  const cmd = a.join(' ');
  return a[0] === 'exec' && cmd.includes('pg_restore') && !cmd.includes('--list');
};
const realRestore = (log) => log.find(isRestoreCall);
const isListCall = (a) => a[0] === 'exec' && a.join(' ').includes('pg_restore') && a.join(' ').includes('--list');

// ---------------------------------------------------------------- 1. 造一份假备份（带逐表行数与 toc）
const srcDir = join(tmp, 'snapshot');
mkdirSync(srcDir, { recursive: true });
writeFileSync(join(srcDir, 'db.dump'), 'fake-db-dump');
writeFileSync(join(srcDir, 'uploads.tar.gz'), gzipSync(Buffer.from('fake-uploads-tar')));
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const FIXTURE_ROWS = { User: 2, Order: 5, _prisma_migrations: 40 };
const writeManifest = (extra = {}) =>
  writeFileSync(
    join(srcDir, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 2,
      toc: { entries: 9, tableData: 3 },
      database: { migrations: 40, tables: 3, rows: FIXTURE_ROWS },
      pieces: {
        db: { file: 'db.dump', sha256: sha(join(srcDir, 'db.dump')) },
        uploads: { file: 'uploads.tar.gz', sha256: sha(join(srcDir, 'uploads.tar.gz')) },
      },
      ...extra,
    }),
  );
writeManifest();

// ---------------------------------------------------------------- 2. 预演模式不得有写操作，但必须先回读校验
{
  const r = runScript('restore-full.sh', [srcDir]);
  const stop = r.log.find((a) => a[0] === 'compose' && a[1] === 'stop');
  const list = r.log.find(isListCall);
  const restore = realRestore(r.log);
  const run = r.log.find((a) => a[0] === 'run');
  check('预演模式：没有停 api', !stop, JSON.stringify(stop ?? []));
  check('预演模式：没有执行真实 pg_restore', !restore, JSON.stringify(restore ?? []));
  check('预演模式：没有起临时容器', !run, JSON.stringify(run ?? []));
  check('预演模式：先做了 pg_restore --list 回读', Boolean(list), JSON.stringify(r.log));
  check('预演模式：退出码 0', r.code === 0, `实际 ${r.code}\n${r.raw}`);
}

// ---------------------------------------------------------------- 3. 真恢复：卷操作必须走临时容器
{
  const r = runScript('restore-full.sh', [srcDir, '--yes']);
  const stopIdx = r.log.findIndex((a) => a[0] === 'compose' && a[1] === 'stop');
  const listIdx = r.log.findIndex(isListCall);
  const restoreIdx = r.log.findIndex(isRestoreCall);

  check('真恢复：退出码 0', r.code === 0, `实际 ${r.code}\n${r.raw}`);
  check('真恢复：确实停了 api', stopIdx >= 0, JSON.stringify(r.log));
  check('真恢复：确实执行了 pg_restore', restoreIdx >= 0, JSON.stringify(r.log));
  check(
    '顺序正确：先 pg_restore --list 回读，再真恢复',
    listIdx >= 0 && restoreIdx > listIdx,
    `list=${listIdx} restore=${restoreIdx}`,
  );

  // 核心断言：产物卷操作不许是 docker exec 进 api 容器
  const badExec = volumeCalls(r.log).filter((a) => a[0] === 'exec');
  check(
    '产物卷操作没有用 docker exec（api 容器此时是停的，exec 必然失败）',
    badExec.length === 0,
    `发现 ${badExec.length} 处：${JSON.stringify(badExec)}`,
  );

  // 必须用一次性容器挂同一个卷
  const tmpRun = volumeCalls(r.log).filter((a) => a[0] === 'run');
  check(
    '产物卷操作用一次性容器挂载同一个卷（docker run -v <卷>:/repo/uploads）',
    tmpRun.length >= 2,
    `只找到 ${tmpRun.length} 处：${JSON.stringify(tmpRun)}`,
  );
  check(
    '临时容器确实挂的是 /repo/uploads',
    tmpRun.some((a) => a.some((s) => typeof s === 'string' && s.endsWith(':/repo/uploads'))),
    JSON.stringify(tmpRun),
  );
  check(
    '临时容器确实带了解包用的 tar',
    tmpRun.some((a) => a.some((s) => s === 'tar')),
    JSON.stringify(tmpRun),
  );
  check(
    '临时容器确实带了清空卷用的 find',
    tmpRun.some((a) => a.some((s) => typeof s === 'string' && s.includes('find /repo/uploads'))),
    JSON.stringify(tmpRun),
  );

  // 顺序：停 api 必须在卷操作之前
  const firstVolumeOp = r.log.findIndex((a) => a[0] === 'run' && a.some((s) => typeof s === 'string' && s.includes('/repo/uploads')));
  check(
    '顺序正确：先停 api，再做产物卷操作',
    stopIdx >= 0 && firstVolumeOp > stopIdx,
    `stop=${stopIdx} volumeOp=${firstVolumeOp}`,
  );

  // 恢复完要把 api 起回来
  check('恢复完重新启动 api', r.log.some((a) => a[0] === 'compose' && a[1] === 'start'), JSON.stringify(r.log));

  // 恢复后必须做逐表对账（读 json_object_agg 的那次 psql）
  const countsIdx = r.log.findIndex(
    (a) => a[0] === 'exec' && a.some((s) => typeof s === 'string' && s.includes('json_object_agg')),
  );
  check('恢复后执行了逐表行数对账', countsIdx > restoreIdx, `restore=${restoreIdx} counts=${countsIdx}`);
  check('对账结果明确回显「通过」', /逐表行数对账通过/.test(r.raw), r.raw.slice(-500));
}

// ---------------------------------------------------------------- 4. 恢复后行数不符必须失败（不能静默）
{
  writeManifest();
  const r = runScript('restore-full.sh', [srcDir, '--yes'], {
    FAKE_ROW_COUNTS_JSON: JSON.stringify({ User: 1, Order: 5, _prisma_migrations: 40 }),
  });
  check(
    '行数不符时明确报错并给非零退出码',
    r.code !== 0 && /行数不符：User/.test(r.raw),
    `退出码 ${r.code}\n${r.raw.slice(-500)}`,
  );
  check('行数不符时提示「不要投入生产」', /不要投入生产/.test(r.raw), r.raw.slice(-300));
}

// ---------------------------------------------------------------- 5. 恢复到更脏的库：多余对象要告警（但不阻断）
{
  writeManifest();
  const r = runScript('restore-full.sh', [srcDir, '--yes'], {
    FAKE_ROW_COUNTS_JSON: JSON.stringify({ User: 2, Order: 5, _prisma_migrations: 40, LegacyOrphan: 7 }),
  });
  check('多余对象不阻断恢复（退出码 0）', r.code === 0, `退出码 ${r.code}\n${r.raw.slice(-500)}`);
  check(
    '多余对象逐一点名告警（不静默）',
    /备份里没有的表：LegacyOrphan/.test(r.raw) && /更脏/.test(r.raw),
    r.raw.slice(-500),
  );
}

// ---------------------------------------------------------------- 6. dump 截断 / 不可解析：回读阶段就拒绝
{
  writeManifest();
  const r = runScript('restore-full.sh', [srcDir, '--yes'], { FAKE_FAIL_RESTORE_LIST: '1' });
  check(
    'pg_restore --list 回读失败时拒绝恢复',
    r.code !== 0 && /回读失败/.test(r.raw),
    `退出码 ${r.code}\n${r.raw.slice(-300)}`,
  );
  check('回读失败时不执行真实恢复', !realRestore(r.log), JSON.stringify(realRestore(r.log) ?? []));
  check(
    '回读失败时不停止 api（还没到写操作）',
    !r.log.some((a) => a[0] === 'compose' && a[1] === 'stop'),
    JSON.stringify(r.log),
  );
}

// ------------------------------------------- 6.5 迁移条数对账（schema 是否与快照同一版本）
{
  writeManifest();
  const r = runScript('restore-full.sh', [srcDir, '--yes'], { FAKE_MIGRATIONS: '39' });
  check(
    '迁移条数不符时明确报错并非零退出',
    r.code !== 0 && /迁移条数不符：清单记录 40 条，恢复后库内 39 条/.test(r.raw),
    `退出码 ${r.code}\n${r.raw.slice(-400)}`,
  );

  // 旧版清单（没有 migrations 字段）：必须明确说「跳过」，不能假装校验过
  writeFileSync(
    join(srcDir, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      database: { tables: 3, rows: FIXTURE_ROWS },
      pieces: {
        db: { file: 'db.dump', sha256: sha(join(srcDir, 'db.dump')) },
        uploads: { file: 'uploads.tar.gz', sha256: sha(join(srcDir, 'uploads.tar.gz')) },
      },
    }),
  );
  const legacy = runScript('restore-full.sh', [srcDir, '--yes']);
  check(
    '旧版清单没有迁移条数时明确跳过（不假装校验过）',
    legacy.code === 0 && /跳过 _prisma_migrations 条数比对/.test(legacy.raw),
    `退出码 ${legacy.code}\n${legacy.raw.slice(-400)}`,
  );
  writeManifest();
}

// ---------------------------------------------------------------- 7. 全量备份：manifest 字段 + 原子落盘
const backupDir = join(tmp, 'hostbackups');
mkdirSync(backupDir, { recursive: true });
{
  const r = runScript('backup-full.sh', [], { BACKUP_DIR: backupDir, BACKUP_KEEP: '3' });
  const tarCall = r.log.find((a) => a[0] === 'exec' && a.some((s) => s === 'tar'));
  check('全量备份：退出码 0', r.code === 0, `实际 ${r.code}\n${r.raw}`);
  check('全量备份：确实对 uploads 卷打了 tar', Boolean(tarCall), JSON.stringify(r.log));
  check(
    '产物卷归档排除了 backups/（内容与 pg_dump 重复，不排除每份备份白背一份库快照）',
    Boolean(tarCall) && tarCall.some((s) => typeof s === 'string' && s.includes('--exclude=./backups')),
    JSON.stringify(tarCall ?? []),
  );

  const manifestText = findManifest(backupDir);
  const manifest = manifestText ? JSON.parse(manifestText) : null;
  check('全量备份：写了 manifest.json（含 sha256）', Boolean(manifest) && manifestText.includes('"sha256"'));
  check(
    'manifest 记录 pg_dump 与 PostgreSQL 版本',
    Boolean(manifest?.database?.pgDumpVersion) && Boolean(manifest?.database?.serverVersion),
    JSON.stringify(manifest?.database ?? null),
  );
  check('manifest 记录已应用迁移条数', manifest?.database?.migrations === 40, String(manifest?.database?.migrations));
  check(
    'manifest 记录表数与逐表行数',
    manifest?.database?.tables === 3 && manifest?.database?.rows?.User === 2,
    JSON.stringify(manifest?.database ?? null),
  );
  check(
    'manifest 记录 dump 目录条目数（恢复时用来比对是否被截断）',
    manifest?.toc?.entries > 0 && manifest?.toc?.tableData === 3,
    JSON.stringify(manifest?.toc ?? null),
  );
  check('manifest 记录应用版本', manifest?.appVersion === appVersion, String(manifest?.appVersion));
  check('manifest 标记来源模式为 docker', manifest?.mode === 'docker', String(manifest?.mode));

  const stamp = manifest ? findStampDir(backupDir) : null;
  if (stamp) {
    const real = join(backupDir, stamp);
    check('dump 校验和与文件实际内容一致', sha(join(real, 'db.dump')) === manifest.pieces.db.sha256);
    check(
      'uploads 归档校验和与文件实际内容一致',
      sha(join(real, 'uploads.tar.gz')) === manifest.pieces.uploads.sha256,
    );
    check('dump 是 pg_dump 的真实输出（不是空文件）', readFileSync(join(real, 'db.dump'), 'utf8').includes('FAKE-PG-DUMP'));
    check('manifest.json 是最后落盘的（存在即代表快照完整）', existsSync(join(real, 'manifest.json')));
    check(
      '快照目录只有三件（dump / 归档 / manifest，没有中间件残留）',
      readdirSync(real).sort().join(',') === 'db.dump,manifest.json,uploads.tar.gz',
      JSON.stringify(readdirSync(real)),
    );
    check(
      '没有残留 .tmp- 临时目录（原子改名成功）',
      readdirSync(backupDir).every((n) => !n.startsWith('.tmp-')),
      JSON.stringify(readdirSync(backupDir)),
    );
  }
}

// ---------------------------------------------------------------- 8. 备份中途失败：不留半成品
{
  const dir = join(tmp, 'failed-backup');
  mkdirSync(dir, { recursive: true });
  const r = runScript('backup-full.sh', [], { BACKUP_DIR: dir, FAKE_FAIL_PG_DUMP: '1' });
  check('备份失败时非零退出', r.code !== 0, `退出码 ${r.code}`);
  check(
    '备份失败时不留半成品目录（没有时间戳目录、没有 .tmp- 残留）',
    readdirSync(dir).length === 0,
    JSON.stringify(readdirSync(dir)),
  );
}

// ---------------------------------------------------------------- 9. 备份目录落在 uploads 卷内必须拒绝
{
  const inside = join(tmp, 'inside-vol');
  mkdirSync(join(inside, 'full'), { recursive: true });
  const r = runScript('backup-full.sh', [], {
    BACKUP_DIR: join(inside, 'full'),
    FAKE_UPLOAD_SOURCE: inside,
  });
  check(
    '备份目录落在 uploads 卷内时拒绝执行（否则备份会把自己又打进去）',
    r.code !== 0 && /不能放在上传目录内/.test(r.raw),
    `退出码 ${r.code}\n${r.raw}`,
  );
}

// ---------------------------------------------------------------- 10. 宿主直连模式：备份 → 恢复闭环
{
  const hostBin = join(tmp, 'hostbin');
  mkdirSync(hostBin, { recursive: true });
  const hostLog = join(tmp, 'host-tools.log');
  const stub = (name, body) => {
    const p = join(hostBin, name);
    writeFileSync(p, `#!/usr/bin/env bash\nprintf '%s\\n' "${name} $*" >> "\${FAKE_HOST_LOG:-/dev/null}"\n${body}\n`);
    chmodSync(p, 0o755);
  };
  stub('pg_dump', `if [ "\${1:-}" = "--version" ]; then echo "pg_dump (PostgreSQL) 18.1"; exit 0; fi
printf 'FAKE-HOST-DUMP\\n'`);
  stub('pg_restore', `case " $* " in
  *" --list "*) printf '%s\\n' ';' '1; 0 0 COMMENT - public TABLE 1 postgres' '2; 1259 20001 TABLE public "User" postgres' '3; 0 0 TABLE DATA public "User" postgres' '4; 1259 20002 TABLE public "Order" postgres' '5; 0 0 TABLE DATA public "Order" postgres' '6; 1259 20003 TABLE public "_prisma_migrations" postgres' '7; 0 0 TABLE DATA public "_prisma_migrations" postgres'; exit 0 ;;
esac
exit 0`);
  stub('psql', `sql="\${@: -1}"
case "$sql" in
  *server_version*) echo 18.1 ;;
  *current_database*) echo smarthome ;;
  *_prisma_migrations*) echo 40 ;;
  *json_object_agg*) printf '%s\\n' '{"User":2,"Order":5,"_prisma_migrations":40}' ;;
esac`);

  const uploads = join(tmp, 'host-uploads');
  mkdirSync(uploads, { recursive: true });
  writeFileSync(join(uploads, 'a.jpg'), 'host-upload-a');
  const dir = join(tmp, 'host-backup');
  mkdirSync(dir, { recursive: true });
  const env = {
    PATH: `${hostBin}:${binDir}:${process.env.PATH ?? ''}`,
    BACKUP_DB_MODE: 'host',
    DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/smarthome?schema=public&connection_limit=5',
    UPLOADS_DIR: uploads,
    BACKUP_DIR: dir,
    FAKE_HOST_LOG: hostLog,
  };

  const r = runScript('backup-full.sh', [], env);
  const hostLogText = existsSync(hostLog) ? readFileSync(hostLog, 'utf8') : '';
  check('宿主模式备份：退出码 0', r.code === 0, `退出码 ${r.code}\n${r.raw}`);
  check('宿主模式备份：完全没调用 docker', r.log.length === 0, JSON.stringify(r.log));
  check('宿主模式备份：用了宿主 pg_dump', /pg_dump .*smarthome/.test(hostLogText), hostLogText);
  check(
    '宿主模式：Prisma 专用查询参数（schema / connection_limit）在交给 pg_dump 前被剥掉',
    !/schema=|connection_limit=/.test(hostLogText),
    hostLogText,
  );

  const manifestText = findManifest(dir);
  const manifest = manifestText ? JSON.parse(manifestText) : null;
  check('宿主模式 manifest 标记 mode=host', manifest?.mode === 'host', String(manifest?.mode));
  const stamp = findStampDir(dir);
  const real = stamp ? join(dir, stamp) : '';
  check('宿主模式 dump 落到备份目录且非空', Boolean(real) && statSync(join(real, 'db.dump')).size > 0);
  check(
    '宿主模式产物归档包含上传文件',
    Boolean(real) && execFileSync('tar', ['-tzf', join(real, 'uploads.tar.gz')], { encoding: 'utf8' }).includes('a.jpg'),
  );

  // 再恢复一次：多写一个文件，恢复后应被清掉（非 --merge 语义）
  writeFileSync(join(uploads, 'extra.jpg'), 'should-be-removed');
  const rr = runScript('restore-full.sh', [real, '--yes'], env);
  check('宿主模式恢复：退出码 0', rr.code === 0, `退出码 ${rr.code}\n${rr.raw.slice(-500)}`);
  check('宿主模式恢复：没有调用 docker', rr.log.length === 0, JSON.stringify(rr.log));
  check('宿主模式恢复：逐表对账通过', /逐表行数对账通过/.test(rr.raw), rr.raw.slice(-400));
  check(
    '宿主模式恢复：恢复前清空产物目录（快照外的新文件被清掉）',
    !existsSync(join(uploads, 'extra.jpg')) && existsSync(join(uploads, 'a.jpg')),
    JSON.stringify(readdirSync(uploads)),
  );
}

// ---------------------------------------------------------------- 11. 恢复前必须验 sha256
{
  writeManifest();
  // 篡改 db.dump，校验必须拦下
  writeFileSync(join(srcDir, 'db.dump'), 'tampered');
  const r = runScript('restore-full.sh', [srcDir, '--yes']);
  check(
    '备份被篡改时拒绝恢复（sha256 校验拦下）',
    r.code !== 0 && /校验和不符/.test(r.raw),
    `退出码 ${r.code}\n${r.raw}`,
  );
  check('校验不过时没有真的执行 pg_restore', !realRestore(r.log), JSON.stringify(realRestore(r.log) ?? []));
}

// ------------------------------------------- 12. CI 口径自证：DATABASE_URL 存在时也不能变 host
{
  writeManifest();
  // 显式把 DATABASE_URL 塞进来（模拟 CI 的服务容器），并**不传**模式 —— 用例默认值必须仍然赢
  const r = runScript('restore-full.sh', [srcDir, '--yes'], {
    DATABASE_URL: 'postgresql://smarthome@127.0.0.1:5432/smarthome?schema=public',
  });
  check(
    'DATABASE_URL 存在时仍按 docker 跑（不拿真实 pg_restore 读假 dump）',
    r.code === 0 && Boolean(realRestore(r.log)),
    `退出码 ${r.code}；docker 调用 ${r.log.length} 条\n${r.raw.slice(-400)}`,
  );

  // 真自证：把自己整套再跑一遍，父进程环境里带着 DATABASE_URL —— CI 口径下必须同样全过
  if (!process.env.BACKUP_SCRIPTS_SELF_RUN) {
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 300_000,
      env: { ...process.env, DATABASE_URL: 'postgresql://smarthome@127.0.0.1:5432/smarthome?schema=public', BACKUP_SCRIPTS_SELF_RUN: '1' },
    });
    const tail = `${child.stdout ?? ''}${child.stderr ?? ''}`.trim().split('\n').slice(-3).join(' | ');
    check(
      'CI 口径自证：DATABASE_URL 存在时整套用例仍全部通过',
      child.status === 0 && /失败 0 项/.test(child.stdout ?? ''),
      `退出码 ${child.status}；${tail}`,
    );
  }
}

/** 备份目录里按时间戳命名，找到其中一份 manifest.json */
function findManifest(dir) {
  try {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name, 'manifest.json');
      if (existsSync(p)) return readFileSync(p, 'utf8');
    }
  } catch {
    // 目录不存在
  }
  return null;
}

/** 找到时间戳命名的快照目录（排除 .tmp- 残留） */
function findStampDir(dir) {
  try {
    const names = readdirSync(dir).filter((n) => /^\d{8}-\d{6}$/.test(n));
    return names.sort().at(-1) ?? null;
  } catch {
    return null;
  }
}

rmSync(tmp, { recursive: true, force: true });

console.log('');
console.log(`通过 ${passed} 项，失败 ${failed} 项`);
process.exit(failed === 0 ? 0 : 1);
