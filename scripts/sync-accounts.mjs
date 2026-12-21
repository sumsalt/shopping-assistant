#!/usr/bin/env node
/**
 * 账号同步 / 多机合并：accounts + shops 两张表
 *
 * 两种模式（都只动 accounts、shops 两张表；tasks / settings / sessions 一概不动）：
 *
 * 1. 同步（默认，兼容旧用法）：主线 -> 副服务器
 *    把主线（43.143.118.204）的一手账号与店铺评分镜像到副服务器
 *    （1.13.23.184 实验机、1.13.184.137 第三台）。默认一次同步两台。
 *    - 采用【增量合并（upsert）】：主线账号按手机号匹配、id 兜底；已有则更新，
 *      新增则插入；副服务器独有的账号保留不删除。店铺评分按 (user_id, supply_id)
 *      幂等合并（supply_id 为空时按 id 兜底），已有评分被主线覆盖。
 *    - 默认保留副服务器【当前激活账号】：合并后若副端原激活账号仍存在则设回激活，
 *      避免主线激活态把副端当前使用的账号顶掉。传 --mirror-active 可完全跟随主线。
 *
 * 2. 合并（--merge）：多台服务器 -> 并集 -> 写回各台
 *    从 --hosts（默认三台全部）读取 accounts + shops，先合并出并集，再增量写回
 *    每个目标服务器（默认就是这三台；可用 --dst 限定）。
 *    - accounts：按 phone 匹配（无 phone 按 id），同一账号取 updated_at 最新的一条；
 *      各机 local_address 是【本机网卡绑定】，不跨机同步，目标机已有账号保留原绑定，
 *      新插入账号留空走默认路由。
 *    - shops：按 (user_id, supply_id) 匹配（supply_id 为空按 id），同一店铺取
 *      updated_at 最新的一条。
 *    - 冲突（同一账号/店铺在多台内容不同）按 updated_at 取最新；时间相同则保留
 *      主机列表中靠前的记录。
 *    - 目标机独有记录保留；默认保留目标机原激活账号（--merge 下忽略 --mirror-active）。
 *
 * 两种模式在覆盖前都会自动把目标端当前 accounts / shops 备份到
 * data/*.bak.<时间戳>.json（600）。账号数据经 base64 走加密 SSH 传输，全程不落明文盘。
 *
 * 安全：
 *   - 密码不写进本文件。优先读环境变量 SSH_PASSWORD，其次读 scripts/.sync-accounts.env
 *     （格式 SSH_PASSWORD=xxx，该文件已加入 .gitignore）。
 *   - 依赖本地已安装 sshpass。
 *
 * 用法：
 *   SSH_PASSWORD=xxx node scripts/sync-accounts.mjs                 # 同步到默认两台副服务器
 *   node scripts/sync-accounts.mjs --dry-run                        # 只预览两端差异，不写入
 *   node scripts/sync-accounts.mjs --mirror-active                  # 激活账号也跟随主线
 *   node scripts/sync-accounts.mjs --src IP                         # 覆盖源主机
 *   node scripts/sync-accounts.mjs --dst IP1,IP2                    # 覆盖目标主机（逗号分隔）
 *   node scripts/sync-accounts.mjs --dst IP1 --dst IP2              # 同上，可重复指定
 *
 *   node scripts/sync-accounts.mjs --merge                          # 三台账号/店铺求并集并写回三台
 *   node scripts/sync-accounts.mjs --merge --dry-run                # 只预览合并与各台增量
 *   node scripts/sync-accounts.mjs --merge --hosts IP1,IP2,IP3      # 覆盖参与合并的主机
 *   node scripts/sync-accounts.mjs --merge --dst IP1                # 只写某个目标（仍从全部 hosts 合并）
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))

// ==================== 配置（环境变量可覆盖） ====================
const DEFAULT_HOSTS = ['43.143.118.204', '1.13.23.184', '1.13.184.137']
const SRC_HOST = process.env.SYNC_SRC || DEFAULT_HOSTS[0]
// 同步模式默认两台副服务器；可用 --dst 覆盖
const DEFAULT_DST_HOSTS = DEFAULT_HOSTS.slice(1)
const SSH_USER = process.env.SYNC_USER || 'ubuntu'
const SSH_PORT = process.env.SYNC_PORT || '22'
const REMOTE_DIR = '/var/www/shopping-assistant'

// ==================== 参数解析 ====================
const argv = process.argv.slice(2)
const take = (flag) => {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : undefined
}
/** 可重复出现，也可逗号分隔 */
const takeAll = (flag) => {
  const out = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === flag && argv[i + 1]) {
      out.push(...argv[i + 1].split(',').map((s) => s.trim()).filter(Boolean))
      i++
    }
  }
  return out
}
const DRY_RUN = argv.includes('--dry-run')
const MERGE = argv.includes('--merge')
const MIRROR_ACTIVE = !MERGE && argv.includes('--mirror-active')
const src = take('--src') || SRC_HOST
const dstArgs = takeAll('--dst')
const hostArgs = takeAll('--hosts')
const dsts = dstArgs.length ? [...new Set(dstArgs)] : DEFAULT_DST_HOSTS
const mergeHosts = hostArgs.length ? [...new Set(hostArgs)] : DEFAULT_HOSTS
const mergeTargets = dstArgs.length ? [...new Set(dstArgs)] : mergeHosts

