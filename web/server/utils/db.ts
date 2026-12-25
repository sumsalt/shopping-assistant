/**
 * SQLite 连接管理（node:sqlite）
 *
 * 全站共用一个数据库文件（默认 data/tasks.db），进程内单例连接：
 * - tasks 表：监控任务（到货 / 价格 / Tab）
 * - shops 表：店铺评分记录（rating=1 即视为拉黑，按 supply_id 过滤 Tab 商品）
 * - sessions 表：登录会话（落盘，重启不掉线）
 * - accounts 表：账号凭据（手机号 / 密码 / uid / token / 备注）、账号标签与抓包请求快照
 *
 * 运行要求：Node.js >= 22.5（node:sqlite）
 */

import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

/**
 * node:sqlite 只在 Node 22+ 提供，而项目 @types/node 仍是 20.x，
 * 这里通过 createRequire 拿到运行时模块并自行声明最小类型，避免类型版本耦合。
 */
export interface SqliteStatement {
  run(...params: unknown[]): unknown
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown
}

export interface SqliteDatabase {
  exec(sql: string): void
  prepare(sql: string): SqliteStatement
  close(): void
}

interface SqliteModule {
  DatabaseSync: new (path: string) => SqliteDatabase
}

const require = createRequire(import.meta.url)
const { DatabaseSync } = require('node:sqlite') as SqliteModule

/** 数据目录（可通过 DATA_DIR 覆盖，默认 <cwd>/data） */
export const DATA_DIR = process.env.DATA_DIR
  ? resolve(process.env.DATA_DIR)
  : resolve(process.cwd(), 'data')

/** 数据库文件路径 */
export const DB_PATH = resolve(DATA_DIR, 'tasks.db')

let db: SqliteDatabase | null = null
let dbErrorLogged = false

/**
 * 建表（幂等）
 */
