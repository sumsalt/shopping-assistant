/**
 * 可被 AbortSignal 打断的等待
 *
 * 监控循环、退避重试共用这一份实现：停止任务时立即结束等待，
 * 进程退出 / 测试不会因为定时器一直挂着而被拖住。
 */
export const sleepInterruptible = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise(resolve => {
    if (ms <= 0 || signal.aborted) {
      resolve()
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
