// @vitest-environment jsdom
/**
 * The agent switcher trigger names the selected agent's online state in text
 * (not by colour alone) and shows it by shape too: a filled dot when online,
 * a hollow ring when offline. Decorative dots are hidden from assistive tech.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { AgentSwitcher } from '@/components/Nav/AgentSwitcher'
import { ActiveAgentProvider } from '@/lib/active-agent'
import { mount, unmountAll, flush, click, createElement as h } from './dom-helpers'

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({
        agents: [
          { agentId: 'a1', name: 'alpha', online: true, lastSnapshotAt: Date.now() },
          { agentId: 'a2', name: 'beta', online: false, lastSnapshotAt: Date.now() },
        ],
      }),
    })),
  )
})

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
  localStorage.clear()
  document.body.innerHTML = ''
})

async function render() {
  const m = await mount(h(ActiveAgentProvider, null, h(AgentSwitcher)))
  await flush()
  return m
}

function trigger(): HTMLElement {
  return document.querySelector('button[aria-haspopup="menu"]') as HTMLElement
}

async function selectAgent(name: string) {
  await click(trigger())
  const item = Array.from(document.querySelectorAll('[role="menuitem"]')).find((el) =>
    (el.textContent ?? '').includes(name),
  ) as HTMLElement
  await click(item)
  await flush()
}

function dots(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.rounded-full'))
}

describe('AgentSwitcher trigger state text', () => {
  it('names an online active agent as online', async () => {
    await render()
    await selectAgent('alpha')
    const text = trigger().textContent ?? ''
    expect(text).toContain('alpha')
    expect(text).toContain('online')
    expect(text).not.toContain('offline')
    expect(trigger().querySelectorAll('.sr-only')).toHaveLength(1)
  })

  it('names an offline active agent as offline', async () => {
    await render()
    await selectAgent('beta')
    const text = trigger().textContent ?? ''
    expect(text).toContain('beta')
    expect(text).toContain('offline')
  })

  it('has no state word when no agent is selected', async () => {
    await render()
    const text = trigger().textContent ?? ''
    expect(text).toContain('All agents')
    expect(text).toContain('(1)')
    expect(text).not.toMatch(/online|offline/)
    expect(trigger().querySelectorAll('.sr-only')).toHaveLength(0)
  })
})

describe('AgentSwitcher dots', () => {
  it('hides every dot in trigger and menu from assistive tech', async () => {
    await render()
    await selectAgent('alpha')
    await click(trigger())
    const all = dots(document.body)
    expect(all.length).toBeGreaterThanOrEqual(4)
    for (const d of all) expect(d.getAttribute('aria-hidden')).toBe('true')
  })

  it('hides the neutral dot of the trigger when nothing is selected', async () => {
    await render()
    const all = dots(trigger())
    expect(all).toHaveLength(1)
    expect(all[0].getAttribute('aria-hidden')).toBe('true')
  })

  it('draws the online dot filled and the offline dot as a hollow ring', async () => {
    await render()
    await selectAgent('alpha')
    const on = dots(trigger())[0]
    expect(on.className).toContain('bg-green-500')
    expect(on.className).not.toContain('border')

    await selectAgent('beta')
    const off = dots(trigger())[0]
    expect(off.className).toContain('border')
    expect(off.className).not.toMatch(/\bbg-/)
  })
})
