#!/usr/bin/env node
/**
 * 假 docker：把脚本要执行的 docker 命令原样记进日志，再按需要返回可解析的「假产物」。
 *
 * 给 apps/api/test/backup-scripts.mjs 用 —— 让 backup-full.sh / restore-full.sh
 * 在**不碰真容器、不碰真数据**的前提下跑完整条控制流。
 *
 * 它要答的问题有两个：
 *   1. 脚本按什么顺序、调用了什么 docker 命令（每条调用记一行 JSON argv）
 *   2. 脚本会不会**真的去读回自己写的东西**（pg_dump 要吐出内容、pg_restore --list
 *      要吐出目录、psql 要吐出元数据）—— 光返回 0 的话，「回读校验」这条路径测不到。
 *
 * 环境变量：
 *   FAKE_DOCKER_LOG            记日志的文件路径（必填）
 *   FAKE_UPLOAD_SOURCE         docker inspect 返回的 uploads 卷宿主路径（默认 /tmp/fake-uploads）
 *   FAKE_UPLOAD_VOLUME         docker inspect 返回的 uploads 卷名（默认 fake_api-uploads）
 *   FAKE_PG_DUMP_VERSION       pg_dump --version 的输出（默认 pg_dump (PostgreSQL) 18.1）
 *   FAKE_PG_SERVER_VERSION     SHOW server_version 的输出（默认 18.1）
 *   FAKE_DB_NAME               当前库名（默认 smarthome）
 *   FAKE_MIGRATIONS            已应用迁移条数（默认 40）
 *   FAKE_ROW_COUNTS_JSON       逐表行数 JSON（默认 {"User":2,"Order":5,"_prisma_migrations":40}）
 *   FAKE_TOC_TABLES            pg_restore --list 里的 TABLE DATA 条目数（默认 3）
 *   FAKE_TOC_EXTRA             除 TABLE DATA 外的目录条目数（默认 3）
 *   FAKE_FAIL_PG_DUMP=1        pg_dump 返回非零
 *   FAKE_FAIL_RESTORE_LIST=1   pg_restore --list 返回非零
 *   FAKE_FAIL_RESTORE=1        pg_restore 恢复返回非零
 */
import { appendFileSync, readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const log = process.env.FAKE_DOCKER_LOG ?? '/tmp/fake-docker.log';
appendFileSync(log, `${JSON.stringify(args)}\n`);

const SOURCE = process.env.FAKE_UPLOAD_SOURCE ?? '/tmp/fake-uploads';
const VOLUME = process.env.FAKE_UPLOAD_VOLUME ?? 'fake_api-uploads';
const IMAGE = process.env.FAKE_API_IMAGE ?? 'aisaas-api';
const joined = args.join(' ');

/** 把 stdin 读完：真 docker 的 -i 会消费管道，不消费的话上游会收到 SIGPIPE */
function drainStdin() {
  try {
    readFileSync(0);
  } catch {
    // 没有 stdin（< /dev/null 或非交互）——忽略
  }
}

if (args[0] === 'compose' && args[1] === 'ps') {
  const quiet = args.some((a) => a.startsWith('-') && a.includes('q'));
  const services = args.slice(2).filter((a) => !a.startsWith('-'));
  if (quiet) {
    // 假 docker 里 api 与 db 一律「在运行」：脚本据此判断能不能归档卷
    if (services.length === 0 || services.includes('api')) console.log('fakeapi');
    if (services.length === 0 || services.includes('db')) console.log('fakedb');
  }
  process.exit(0);
}

if (args[0] === 'inspect') {
  const i = args.indexOf('--format');
  const fmt = i >= 0 ? (args[i + 1] ?? '') : '';
  if (fmt.includes('Config.Image')) console.log(IMAGE);
  else if (fmt.includes('State.Running')) console.log('true');
  else if (fmt.includes('.Source')) console.log(SOURCE);
  else if (fmt.includes('.Name')) console.log(VOLUME);
  process.exit(0);
}

if (args[0] === 'exec' || args[0] === 'run') {
  if (args.includes('-i')) drainStdin();
}

// --- pg_dump：--version 给版本串，-Fc 给一段可被「回读」的假归档 ---
if (joined.includes('pg_dump')) {
  if (joined.includes('--version')) {
    console.log(process.env.FAKE_PG_DUMP_VERSION ?? 'pg_dump (PostgreSQL) 18.1');
    process.exit(0);
  }
  if (process.env.FAKE_FAIL_PG_DUMP === '1') process.exit(1);
  process.stdout.write('FAKE-PG-DUMP-CONTENT\n');
  process.exit(0);
}

// --- pg_restore：--list 给可解析的目录；其余按恢复处理 ---
if (joined.includes('pg_restore')) {
  if (joined.includes('--list') || joined.includes(' -l')) {
    if (process.env.FAKE_FAIL_RESTORE_LIST === '1') process.exit(1);
    const tables = Number(process.env.FAKE_TOC_TABLES ?? '3');
    const extra = Number(process.env.FAKE_TOC_EXTRA ?? '3');
    const lines = [';', '; Archive created by fake pg_dump', ';'];
    for (let i = 0; i < extra; i += 1) {
      lines.push(`${i + 1}; 0 0 COMMENT - public TABLE ${i + 1} postgres`);
    }
    for (let i = 0; i < tables; i += 1) {
      lines.push(`${extra + i + 1}; 1259 ${20000 + i} TABLE public "T${i + 1}" postgres`);
      lines.push(`${extra + tables + i + 1}; 0 0 TABLE DATA public "T${i + 1}" postgres`);
    }
    console.log(lines.join('\n'));
    process.exit(0);
  }
  if (process.env.FAKE_FAIL_RESTORE === '1') process.exit(1);
  process.exit(0);
}

// --- psql：按 SQL 关键词返回不同的假元数据（脚本靠它填 manifest / 做对账）---
if (joined.includes('psql')) {
  const sql = args[args.length - 1] ?? '';
  if (/server_version/i.test(sql)) {
    console.log(process.env.FAKE_PG_SERVER_VERSION ?? '18.1');
  } else if (/current_database/i.test(sql)) {
    console.log(process.env.FAKE_DB_NAME ?? 'smarthome');
  } else if (/_prisma_migrations/i.test(sql)) {
    console.log(process.env.FAKE_MIGRATIONS ?? '40');
  } else if (/json_object_agg/i.test(sql)) {
    console.log(process.env.FAKE_ROW_COUNTS_JSON ?? '{"User":2,"Order":5,"_prisma_migrations":40}');
  }
  process.exit(0);
}

process.exit(0);
