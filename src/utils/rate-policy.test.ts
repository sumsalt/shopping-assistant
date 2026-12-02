/**
 * 中央限频策略表测试
 *
 * 锁定「哪些业务走过闸门、哪些额外节流、哪些缓存」的定义——这张表是限频的真相来源，
 * 任何改动都应显式反映在测试里，避免悄悄改变限频行为。
 */

import { describe, it, expect } from 'vitest';
import {
  RATE_POLICIES,
  getRatePolicy,
  isGateBypassed,
  COLLECTION_WRITE_GAP_MS,
  COLLECTION_INDEX_TTL_MS,
  RENEW_REQUEST_GAP_MS,
  RENEW_WRITE_GAP_MS,
} from './rate-policy';
import type { GateFlow } from './request-gate';

describe('rate-policy 中央限频策略表', () => {
  it('豁免是下单 / 登录 / 订单续期 / 手动操作，其余业务流全部过闸门', () => {
    const bypassed = (Object.keys(RATE_POLICIES) as GateFlow[]).filter(isGateBypassed);
    expect(bypassed.sort()).toEqual(['auth.login', 'manual', 'order.checkout', 'order.renew']);
  });

  it('订单续期豁免闸门：排队等到的令牌没有意义，订单会在队列里过期', () => {
    expect(getRatePolicy('order.renew').gate).toBe('bypass');
    // 豁免不等于不限速：读请求仍有 300ms 间隔，写操作仍 5s
    expect(getRatePolicy('order.renew').gapMs).toBe(300);
    expect(getRatePolicy('order.renew').writeGapMs).toBe(5_000);
  });

  it('手动查看详情 / 订单不过闸门，避免交互被 1s 令牌拖慢', () => {
    expect(getRatePolicy('manual').gate).toBe('bypass');
  });

  it('监控扫描 / 收藏读写都过闸门', () => {
    for (const flow of [
      'monitor.stock',
      'monitor.price',
      'monitor.tab',
      'collection.sync',
      'collection.index',
      'collection.write',
    ] as GateFlow[]) {
      expect(getRatePolicy(flow).gate, flow).toBe('normal');
    }
  });

  it('额外节流与缓存参数：收藏写 300ms、索引缓存 10s、续期读 300ms 写 5s', () => {
    expect(COLLECTION_WRITE_GAP_MS).toBe(300);
    expect(COLLECTION_INDEX_TTL_MS).toBe(10_000);
    // 续期绕过闸门后，300ms 读间隔是唯一的读节流；写操作仍保留 5s
    expect(RENEW_REQUEST_GAP_MS).toBe(300);
    expect(RENEW_WRITE_GAP_MS).toBe(5_000);
  });

  it('未登记的流安全降级为 normal（不放行未知流量绕过闸门）', () => {
    expect(getRatePolicy('unknown' as GateFlow)).toEqual({ gate: 'normal' });
    expect(isGateBypassed('unknown' as GateFlow)).toBe(false);
  });
});
