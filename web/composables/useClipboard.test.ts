import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './useClipboard'

/**
 * 复制逻辑的两种环境：
 * - https / localhost（安全上下文）：走 navigator.clipboard
 * - http://IP 线上环境（非安全上下文）：navigator.clipboard 不存在，必须走 execCommand
 */

interface DomStubOptions {
  execResult?: boolean
  execThrows?: boolean
  onExec?: (value: string) => void
}

const stubDom = (options: DomStubOptions = {}) => {
  const textarea: Record<string, unknown> = {
    value: '',
    style: { cssText: '' },
    setAttribute: vi.fn(),
    focus: vi.fn(),
    select: vi.fn(),
    setSelectionRange: vi.fn(),
  }

  const execCommand = vi.fn((command: string) => {
    if (command === 'copy') {
      options.onExec?.(String(textarea.value))
    }
    if (options.execThrows) {
      throw new Error('execCommand 不可用')
    }
    return options.execResult ?? true
  })

  const documentStub = {
    createElement: vi.fn(() => textarea),
    body: { appendChild: vi.fn(), removeChild: vi.fn() },
    getSelection: vi.fn(() => null),
    execCommand,
  }

  vi.stubGlobal('document', documentStub)
  return { textarea, execCommand, documentStub }
}

const stubEnv = (env: { clipboard?: { writeText: () => Promise<void> } | undefined; secure: boolean }) => {
  vi.stubGlobal('navigator', env.clipboard ? { clipboard: env.clipboard } : {})
  vi.stubGlobal('window', { isSecureContext: env.secure })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('copyText', () => {
  it('安全上下文下走异步剪贴板 API', async () => {
    const writeText = vi.fn(async () => {})
    stubEnv({ clipboard: { writeText }, secure: true })
    const { execCommand } = stubDom()

    await expect(copyText('SF1234567890')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(execCommand).not.toHaveBeenCalled()
  })

  it('线上 http 环境（非安全上下文）退回 execCommand 并复制到 textarea', async () => {
    const writeText = vi.fn(async () => {})
    stubEnv({ clipboard: { writeText }, secure: false })
    let copiedValue = ''
    const { textarea, execCommand } = stubDom({ onExec: value => (copiedValue = value) })

    await expect(copyText('YT9988776655')).resolves.toBe(true)
    // 关键：不能碰不可用的 clipboard API
    expect(writeText).not.toHaveBeenCalled()
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(copiedValue).toBe('YT9988776655')
    expect(textarea.value).toBe('YT9988776655')
  })

  it('navigator.clipboard 不存在时（老浏览器 / WebView）也能复制', async () => {
    stubEnv({ clipboard: undefined, secure: true })
    const { execCommand } = stubDom()

    await expect(copyText('JD123')).resolves.toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
  })

  it('剪贴板 API 被拒绝时退回 execCommand', async () => {
    const writeText = vi.fn(async () => {
      throw new Error('NotAllowedError')
    })
    stubEnv({ clipboard: { writeText }, secure: true })
    const { execCommand } = stubDom()

    await expect(copyText('ZT001')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(execCommand).toHaveBeenCalledWith('copy')
  })

  it('execCommand 返回 false 时如实返回失败', async () => {
    stubEnv({ clipboard: undefined, secure: false })
    stubDom({ execResult: false })

    await expect(copyText('ABC')).resolves.toBe(false)
  })

  it('execCommand 抛错时不把异常抛给调用方', async () => {
    stubEnv({ clipboard: undefined, secure: false })
    stubDom({ execThrows: true })

    await expect(copyText('ABC')).resolves.toBe(false)
  })

  it('空内容直接返回失败，不创建 DOM', async () => {
    stubEnv({ clipboard: undefined, secure: false })
    const { documentStub } = stubDom()

    await expect(copyText('')).resolves.toBe(false)
    expect(documentStub.createElement).not.toHaveBeenCalled()
  })

  it('用完移除临时 textarea，避免残留节点', async () => {
    stubEnv({ clipboard: undefined, secure: false })
    const { documentStub } = stubDom()

    await copyText('ABC')
    expect(documentStub.body.appendChild).toHaveBeenCalledTimes(1)
    expect(documentStub.body.removeChild).toHaveBeenCalledTimes(1)
  })
})
