#!/usr/bin/env -S npx ts-node --compiler-options '{"module":"commonjs","target":"es2019","esModuleInterop":true}'
/**
 * 通用一手接口探测脚本
 *
 * 用途：需要看某个一手接口「原始返回长什么样」时用它，绕过 mapper 直接 dump 响应 JSON。
 * 典型场景：确认某字段是否存在、字段取值口径、服务端真实行为（缺货 / 折扣 / 状态等）。
 *
 * 账号来源：从主服务器 accounts 表实时读取（通过 ssh + sqlite3，无需本地存凭据）。
 * 请求构造：复用 YishouClient + buildAdapterConfigFromProfile，签名 / 公共参数 / 出口 IP 与生产一致。
 *
 * ============ 用法 ============
 *
 *   # 1) 探测已知端点别名（别名见下方 ENDPOINTS，直接用导出名，大小写不敏感）
 *   SSH_PASSWORD=xxx npx ts-node --compiler-options '{"module":"commonjs","target":"es2019","esModuleInterop":true}' \
 *     scripts/probe-api.ts --endpoint ORDER_LIST --param order_status=all --param pageidx=0 --param pagesize=10
 *
 *   # 2) 探测任意 URL（不在别名表里时直接给完整 URL）
 *   ... --url https://api.yishouapp.com/xxx/yyy --param foo=bar
 *
 *   # 3) 指定账号（按 uin 或账号 id；不指定则取第一个有订单的账号）
 *   ... --endpoint ORDER_LIST --uin 20478621
 *   ... --endpoint ORDER_LIST --account-id acc_xxx
 *
 *   # 4) 指定只打印响应里的某个数组字段 + 首项全字段，方便看明细结构（支持点路径）
 *   ... --endpoint ORDER_LIST --list-key list.purchased --preview 3
 *
 *   # 5) 结果同时写入文件（默认也打印到 stdout）
 *   ... --endpoint ORDER_LIST --out /tmp/order-list.json
 *
 *   # 6) 指定服务器 / 端口（默认 43.143.118.204）
 *   ... --host 1.13.23.184 --endpoint ORDER_LIST
 *
 * ============ 参数 ============
 *
 *   --endpoint <别名>    端点别名（见 ENDPOINTS），优先于 --url
 *   --url <URL>          完整 URL（--endpoint 未给时生效）
 *   --param k=v          请求参数，可重复；值里的 = 只按第一个切分
 *   --uin <uin>          按一手 uid 选账号
 *   --account-id <id>    按账号 id 选账号
 *   --host <ip>          服务器 IP，默认 43.143.118.204
 *   --user <user>        SSH 用户，默认 ubuntu
 *   --flow <flow>        闸门 flow，默认 manual
 *   --list-key <key>     响应 data 下要展开预览的数组字段名（如 purchased / list / items）
 *   --preview <n>        预览前 n 项完整值，默认 1；0 表示不预览明细
 *   --out <path>         额外把完整响应写入该文件
 *   --help               打印本说明
 *
 * 密码：优先读环境变量 SSH_PASSWORD，其次 scripts/.sync-accounts.env（与 sync-accounts 一致）。
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildAdapterConfigFromProfile } from '../src/adapter-config';
import { YishouClient } from '../src/adapters/yishou/client';
import * as EP from '../src/adapters/yishou/endpoints';

// ts-node 以 commonjs 运行，__dirname 为 scripts/ 目录

// ============ 端点别名表：新增可探测接口时在这里加一行即可 ============
const ENDPOINTS: Record<string, string> = Object.fromEntries(
  Object.entries(EP).filter(([, v]) => typeof v === 'string' && v.startsWith('http'))
);

// ============ 参数解析 ============
const argv = process.argv.slice(2);
if (argv.includes('--help')) {
  console.log(readFileSync(__filename, 'utf8').split('*/')[0] + '*/\n');
  process.exit(0);
}
const take = (flag: string): string | undefined => {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : undefined;
};
const takeAll = (flag: string): string[] =>
  argv.reduce<string[]>((acc, cur, i) => {
    if (cur === flag && argv[i + 1]) acc.push(argv[i + 1]);
    return acc;
  }, []);

const endpointAlias = take('--endpoint');
const directUrl = take('--url');
const url = endpointAlias
  ? (ENDPOINTS[endpointAlias] ?? ENDPOINTS[endpointAlias.toUpperCase()])
  : directUrl;
const params: Record<string, string> = {};
for (const pair of takeAll('--param')) {
  const idx = pair.indexOf('=');
  if (idx > 0) params[pair.slice(0, idx)] = pair.slice(idx + 1);
}
const uin = take('--uin');
const accountId = take('--account-id');
const host = take('--host') || '43.143.118.204';
const user = take('--user') || 'ubuntu';
const flow = (take('--flow') || 'manual') as Parameters<YishouClient['request']>[2];
const listKey = take('--list-key');
const preview = Math.max(0, Number.parseInt(take('--preview') || '1', 10) || 0);
const out = take('--out');

