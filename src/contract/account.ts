/**
 * 账号与入口绑定相关契约
 *
 * 服务端脱敏视图 `toAccountView` 与前端账号管理页、设置页共用同一份结构，
 * 新增字段只需改这里和实现，不再同时维护服务端 / 前端两份接口。
 */

/** 一手请求通道：小程序 / H5 与 App 的公共参数不同 */
export type RequestChannel = 'wx' | 'app'

/**
 * 一次抓包的完整请求快照（前端提交给服务端的形态）
 *
 * params 是公共参数（含 uid/token/udid/openid 等，不含 t_t/sign 与业务参数）；
 * headers 是关键请求头。发请求时以它们为基础，只覆盖动态 t_t / 签名。
 */
export interface RequestProfile {
  channel: RequestChannel
  params: Record<string, string>
  headers: Record<string, string>
  path?: string
}

/** 账号在入口绑定中的角色 */
export type BindingRole = 'active' | 'collection'

/** 返回给前端的账号结构（脱敏视图） */
export interface AccountView {
  id: string
  phone: string
  /** 显示标题；为空时前端回退显示手机号 */
  title: string
  uin: string
  remark: string
  /** 出口网卡绑定的本机 IP（多公网 IP 场景） */
  localAddress: string
  /** 绑定的出口线路 key（代理出口）；空表示走默认路由/旧网卡逻辑 */
  egressKey: string
  /** 是否已保存密码 */
  hasPassword: boolean
  /** 是否已保存 token */
  hasToken: boolean
  /** 密码掩码 */
  passwordMask: string
  /** token 掩码（保留首尾各 4 位，便于区分是哪个账号的） */
  tokenMask: string
  /** 是否认证 */
  isVerified: boolean
  /** 是否新用户 */
  isNewUser: boolean
  /** 是否已下单 */
  hasOrdered: boolean
  /** 是否标记为异常账号（登录失效 / 风控 / 需实名等） */
  isAbnormal: boolean
  /** 是否为当前入口的当前使用账号 */
  isActive: boolean
  /** 该账号占用的入口公网 IP（未绑定为空；优先返回其他入口的那条） */
  boundIngress?: string
  /** 占用角色：当前账号 / 收藏夹账号 */
  boundRole?: BindingRole
  /** 是否具备登录态（uid + token 同时存在） */
  hasCredential: boolean
  /** 是否保存了抓包请求快照 */
  hasRequestProfile: boolean
  /** 抓包通道 */
  requestChannel: RequestChannel | null
  /** 抓包里的请求路径（仅展示） */
  requestPath?: string
  /** 公共参数（token 已打码） */
  requestParams: Record<string, string>
  /** 关键请求头（脱敏副本） */
  requestHeaders: Record<string, string>
  /** 抓包参数个数 */
  requestParamCount: number
  createdAt: string
  updatedAt: string
}

/** 新增 / 更新账号入参 */
export interface AccountPayload {
  phone: string
  /** 显示标题；留空则卡片标题回退显示手机号 */
  title?: string
  password?: string
  uin?: string
  token?: string
  remark?: string
  /** 出口网卡 IP；空字符串表示走系统默认路由 */
  localAddress?: string
  /** 出口线路 key；空字符串表示不绑定出口线路 */
  egressKey?: string
  isVerified?: boolean
  isNewUser?: boolean
  hasOrdered?: boolean
  /** 异常账号标记 */
  isAbnormal?: boolean
  /**
   * 完整抓包请求快照：
   * - 不传：更新时保持原值
   * - null：清空
   * - 对象：整体替换
   */
  requestProfile?: RequestProfile | null
}

/** 可读取明文的凭据字段 */
export type RevealField = 'password' | 'token'

/** 登录态自检结果 */
export interface AccountVerifyResult {
  ok: boolean
  /** 服务端返回的用户 ID */
  uid: string
  nickname: string
  /** 直接展示的结论 */
  message: string
}

/** 服务器网卡地址（出口 IP 下拉候选） */
export interface NetworkAddress {
  name: string
  address: string
  netmask: string
  mac: string
  publicIp: string
}

/** 当前使用账号的摘要（前端只保留展示所需字段） */
export interface ActiveAccountSummary {
  id: string
  phone: string
  /** 显示标题；为空时展示手机号 */
  title: string
  uin: string
  channel: RequestChannel | null
  hasCredential: boolean
  hasRequestProfile: boolean
  /** 抓包公共参数个数（仅展示） */
  requestParamCount: number
  /** 绑定的出口线路 key（代理/直连线路）；空表示按入口默认 */
  egressKey?: string
}