if (MERGE && mergeHosts.length < 2) {
  console.error('✗ --merge 至少需要 2 台主机（用 --hosts 指定，逗号分隔或重复 --hosts）')
  process.exit(1)
}

// ==================== 读取 SSH 密码 ====================
const readPassword = () => {
  if (process.env.SSH_PASSWORD) return process.env.SSH_PASSWORD
  const envFile = resolve(__dirname, '.sync-accounts.env')
  if (existsSync(envFile)) {
    const line = readFileSync(envFile, 'utf8')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => s.startsWith('SSH_PASSWORD='))
    if (line) return line.slice('SSH_PASSWORD='.length).trim()
  }
  return ''
}
const PASSWORD = readPassword()
if (!PASSWORD) {
  console.error('✗ 未找到 SSH 密码。请设置环境变量 SSH_PASSWORD，或在 scripts/.sync-accounts.env 写入 SSH_PASSWORD=xxx')
  process.exit(1)
}

// ==================== SSH 封装（sshpass -e 从环境变量取密码） ====================
const ssh = (host, remoteCmd, stdin) =>
  execFileSync(
    'sshpass',
    [
      '-e',
      'ssh',
      '-o',
      'StrictHostKeyChecking=no',
      '-o',
      'BatchMode=no',
      '-o',
      'LogLevel=ERROR',
      '-p',
      SSH_PORT,
      `${SSH_USER}@${host}`,
      `cd ${REMOTE_DIR} && ${remoteCmd}`,
    ],
    {
      env: { ...process.env, SSHPASS: PASSWORD },
      input: stdin,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      timeout: 120_000,
    }
  )

/** 把一段 node 代码 base64 内联，远端用 node -e eval 执行，避免引号转义问题 */
const nodeRemote = (host, js, stdin) =>
  ssh(host, `node -e "eval(Buffer.from('${Buffer.from(js).toString('base64')}', 'base64').toString())"`, stdin)

// ==================== 远端代码：导出 accounts + shops 为 JSON ====================
const EXPORT_JS = `
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('data/tasks.db');
const accounts = db.prepare('SELECT * FROM accounts ORDER BY updated_at DESC, created_at DESC').all();
const shops = db.prepare('SELECT * FROM shops ORDER BY updated_at DESC, created_at DESC').all();
process.stdout.write(JSON.stringify({ accounts, shops }));
db.close();
`

