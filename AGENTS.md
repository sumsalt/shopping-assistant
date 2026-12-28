# 协作约定（长期记忆）

> 这份文件是跨会话的工作约定，每次在本仓库开始任务前都按它执行。

## 验证强度：按改动性质分级

**默认不做端到端验证。** 简单改动交付前只要求：`npx tsc --noEmit`、`cd web && npx nuxi typecheck`、相关单测通过。验收由用户完成，用户会直接反馈问题。

「简单改动」包括但不限于：

- 契约字段透传、投影多一个 stat / badge、文案与样式调整
- 单个默认值、表单开关、排序与筛选
- 纯前端展示层改动（列表、卡片、弹窗布局）

**只有下列改动才值得端到端验证**（部署后爬库 / 跑真实账号 / 截图核对）：

- 登录、鉴权、抓包参数对齐这类链路级改动
- 自动下单、续期等涉及真实资金或订单的链路
- 用户明确要求「实测一下」「截图给我看」

## 交付流程（部署）

**每次改完代码都要提交并部署到线上，由用户在真实环境验收。** 不要只留在本地等用户再说「提交部署」——除非用户当次明确说「先不部署 / 只改本地」。验证仍按上面的强度分级来做，部署本身是默认动作。

```bash
npm run web:build
cd web && sshpass -p '<服务器密码>' rsync -az --delete -e "ssh -o StrictHostKeyChecking=no" \
  .output/ ubuntu@119.45.39.149:/var/www/shopping-assistant/.output.next/
sshpass -p '<服务器密码>' ssh ubuntu@119.45.39.149 \
  'cd /var/www/shopping-assistant && rm -rf .output.prev && \
   if [ -d .output ]; then mv .output .output.prev; fi && mv .output.next .output && \
   pm2 restart shopping-assistant --update-env'
```

`deploy.sh` 依赖 SSH 免密，沙箱里不生效，用上面的 sshpass 版本。绝不 `rsync --delete` 直接覆盖运行中的 `.output`。

## 代码约定

- 任务对外只有一个形状 `TaskSummary`，列表与详情都由 `project()` 产出，前端不另写 DTO
- 落盘状态只在 `migrate` 阶段做兼容兜底，运行期相信已有数据
- 新增后台行为必须带单测，且测试要能证明「改了会失败」

## 风控验证实验分支（gate-risk-probe）

- 主线 `main` 上所有「下单链路」请求本就 `skipGate`（`YishouOrderApi` 构造带 `skipGate:true`），只有下单预检查 SKU 的 `getProductSkus` 曾漏过闸门；已在 main 修复（commit 83e037f）并合并回 `gate-risk-probe`：`getProductSkus(id, skipGate?)` 新增可选参数，`auto-order.ts` 预检传 `true` 走 `orderSkuClient`（走代理+skipGate），库存/价格监控检测仍用默认（过闸门）。
- 分支 `gate-risk-probe`：专门用于验证一手风控策略，与主线隔离。
  - 双层请求闸门：IP 桶 `ip:<出口IP>` + UID 桶 `uid:<账号>`，默认各 1 秒（环境变量 `GATE_IP_INTERVAL_MS` / `GATE_UID_INTERVAL_MS`）。所有请求先过 IP 桶；UID 桶只约束登录态账号，匿名请求跳过 UID 层只过 IP 桶（已去掉全局 `uid:anon` 桶，避免多个匿名监控任务被串联限流，commit 79e96e6）。
  - 排队上限 120 秒（`GATE_MAX_WAIT_MS`，超过即丢弃并计入审计告警）；正常排队 = 间隔 × 队列深度，实测个位数，120 秒可覆盖专题初始化等短时集中排队。订单续期 `order.renew` 豁免闸门（时效敏感，排队即过期），改由策略表 300ms 读间隔 / 5s 写间隔控节奏。
  - 到货 / 价格监控去掉了固定 `sleep` 检测间隔，轮次节奏完全交给闸门；`interval` 仅作配置展示与时长边界预估。
  - 账号表新增 `localAddress`（出口网卡 IP），可在账号管理里手动分配；HTTP 出口用 `localAddress` 绑定网卡并进对应 IP 桶。留空进 `ip:default`。
  - **IP 桶按「出口」归并，不按网卡地址**：`GateOptions.ipAliases` 把同一公网出口的多条路径映射到同一个桶键。启动时 `buildEgressAliases()` 用 UDP connect（只让内核选路、不发包）探测默认路由的本机地址，`default` 归到该网卡；有公网 IP 的网卡按公网 IP 归并（两块网卡经 NAT 共用 EIP 也会合并）。否则「匿名/未绑定走 default」与「绑定网卡账号」会各占一个桶，合计放行速率翻倍，等于绕过限流。多网卡且探测失败时不猜，`default` 保持独立；设置页「刷新网卡」（`/api/network/addresses?refresh=1`）会同步重建别名表。
