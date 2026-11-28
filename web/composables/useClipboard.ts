/**
 * 剪贴板复制
 *
 * 线上是 http（内网 IP / 手机 WebView），不属于安全上下文，
 * `navigator.clipboard` 在这种页面里是 undefined，直接调会抛 TypeError。
 * 所以统一走这里：能用异步 API 就用，否则退回 textarea + execCommand。
 *
 * @returns 是否复制成功，文案由调用方决定
 */
export const copyText = async (value: string): Promise<boolean> => {
  if (!value) {
    return false
  }

  const legacyCopy = (): boolean => {
    if (typeof document === 'undefined') {
      return false
    }

    const textarea = document.createElement('textarea')
    textarea.value = value
    textarea.setAttribute('readonly', '')
    // 不能挪到屏幕外：iOS Safari 对不可见元素执行 execCommand 会直接失败
    textarea.style.cssText =
      'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;margin:0;border:0;outline:0;box-shadow:none;background:transparent;opacity:0;'

    // 复制会破坏用户当前的选区，结束后还原
    const selection = typeof document.getSelection === 'function' ? document.getSelection() : null
    const previousRange =
      selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null

    document.body.appendChild(textarea)
    try {
      textarea.focus()
      textarea.select()
      // select() 在部分移动端浏览器上选不中，补一次显式区间
      textarea.setSelectionRange(0, value.length)
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      document.body.removeChild(textarea)
      if (selection && previousRange) {
        selection.removeAllRanges()
        selection.addRange(previousRange)
      }
    }
  }

  const canUseAsyncApi =
    typeof navigator !== 'undefined' &&
    typeof window !== 'undefined' &&
    Boolean(navigator.clipboard) &&
    window.isSecureContext

  if (canUseAsyncApi) {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      // 权限被拒 / 文档失焦，退回兜底方案
    }
  }

  return legacyCopy()
}