// ==================== 远端代码：从 stdin 读 JSON，事务增量合并 accounts + shops ====================
const IMPORT_JS = `
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const MIRROR_ACTIVE = ${MIRROR_ACTIVE ? 'true' : 'false'};
const DRY_RUN = ${DRY_RUN ? 'true' : 'false'};
const KEEP_NEWER = ${MERGE ? 'true' : 'false'};
const payload = JSON.parse(fs.readFileSync(0, 'utf8'));
// 兼容旧脚本导出的纯账号数组
const inAccounts = Array.isArray(payload) ? payload : (payload.accounts || []);
const inShops = Array.isArray(payload) ? [] : (payload.shops || []);
if (!Array.isArray(inAccounts) || !Array.isArray(inShops)) throw new Error('导入数据格式错误');
const db = new DatabaseSync('data/tasks.db');
db.exec('PRAGMA busy_timeout = 5000');

const colsOf = (t) => db.prepare('PRAGMA table_info(' + t + ')').all().map((c) => c.name);
const pickCols = (t, rows) => {
  const cols = colsOf(t);
  return cols.filter((c) => rows.length === 0 || Object.prototype.hasOwnProperty.call(rows[0], c));
};
const val = (r, c) => (r[c] === undefined || r[c] === null ? '' : r[c]);

// 目标端当前数据
const beforeAcc = db.prepare('SELECT * FROM accounts').all();
const beforeShops = db.prepare('SELECT * FROM shops').all();
const beforeActive = beforeAcc.find((r) => r.is_active === 1) || null;

// ---------- 生成合并计划 ----------
// local_address 是【本机网卡绑定】，各服务器内网 IP 不同，不能跨机同步：
// 新增账号该列不写入（用表默认值 ''，走默认路由），已有账号不覆盖副端原绑定。
// INSERT 需要 id 作主键，故 accCols 只排除 local_address；UPDATE 再额外排除 id。
const accCols = pickCols('accounts', inAccounts).filter((c) => c !== 'local_address');
const accSetCols = accCols.filter((c) => c !== 'id');
const isNewer = (incoming, existing) =>
  !KEEP_NEWER || (Number(incoming.updated_at) || 0) >= (Number(existing.updated_at) || 0);
const accPlan = inAccounts.map((r) => {
  let match = null;
  if (r.phone) match = beforeAcc.find((x) => x.phone === r.phone);
  if (!match) match = beforeAcc.find((x) => x.id === r.id);
  return { r, match, skip: Boolean(match) && !isNewer(r, match) };
});
const accInsert = accPlan.filter((p) => !p.match).length;
const accUpdate = accPlan.filter((p) => p.match && !p.skip).length;
const accSkipped = accPlan.filter((p) => p.skip).length;

const shopCols = pickCols('shops', inShops);
const shopSetCols = shopCols.filter((c) => c !== 'id');
const shopPlan = inShops.map((r) => {
  let match = null;
  if (r.supply_id) match = beforeShops.find((x) => x.user_id === r.user_id && x.supply_id === r.supply_id);
  if (!match) match = beforeShops.find((x) => x.id === r.id);
  return { r, match, skip: Boolean(match) && !isNewer(r, match) };
});
const shopInsert = shopPlan.filter((p) => !p.match).length;
const shopUpdate = shopPlan.filter((p) => p.match && !p.skip).length;
const shopSkipped = shopPlan.filter((p) => p.skip).length;

// ------- 激活账号目标（默认保留副端原激活账号，--mirror-active 跟随主线） -------
const resolveActiveId = () => {
  let chosen = null;
  if (MIRROR_ACTIVE) {
    chosen = inAccounts.find((r) => r.is_active === 1) || null;
  } else if (beforeActive) {
    chosen = beforeActive;
  } else {
    chosen = inAccounts.find((r) => r.is_active === 1) || null;
  }
  if (!chosen) return null;
  const hit = chosen.phone
    ? db.prepare('SELECT id FROM accounts WHERE phone = ?').get(chosen.phone)
    : db.prepare('SELECT id FROM accounts WHERE id = ?').get(chosen.id);
  return hit ? hit.id : null;
};

if (DRY_RUN) {
  console.log(JSON.stringify({
    dryRun: true,
    accounts: {
      before: beforeAcc.length, incoming: inAccounts.length,
      insert: accInsert, update: accUpdate, skipped: accSkipped,
      activeKept: !MIRROR_ACTIVE && beforeActive ? beforeActive.phone : null,
    },
    shops: {
      before: beforeShops.length, incoming: inShops.length,
      insert: shopInsert, update: shopUpdate, skipped: shopSkipped,
    },
  }));
  db.close();
  process.exit(0);
}

// ---------- 备份（600 权限，落在 data/ 下，已被 .gitignore 忽略） ----------
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const accBackup = 'data/accounts.bak.' + stamp + '.json';
const shopBackup = 'data/shops.bak.' + stamp + '.json';
fs.writeFileSync(accBackup, JSON.stringify(beforeAcc), { mode: 0o600 });
fs.writeFileSync(shopBackup, JSON.stringify(beforeShops), { mode: 0o600 });

db.exec('BEGIN IMMEDIATE');
try {
  const accIns = db.prepare('INSERT INTO accounts (' + accCols.join(',') + ') VALUES (' + accCols.map(() => '?').join(',') + ')');
  const accUpd = accSetCols.length
    ? db.prepare('UPDATE accounts SET ' + accSetCols.map((c) => c + '=?').join(',') + ' WHERE id = ?')
    : null;
  for (const { r, match, skip } of accPlan) {
    if (match) {
      if (!skip && accUpd) accUpd.run(...accSetCols.map((c) => val(r, c)), match.id);
    } else {
      accIns.run(...accCols.map((c) => val(r, c)));
    }
  }
  // 激活态收敛为唯一一个
  const activeId = resolveActiveId();
  if (activeId) {
    db.exec('UPDATE accounts SET is_active = 0');
    db.prepare('UPDATE accounts SET is_active = 1 WHERE id = ?').run(activeId);
  }

  const shopIns = db.prepare('INSERT INTO shops (' + shopCols.join(',') + ') VALUES (' + shopCols.map(() => '?').join(',') + ')');
  const shopUpd = shopSetCols.length
    ? db.prepare('UPDATE shops SET ' + shopSetCols.map((c) => c + '=?').join(',') + ' WHERE id = ?')
    : null;
  for (const { r, match, skip } of shopPlan) {
    if (match) {
      if (!skip && shopUpd) shopUpd.run(...shopSetCols.map((c) => val(r, c)), match.id);
    } else {
      shopIns.run(...shopCols.map((c) => val(r, c)));
    }
  }
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  throw e;
}

const afterAcc = db.prepare('SELECT * FROM accounts').all();
const afterShops = db.prepare('SELECT * FROM shops').all();
const nowActive = afterAcc.find((r) => r.is_active === 1);
console.log(JSON.stringify({
  accounts: {
    before: beforeAcc.length, after: afterAcc.length,
    insert: accInsert, update: accUpdate, skipped: accSkipped, backup: accBackup,
    activePhone: nowActive ? nowActive.phone : null,
    activeKept: !MIRROR_ACTIVE ? Boolean(beforeActive) : false,
  },
  shops: {
    before: beforeShops.length, after: afterShops.length,
    insert: shopInsert, update: shopUpdate, skipped: shopSkipped, backup: shopBackup,
  },
}));
db.close();
`