- 实验服务器：`ubuntu@1.13.23.184`（密码同主线），应用目录同为 `/var/www/shopping-assistant`，PM2 名 `shopping-assistant`。数据是主线库的一致性快照（accounts 13 / tasks 52 / shop_blacklist 2）。
  - 访问地址：`http://1.13.23.184/`（Nginx 监听 80 反代到本机 3000，未绑域名，server_name `_`）。本机 80 / 公网 80 均已验证通（302 → /login）。
  - 从主线拷到实验机的四类东西：`.output`（应用代码）、`ecosystem.config.cjs`（环境变量，7 个 key，md5 与主线一致）、`data/tasks.db`（SQLite 一致性快照）、`config/users.json`（应用登录账号 yanxia/wxt；初次迁移漏了，已补，热加载生效）。
  - 登录账户：SSH 用 `ubuntu` / 密码同主线；应用后台用 `yanxia` 或 `wxt`（密码见主线 `config/users.json` 的 bcrypt hash，与主线完全一致）。主线多一个 `lighthouse` 系统用户，实验机没有，不影响应用。
  - **双网卡已配置（2026-11-18）**：`eth0` 内网 10.206.0.4 → 公网 1.13.23.184（SSH/Nginx 80 走这里，默认路由）；`eth1` 内网 10.206.0.17 → 公网 EIP 119.45.202.128。eth1 用独立路由表 101 + 策略路由 `from 10.206.0.17 lookup eni1 priority 101`，持久化在 `/etc/netplan/60-eni-config.yaml`（`netplan generate` 语法已校验），当前已用 `ip` 命令即时生效。已验证：`curl --interface 10.206.0.17 http://ifconfig.me/ip` 返回 119.45.202.128。
  - 账号出口 IP：给账号填 `localAddress=10.206.0.17` 即走第二个出口；留空走 ip:default（eth0，公网 1.13.23.184）。据此做多 IP 分桶风控验证。注意 Node HTTP 用 localAddress 绑内网 IP，策略路由保证从对应网卡出去。
  - **入口绑定出口（2026-11-30，2026-12-01 改为按入口存）**：`POST /api/accounts/active` 解析请求入口（直连 `socket.localAddress` → nginx `X-Server-Addr $server_addr` → `Host` 兜底），把「该入口的当前账号」写进 `settings.activeAccounts[公网IP]`，同时把账号的 `local_address` 设成入口网卡。三台 nginx 均已加 `proxy_set_header X-Server-Addr $server_addr;`（80 → 127.0.0.1:3000，Node 自身看到的 localAddress 恒为 127.0.0.1）。
  - **当前账号按入口区分**：`settings.activeAccounts`（公网 IP → 账号 ID）与 `settings.collectionAccounts` 同构，**没有全局默认**；入口没配就是匿名 / 无收藏夹账号。`accounts.is_active` 列与迁移代码已在 2026-12-01 首次迁移后删除（三台迁移快照：当前账号 / 收藏夹账号各 1 个入口；`default` 分组按主网卡公网 IP 归位，账号 `local_address` 同步写主网卡内网 IP）。
  - **出口由 `accounts.local_address` 决定**：设为当前账号、保存收藏夹账号时，都会把该账号的 `local_address` 改成入口对应网卡（覆盖写）；切回匿名 / 被顶替时**不清空**，下次写入再覆盖。账号管理页保留「出口网卡 IP」下拉，可手动指定 / 清空（手动改会覆盖入口带来的值，以最近一次写入为准）。
  - **一个账号只能服务一个入口**：保存当前账号 / 收藏夹账号时统一走 `utils/accountBindings.checkAccountBinding`，账号出现在其他入口（不分角色）直接拒绝并提示占用 IP 与角色；**同一入口内**当前账号和收藏夹账号允许是同一个账号。没有单独的「解除绑定」操作：换绑即在目标入口重新设置，原入口条目被覆盖写删掉；账号被别的入口占用时提示「请先到 X 换用其他账号」。删除账号时 `releaseAccountFromBindings` 清理两张表里的悬空 ID。两张映射都是安装级全局（与 `collectionAccounts` 一致），当前部署按单租户使用：多个登录用户从同一个公网 IP 进入时会共用/覆盖同一个入口的绑定。
  - **按入口解析账号**：所有业务接口用 `resolveAdapterConfigForRequest(username, event)`（内部 `resolveIngress` → `activeAccountIdForIngress`），任务创建 / 重发改走 `resolveAccount({ ingress })` / `resolveRestartAccount({ ingress })`；漏改会导致某接口仍按别的入口的账号发请求。
  - 实测（1.13.23.184）：`1.13.23.184:80` → `10.206.0.4`；`119.45.202.128:80` 与 `119.45.202.128:3000` 直连 → `10.206.0.17`；伪造 Host 仍能正确识别，说明走的是 `X-Server-Addr` 而非 Host。
  - 账号管理里的「出口网卡 IP」下拉保留：`GET /api/network/addresses`（`os.networkInterfaces()` + 腾讯云 metadata 按 MAC 查公网 IP，非云环境降级）给出候选，卡片按 `local_address` 反查公网 IP 显示「出口 x.x.x.x」。
  - 价格监控弹窗已移除「检测间隔」输入框（commit e648376）：节奏完全由闸门控制，后端 interval 仅用默认值做时长边界预估。到货监控 / Tab 监控表单仍保留检测间隔字段（用户当次只要求改价格监控）。
  - **收藏夹通道（多任务共享单循环）**：到货 / 价格任务表单可选「检测通道」，选 `collection` 时走共享收藏夹监控。架构：
    - 核心 `src/collection-monitor.ts` 单例 `CollectionMonitorEngine`：一个循环按 `pageSize=20` 全量翻页 `checkCollectionStock`，按 `goods_no` 分发给订阅者；未订阅商品**连续 2 轮**无人认领才当脏数据清理（恢复期保护），并支持 `reserve/unreserve` 占位覆盖「创建任务 → 订阅完成」的窗口，避免刚加进收藏夹就被删。循环不 sleep，跑在 `runWithGateContext(accountKey=收藏账号)` 里由登录桶控制节奏。
    - **收藏夹账号按入口分配（2026-12-01 收紧）**：只保留 `RuntimeSettings.collectionAccounts`（公网 IP → 账号 ID），**删除全局默认**；系统配置页只显示「当前入口」的一个下拉，保存只改这个 IP。任务创建时按入口解析出账号 ID 并固化进 `state.collection.accountId`，之后改映射只影响新任务。
    - 引擎分组 key 是**收藏夹账号 ID**，不是 IP：同一账号被多个任务订阅时仍只有一个循环，避免两个引擎把对方订阅的商品当脏数据互删。每组独立 `collectIdCache` / 全量索引 / 订阅表。
    - server 单例 `web/server/tasks/collection-engine-service.ts` 按账号分组提供 `ensureCollected(productNo, accountId?)` 与 `releaseCollected(productNo, accountId?)`，内部维护各组的 `productNo→collectId` 缓存、缺失时现翻页查找；`syncCollectionEngine(accountId?)` 停旧启新，无账号 / 无订阅时停引擎。
    - 任务生命周期：create 时校验入口已配置收藏夹账号并固化 ID，收藏由引擎对账补齐；`resolveAccount` 对 collection 通道返回**下单账号**（创建时当前激活账号的快照 ID，不下发 secret）；run 时不启自身循环，改为订阅该账号分组的引擎，下单按 `record.accountId` 现取凭证（账号被删 / 掉登录态则只通知 + 告警，不下单）；自然结束与删除只注销订阅，收藏由引擎 `onDirty` 对账清理。
    - 恢复期：`restoreAllTasks` 用 `beginCollectionRestore/endCollectionRestore` 包住，所有任务订阅就绪后才统一拉起引擎。改收藏夹账号映射只影响新任务（老任务已固化账号），因此不再拦截保存。
    - 限制：收藏夹通道不能选 SKU、不支持券后价 / 折扣计算、价格只支持指定目标价（collection 时强制 triggerMode=price）。一商品只能有一个收藏夹监控。