const createTables = (instance: SqliteDatabase): void => {
  instance.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      kind TEXT NOT NULL,
      id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_email TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 0,
      payload TEXT NOT NULL,
      secret TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (kind, id)
    )
  `)
  // 老库兼容：v2 新增 version / secret 列（幂等补列）
  const taskColumns = instance.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]
  const existingTaskColumns = new Set(taskColumns.map(column => column.name))
  for (const [column, definition] of [
    ['version', 'INTEGER NOT NULL DEFAULT 0'],
    ['secret', "TEXT NOT NULL DEFAULT ''"],
  ] as const) {
    if (!existingTaskColumns.has(column)) {
      instance.exec(`ALTER TABLE tasks ADD COLUMN ${column} ${definition}`)
    }
  }
  instance.exec('CREATE INDEX IF NOT EXISTS idx_tasks_kind_user ON tasks (kind, user_id)')
  instance.exec('CREATE INDEX IF NOT EXISTS idx_tasks_kind_status ON tasks (kind, status)')

  /*
   * 店铺评分（含拉黑语义）：rating=1 即视为拉黑，按 supply_id 过滤 Tab 商品。
   * 合并自原评分表 + 黑名单表：历史数据按需求全部丢弃，故这里一次性 DROP 两张旧表
   * 再按新结构重建。用 supply_id 列是否存在判断是否已迁移过，保证只 DROP 一次，
   * 避免每次启动都清空用户数据。
   */
  const shopColumns = instance.prepare('PRAGMA table_info(shops)').all() as { name: string }[]
  const shopHasSupplyId = shopColumns.some(column => column.name === 'supply_id')
  if (!shopHasSupplyId) {
    instance.exec('DROP TABLE IF EXISTS shops')
    instance.exec('DROP TABLE IF EXISTS shop_blacklist')
  }
  instance.exec(`
    CREATE TABLE IF NOT EXISTS shops (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      rating INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      supply_id TEXT NOT NULL DEFAULT '',
      market_name TEXT NOT NULL DEFAULT '',
      image TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `)
  // 老库兼容：店铺分类是后加的列（幂等补列）
  const latestShopColumns = instance.prepare('PRAGMA table_info(shops)').all() as { name: string }[]
  if (!latestShopColumns.some(column => column.name === 'category')) {
    instance.exec("ALTER TABLE shops ADD COLUMN category TEXT NOT NULL DEFAULT ''")
  }
  instance.exec('CREATE INDEX IF NOT EXISTS idx_shops_user ON shops (user_id, updated_at DESC)')
  // 有 supply_id 的评分记录（来自详情页/拉黑）一个用户一家店只保留一条
  instance.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_shops_user_supply ON shops (user_id, supply_id) WHERE supply_id <> \'\''
  )

  // 登录会话：落盘保存，进程重启 / 部署后不会把所有人踢下线
  // id 存的是 sessionId 的 SHA-256，数据库泄露也无法直接拿来冒充登录
  instance.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      email TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )
  `)
  instance.exec('CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at)')

  // 运行设置：服务端发请求用的全局配置（目前是代理）。
  // 不再由前端逐次回传，避免请求方随意改变服务器出口。
  instance.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT ''
    )
  `)

  // 账号管理：一手账号的手机号 / 密码 / uid / token 等凭据
  // 只对登录用户可见，列表接口默认返回掩码，明文需单独取
  // 出口线路：URL 参数 egress 的值 → 代理地址 / 期望出口 IP。
  // 代理机只做出站中转，配置与账号绑定都集中在主库。
  instance.exec(`
    CREATE TABLE IF NOT EXISTS egress_routes (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      proxy_url TEXT NOT NULL DEFAULT '',
      expected_ip TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `)

  instance.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      phone TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      password TEXT NOT NULL DEFAULT '',
      uin TEXT NOT NULL DEFAULT '',
      token TEXT NOT NULL DEFAULT '',
      remark TEXT NOT NULL DEFAULT '',
      is_verified INTEGER NOT NULL DEFAULT 0,
      is_new_user INTEGER NOT NULL DEFAULT 0,
      has_ordered INTEGER NOT NULL DEFAULT 0,
      is_abnormal INTEGER NOT NULL DEFAULT 0,
      request_profile TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `)
  instance.exec('CREATE INDEX IF NOT EXISTS idx_accounts_user ON accounts (user_id, updated_at DESC)')

  // 老库兼容：标签列、抓包请求快照列都是后加的，缺哪个补哪个（幂等，重复执行不会报错）
  const accountColumns = instance.prepare('PRAGMA table_info(accounts)').all() as { name: string }[]
  const existing = new Set(accountColumns.map(column => column.name))
  const addedColumns: Array<[string, string]> = [
    ['title', "TEXT NOT NULL DEFAULT ''"],
    ['is_verified', 'INTEGER NOT NULL DEFAULT 0'],
    ['is_new_user', 'INTEGER NOT NULL DEFAULT 0'],
    ['has_ordered', 'INTEGER NOT NULL DEFAULT 0'],
    // 异常账号标记：登录失效 / 被风控 / 需实名等，仅作人工标记，不影响任务运行
    ['is_abnormal', 'INTEGER NOT NULL DEFAULT 0'],
    ['request_profile', "TEXT NOT NULL DEFAULT ''"],
    // 出口网卡绑定 IP（按账号手动分配，用于多公网 IP 场景的 localAddress）
    ['local_address', "TEXT NOT NULL DEFAULT ''"],
    // 出口线路 key（账号绑定代理出口；空表示走旧的本机网卡/默认路由）
    ['egress_key', "TEXT NOT NULL DEFAULT ''"],
  ]
  for (const [column, definition] of addedColumns) {
    if (!existing.has(column)) {
      instance.exec(`ALTER TABLE accounts ADD COLUMN ${column} ${definition}`)
    }
  }
}

/**
 * 获取数据库连接（懒初始化，进程内单例）
 */
export const getDb = (): SqliteDatabase | null => {
  if (db) {
    return db
  }

  try {
    // 目录 700：任务数据包含登录态凭证，仅服务进程用户可读
    mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })
    const instance = new DatabaseSync(DB_PATH)

    // WAL 模式：写入不阻塞读取，异常退出后也能保持一致性
    instance.exec('PRAGMA journal_mode = WAL')
    instance.exec('PRAGMA synchronous = NORMAL')

    createTables(instance)

    db = instance
    console.log(`[DB] 已启用持久化: ${DB_PATH}`)
    return db
  } catch (error) {
    if (!dbErrorLogged) {
      dbErrorLogged = true
      console.error('[DB] 初始化失败，数据将仅保存在内存中:', error)
    }
    return null
  }
}

/**
 * 关闭数据库连接
 */
export const closeDb = (): void => {
  if (db) {
    try {
      db.close()
    } catch {
      // 忽略关闭异常
    }
    db = null
  }
}