// ==================== 公共：读取一台服务器的 accounts + shops ====================
const readHost = (host) => {
  const json = nodeRemote(host, EXPORT_JS).trim()
  const payload = JSON.parse(json)
  return {
    host,
    accounts: payload.accounts || (Array.isArray(payload) ? payload : []),
    shops: payload.shops || [],
  }
}

// ==================== 多机合并（按 updated_at 取最新） ====================
const accountKey = (r) => (r.phone ? `phone:${r.phone}` : `id:${r.id}`)
const shopKey = (r) => (r.supply_id ? `user:${r.user_id}:supply:${r.supply_id}` : `id:${r.id}`)

const mergeRecords = (hostsData, field, keyFn, label) => {
  const merged = new Map()
  /** 同一 key 的三方比较只汇总成一条日志 */
  const conflicts = new Map()
  for (const { host, [field]: rows } of hostsData) {
    for (const r of rows) {
      const key = keyFn(r)
      const prev = merged.get(key)
      if (!prev) {
        merged.set(key, { row: r, host })
        continue
      }
      const prevTs = Number(prev.row.updated_at) || 0
      const curTs = Number(r.updated_at) || 0
      if (curTs === prevTs) continue
      const pickCurrent = curTs > prevTs
      const winner = pickCurrent ? { row: r, host } : prev
      const loserHost = pickCurrent ? prev.host : host
      const item = conflicts.get(key) || { label, key, loserHosts: new Set(), winner: host, updatedAt: curTs }
      item.loserHosts.add(loserHost)
      item.winner = winner.host
      item.updatedAt = Math.max(prevTs, curTs)
      conflicts.set(key, item)
      merged.set(key, winner)
    }
  }
  // 账号的 local_address 属于各机网卡绑定，不参与跨机合并
  const rows = [...merged.values()].map(({ row }) => {
    if (field === 'accounts') {
      const { local_address: _ignored, ...rest } = row
      return rest
    }
    return row
  })
  const conflictList = [...conflicts.values()].map((c) => ({
    label: c.label,
    key: c.key,
    winner: c.winner,
    losers: [...c.loserHosts].join(', '),
    updatedAt: c.updatedAt,
  }))
  return { rows, conflicts: conflictList }
}