if (!url) {
  console.error('✗ 需指定 --endpoint <别名> 或 --url <URL>；可用 --help 查看用法');
  process.exit(1);
}

// ============ 读 SSH 密码 ============
const readPassword = (): string => {
  if (process.env.SSH_PASSWORD) return process.env.SSH_PASSWORD;
  const envFile = resolve(__dirname, '.sync-accounts.env');
  if (existsSync(envFile)) {
    const line = readFileSync(envFile, 'utf8')
      .split(/\r?\n/)
      .map(s => s.trim())
      .find(s => s.startsWith('SSH_PASSWORD='));
    if (line) return line.slice('SSH_PASSWORD='.length).trim();
  }
  return '';
};
const password = readPassword();
if (!password) {
  console.error('✗ 未找到 SSH 密码，请设置 SSH_PASSWORD 或写 scripts/.sync-accounts.env');
  process.exit(1);
}

// ============ 从服务器取账号快照 ============
const remoteScript = `
import sqlite3, json, base64
c = sqlite3.connect('/var/www/shopping-assistant/data/tasks.db')
c.row_factory = sqlite3.Row
rows = list(c.execute("select id, uin, token, request_profile, local_address from accounts where request_profile is not null"))
sel = None
${uin ? `sel = next((r for r in rows if str(r['uin']) == ${JSON.stringify(uin)}), None)` : ''}
${accountId ? `sel = next((r for r in rows if r['id'] == ${JSON.stringify(accountId)}), None)` : ''}
if sel is None:
    sel = rows[0] if rows else None
if sel is None:
    raise SystemExit('no account with request_profile')
print(base64.b64encode(json.dumps(dict(sel), ensure_ascii=False).encode()).decode())
`;
let account: { id: string; uin: string; token: string; request_profile: string; local_address: string };
try {
  // 用 base64 传脚本，避免换行/引号在 ssh + shell 多层转义中被破坏
  const scriptB64 = Buffer.from(remoteScript, 'utf8').toString('base64');
  const remoteCmd = `python3 -c "import base64;exec(base64.b64decode('${scriptB64}'))"`;
  const b64 = execFileSync(
    'sshpass',
    ['-p', password, 'ssh', '-o', 'StrictHostKeyChecking=no', '-o', 'ConnectTimeout=10', `${user}@${host}`, remoteCmd],
    { encoding: 'utf8' }
  ).trim();
  account = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
} catch (e) {
  console.error('✗ 读取服务器账号失败:', (e as Error).message);
  process.exit(1);
}

// ============ 构造 config 并发请求 ============
const profile = JSON.parse(account.request_profile);
const config = buildAdapterConfigFromProfile(profile);
(config as { localAddress?: string }).localAddress = account.local_address || undefined;
const client = new YishouClient(config, { flow, timeout: 20000 });

console.log(`[探测] ${endpointAlias || url}  account=${account.id} uin=${account.uin} params=${JSON.stringify(params)}`);
const run = async () => {
  const resp = await client.request<unknown>(url, params, flow);
  const text = JSON.stringify(resp, null, 2);
  if (out) {
    writeFileSync(out, text, 'utf8');
    console.log(`[探测] 完整响应已写入 ${out}`);
  }
  // 概览：code / msg / data 顶层键
  const data = resp?.data;
  console.log('code=', resp?.code, 'msg=', resp?.msg);
  if (Array.isArray(data)) {
    console.log(`data=数组(${data.length} 项)`);
  } else if (data && typeof data === 'object') {
    console.log('data 顶层键=', Object.keys(data as object).join(', '));
  } else {
    console.log('data=', data);
  }
  // 明细预览：listKey 支持点路径（如 list.purchased）；中间层是数组时自动逐项映射（list[].purchased）
  if (listKey) {
    const walk = (node: unknown, parts: string[]): unknown => {
      if (parts.length === 0) return node;
      if (Array.isArray(node)) return node.map(item => walk(item, parts));
      const [head, ...rest] = parts;
      const next = node && typeof node === 'object'
        ? (node as Record<string, unknown>)[head]
        : undefined;
      return walk(next, rest);
    };
    const cursor = walk(data, listKey.split('.'));
    // 逐项映射后可能是二维/三维数组，扁平化到一维方便预览
    const flatten = (n: unknown): unknown[] =>
      Array.isArray(n) ? n.flatMap(flatten) : n === undefined ? [] : [n];
    const arr = flatten(cursor);
    if (arr.length === 0) {
      console.log(`[探测] data.${listKey} 无数组内容，跳过预览`);
    } else {
      console.log(`[探测] data.${listKey} 共 ${arr.length} 项`);
      for (const item of arr.slice(0, preview)) {
        console.log(`  -- 项键: ${Object.keys(item as object).join(', ')}`);
        console.log(JSON.stringify(item, null, 2));
      }
    }
  }
  if (!out) console.log(text);
};
run().catch(e => {
  console.error('✗ 请求失败:', (e as Error).message);
  process.exit(1);
});