- 第三台服务器：`ubuntu@1.13.184.137`（密码同主线），应用目录同为 `/var/www/shopping-assistant`，PM2 名 `shopping-assistant`。初始化时同步了 `ecosystem.config.cjs` 与账号，任务库为空（故意不同步任务）。Nginx 反代 80 → 3000，本机 80 / 3000 均返回 302 → /login。
- **当前部署拓扑（2026-12-26 起）**：只有主服务器 `119.45.39.149`（`ubuntu`，目录 `/var/www/shopping-assistant`，PM2 `shopping-assistant`）跑应用；`43.143.118.204`、`1.13.23.184` 只跑出口代理（`egress-proxy-sh` / `egress-proxy-nj1` / `egress-proxy-nj2`，监听 10801），`1.13.184.137` 已停用（应用、nginx、代理均停）。
  - 出口线路：`sh`（43.143.118.204，主服务器经 SSH 隧道 `egress-tunnel-sh.service` 127.0.0.1:10811 访问）、`nj-1`（1.13.23.184，内网 10.206.0.4:10801）、`nj-2`（119.45.202.128，内网 10.206.0.17:10801）；主服务器直连为 119.45.39.149（无 egress 参数）。
  - 历史三台应用/实验机说明保留在下方仅作参考；旧任务库已合并到主服务器（2026-12-26），旧机数据库备份在各自 `/home/ubuntu/tasks-before-migration-20261226.db` 与主服 `/home/ubuntu/migration-backup/`。