// ==================== 同步模式（主线 -> 副服务器，兼容旧用法） ====================
const runSync = () => {
  console.log(`模式: 同步（旧用法）`)
  console.log(`源: ${src}`)
  console.log(`目标: ${dsts.join(', ')}`)
  console.log(`用户: ${SSH_USER}  写入: ${DRY_RUN ? '否（DRY-RUN）' : '是'}  激活态: ${MIRROR_ACTIVE ? '跟随主线' : '保留副端'}`)

  console.log(`\n[1/2] 从主线读取 accounts + shops...`)
  const { accounts, shops } = readHost(src)
  console.log(`  读到 accounts ${accounts.length} 条；user_id=${[...new Set(accounts.map((r) => r.user_id))].join(',')}`)
  console.log(`  读到 shops ${shops.length} 条；user_id=${[...new Set(shops.map((r) => r.user_id))].join(',')}`)

  console.log(`\n[2/2] ${DRY_RUN ? '预览' : '写入'}各副服务器...`)
  let failed = 0
  const json = JSON.stringify({ accounts, shops })
  for (const d of dsts) {
    process.stdout.write(`  [${d}] `)
    try {
      const result = nodeRemote(d, IMPORT_JS, json).trim()
      console.log(result)
    } catch (e) {
      failed++
      console.log(`✗ 失败: ${e.stderr?.toString()?.trim() || e.message}`)
    }
  }

  if (failed) {
    console.error(`\n✗ ${failed} 个目标同步失败，请检查上面日志。`)
    process.exit(1)
  }
  console.log(
    DRY_RUN
      ? '\n✓ 预览完成，未写入任何数据。'
      : '\n✓ 同步完成。仅 accounts / shops 两张表被增量合并，其余表未改动；原数据已备份。'
  )
}

// ==================== 合并模式（多台求并集 -> 写回各目标） ====================
const runMerge = () => {
  console.log(`模式: 多机合并（并集，按 updated_at 取最新）`)
  console.log(`参与合并主机: ${mergeHosts.join(', ')}`)
  console.log(`写入目标: ${mergeTargets.join(', ')}`)
  console.log(`用户: ${SSH_USER}  写入: ${DRY_RUN ? '否（DRY-RUN）' : '是'}  激活态: 保留各目标原激活账号`)

  console.log(`\n[1/3] 读取各主机 accounts + shops...`)
  const hostsData = []
  for (const h of mergeHosts) {
    const data = readHost(h)
    hostsData.push(data)
    console.log(
      `  [${h}] accounts ${data.accounts.length} 条，shops ${data.shops.length} 条`
    )
  }

  const mergedAccounts = mergeRecords(hostsData, 'accounts', accountKey, 'account')
  const mergedShops = mergeRecords(hostsData, 'shops', shopKey, 'shop')
  // 主键必须唯一，否则写入某个目标时会撞主键；提前报错避免写一半
  for (const [field, rows] of [['accounts', mergedAccounts.rows], ['shops', mergedShops.rows]]) {
    const seen = new Set()
    for (const r of rows) {
      if (seen.has(r.id)) {
        throw new Error(`合并结果中 ${field} 出现重复 id：${r.id}，请先人工处理`)
      }
      seen.add(r.id)
    }
  }

  console.log(`\n[2/3] 合并结果：accounts ${mergedAccounts.rows.length} 条，shops ${mergedShops.rows.length} 条`)
  if (mergedAccounts.conflicts.length || mergedShops.conflicts.length) {
    console.log(`  冲突按 updated_at 取最新：`)
    for (const c of [...mergedAccounts.conflicts, ...mergedShops.conflicts]) {
      console.log(`    - ${c.label} ${c.key}: 采用 ${c.winner}（覆盖 ${c.losers}，updated_at=${c.updatedAt}）`)
    }
  } else {
    console.log('  各主机数据一致，无冲突。')
  }

  console.log(`\n[3/3] ${DRY_RUN ? '预览' : '写入'}各目标服务器...`)
  const json = JSON.stringify({ accounts: mergedAccounts.rows, shops: mergedShops.rows })
  let failed = 0
  for (const d of mergeTargets) {
    process.stdout.write(`  [${d}] `)
    try {
      const result = nodeRemote(d, IMPORT_JS, json).trim()
      console.log(result)
    } catch (e) {
      failed++
      console.log(`✗ 失败: ${e.stderr?.toString()?.trim() || e.message}`)
    }
  }

  if (failed) {
    console.error(`\n✗ ${failed} 个目标写入失败，请检查上面日志。`)
    process.exit(1)
  }
  console.log(
    DRY_RUN
      ? '\n✓ 预览完成，未写入任何数据。'
      : '\n✓ 合并完成。仅 accounts / shops 两张表被增量合并，其余表未改动；原数据已备份。'
  )
}

// ==================== 主流程 ====================
try {
  if (MERGE) runMerge()
  else runSync()
} catch (e) {
  console.error(`\n✗ ${MERGE ? '合并' : '同步'}失败:`, e.stderr?.toString()?.trim() || e.message)
  process.exit(1)
}
