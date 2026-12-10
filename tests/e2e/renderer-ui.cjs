// Run against the built renderer: npm run build, then npx electron tests/e2e/renderer-ui.cjs.
if (process.type === 'renderer') {
  const { contextBridge } = require('electron')
  const updatedAt = Date.now() - 7 * 60_000
  const codex = { agent: 'codex', id: 'one', cwd: 'C:/repo/alpha', preview: '检查这个长标题能否完整阅读', updatedAt, activity: 'working' }
  const pi = { agent: 'pi', id: 'two', cwd: 'C:/repo/beta', preview: '另一个项目的会话', updatedAt, activity: 'idle' }
  const automated = Array.from({ length: 40 }, (_, index) => ({ ...codex, id: `auto-${index}`, origin: 'codex_exec', activity: 'idle' }))
  const searchHit = { ...codex, title: codex.preview, automated: false, role: 'question', snippet: '已有内容提问' }
  const answer = { ...searchHit, role: 'answer', snippet: '已有内容回答' }
  const session = { id: 'view-one', threadId: 'one', projectDir: codex.cwd, createdAt: updatedAt, generation: 1, agent: 'codex', origin: 'log', activity: 'working', link: 'connected' }
  let update
  contextBridge.exposeInMainWorld('act', {
    apiVersion: 22,
    setTitleBar() {},
    setWindowZoom() {},
    onSessionUpdate(callback) { update = callback; return () => {} },
    getAppInfo: async () => ({ apiVersion: 22, appVersion: '0.8.1', codex: null, claude: null }),
    getTranslationSettings: async () => ({ enabled: false, baseUrl: '', model: '', hasApiKey: false }),
    listSessions: async () => [],
    listLogSessions: async () => ({ ok: true, sessions: [codex, pi, ...automated] }),
    searchSessions: async (query) => {
      if (query === '慢查询') await new Promise((resolve) => setTimeout(resolve, 900))
      return { ok: true, hits: query === '已有' ? [searchHit, answer] : [], scanned: 2, indexed: 0 }
    },
    attachLogSession: async () => {
      await new Promise((resolve) => setTimeout(resolve, 450))
      update({
        session,
        items: [searchHit, answer].map((hit, index) => ({
          event: { id: hit.role, upstreamId: 'fixture-turn', sessionId: session.id, sessionGeneration: 1, agent: 'codex', source: 'codex-session-log', evidence: 'structured', sequence: index + 1, revision: 1, observedAt: updatedAt, kind: index ? 'message' : 'turn', executionState: 'completed', originalText: hit.snippet, finalized: true },
          translation: { status: 'not-needed' }
        }))
      })
      return { ok: true, session }
    },
    pathForDroppedFile: () => 'C:/repo/alpha/test.md',
    readPreview: async () => ({ ok: true, kind: 'markdown', path: 'C:/repo/alpha/test.md', text: '预览正文' })
  })
} else {
  const assert = require('node:assert/strict')
  const { setTimeout: wait } = require('node:timers/promises')
  const path = require('node:path')
  const { app, BrowserWindow } = require('electron')
  const winOptions = { show: false, useContentSize: true, width: 1040, height: 700, webPreferences: { preload: __filename, partition: 'renderer-ui-test' } }

  app.whenReady().then(async () => {
    const win = new BrowserWindow(winOptions)
    const run = (fn) => win.webContents.executeJavaScript(`(${fn})()`)
    const html = path.join(__dirname, '../../out/renderer/index.html')
    await win.loadFile(html)
    await run(() => {
      window.ui = {
        click: (selector) => document.querySelector(selector).click(),
        enter: (selector, value) => {
          const el = document.querySelector(selector)
          el.value = value
          el.dispatchEvent(new Event('input', { bubbles: true }))
        },
        key: (key, options) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }))
      }
    })
    let failures = 0
    async function check(name, verify) {
      try {
        await verify()
        console.log(`PASS ${name}`)
      } catch (error) {
        failures++
        console.error(`FAIL ${name}: ${error.message}`)
      }
    }
    await check('sidebar controls contain their labels and never overlap', async () => {
      for (const width of [264, 180]) {
        const layout = await win.webContents.executeJavaScript(`(() => {
          document.querySelector('.app').style.setProperty('--sidebar-width', '${width}px')
          const sidebar = document.querySelector('.sidebar').getBoundingClientRect()
          const buttons = [...document.querySelectorAll('.side-controls button')]
          const placed = buttons.map((button) => {
            const range = document.createRange()
            range.selectNodeContents(button)
            const box = button.getBoundingClientRect()
            const label = range.getBoundingClientRect()
            return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, height: box.height, labelRight: label.right }
          })
          return { right: sidebar.right, placed }
        })()`)
        for (const [index, box] of layout.placed.entries()) {
          assert.ok(box.height >= 28 && box.right <= layout.right && box.labelRight <= box.right, JSON.stringify(box))
          assert.ok(!layout.placed.slice(index + 1).some((other) => other.top < box.bottom && other.bottom > box.top && other.left < box.right - 0.1 && other.right > box.left + 0.1), JSON.stringify(layout))
        }
      }
    })
    await check('provider navigation, sidebar and overview use the matching local artwork', async () => {
      assert.deepEqual(await run(async () => {
        const titles = { codex: 'Codex', claude: 'Claude Code', antigravity: 'Google Antigravity', pi: 'Pi' }
        const verified = []
        for (const [agent, title] of Object.entries(titles)) {
          const icon = document.querySelector(`.rail-button.${agent} img`)
          if (!icon) continue
          await icon.decode()
          const [media, encoded] = icon.currentSrc.split(',', 2)
          if (!media.startsWith('data:image/svg+xml')) continue
          const svg = media.includes(';base64') ? atob(encoded) : decodeURIComponent(encoded)
          if (svg.includes(`<title>${title}</title>`)) verified.push(agent)
        }
        const codex = document.querySelector('.rail-button.codex img')?.currentSrc
        const pi = document.querySelector('.rail-button.pi img')?.currentSrc
        return {
          verified,
          sidebar: Boolean(codex && pi &&
            codex === document.querySelector('.side-row-icon[data-agent="codex"] img')?.currentSrc &&
            pi === document.querySelector('.side-row-icon[data-agent="pi"] img')?.currentSrc),
          overview: Boolean(codex && codex === document.querySelector('.session-avatar[data-agent="codex"] img')?.currentSrc)
        }
      }), { verified: ['codex', 'claude', 'antigravity', 'pi'], sidebar: true, overview: true })
    })
    await check('project headings and single-line rows stay readable at 180 and 264 pixels', async () => {
      await run(() => ui.click('.side-switch button:last-child'))
      for (const width of [180, 264]) {
        const layout = await win.webContents.executeJavaScript(`(() => {
          document.querySelector('.app').style.setProperty('--sidebar-width', '${width}px')
          const row = document.querySelector('.side-row-main[data-session-key="codex:one"]')
          const title = row.querySelector('.side-row-title').getBoundingClientRect()
          const time = row.querySelector('time')
          const clock = time.getBoundingClientRect()
          return {
            folder: Boolean(document.querySelector('.side-group-head .lucide-folder')),
            provider: row.querySelector('.side-row-icon img')?.alt,
            status: row.querySelector('.side-row-indicator')?.getAttribute('aria-label'),
            timestamp: time.textContent.trim(),
            onOneLine: Math.abs((title.bottom + title.top) - (clock.bottom + clock.top)) < 2,
            titleFits: title.width >= 96 && title.right <= clock.left && clock.right <= row.getBoundingClientRect().right,
            compact: row.getBoundingClientRect().height <= 34
          }
        })()`)
        assert.deepEqual(layout, {
          folder: true, provider: 'Codex', status: '正在运行', timestamp: '7m', onOneLine: true, titleFits: true, compact: true
        })
      }
    })
    await check('sidebar row keyboard navigation crosses project headings', async () => {
      assert.deepEqual(await run(() => {
        document.querySelector('.side-row-main[data-session-key="codex:one"]').focus()
        ui.key('ArrowDown')
        const next = document.activeElement.dataset.sessionKey
        ui.key('ArrowUp')
        return [next, document.activeElement.dataset.sessionKey]
      }), ['pi:two', 'codex:one'])
    })
    await check('time grouping exposes sessions from every project and provider switches clear unavailable projects', async () => {
      const rows = await run(async () => {
        ui.click('.side-switch button:last-child')
        await Promise.resolve()
        const select = document.querySelector('.side-project')
        select.value = 'c:/repo/alpha'
        select.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
        const project = document.querySelectorAll('.side-row').length
        ui.click('.side-switch button:first-child')
        await Promise.resolve()
        const time = document.querySelectorAll('.side-row').length
        ui.click('.side-switch button:last-child')
        await Promise.resolve()
        ui.click('.rail-button.pi')
        await Promise.resolve()
        const provider = document.querySelectorAll('.side-row').length
        ui.click('.rail-button[aria-label="全部会话"]')
        return [project, time, provider]
      })
      assert.deepEqual(rows, [1, 2, 1])
    })
    await check('desktop sidebar reuses the list and snaps the layout when toggled', async () => {
      assert.deepEqual(await run(async () => {
        ui.click('.side-filter[aria-label^="显示自动运行"]')
        await Promise.resolve()
        const sidebar = document.querySelector('.sidebar')
        const list = sidebar.querySelector('.side-list')
        list.scrollTop = 160
        const scrollTop = list.scrollTop
        ui.click('.rail-sidebar')
        await Promise.resolve()
        const closed = document.querySelector('#session-sidebar').inert
        ui.click('.rail-sidebar')
        await Promise.resolve()
        const reused = document.querySelector('.sidebar') === sidebar
        const keptScroll = scrollTop > 0 && list.scrollTop === scrollTop
        const gridTransition = getComputedStyle(document.querySelector('.app')).transitionProperty.includes('grid-template-columns')
        ui.click('.side-filter[aria-label^="显示自动运行"]')
        return [closed, reused, keptScroll, gridTransition]
      }), [true, true, true, false])
    })
    await check('clearing sidebar search keeps keyboard focus in the field', async () => {
      assert.equal(await run(async () => {
        ui.enter('.side-search-input', '检查')
        await Promise.resolve()
        const button = document.querySelector('.side-search-clear')
        button.focus()
        button.click()
        await Promise.resolve()
        return document.activeElement.className
      }), 'side-search-input')
    })
    await check('the visible full-text entry is separate from the sidebar filter', async () => {
      assert.deepEqual(await run(async () => {
        const button = document.querySelector('.rail-search')
        const filter = document.querySelector('.side-search-input')
        if (!button) return { entry: false }
        const label = button.textContent.trim()
        filter.focus()
        ui.enter('.side-search-input', '检查')
        await Promise.resolve()
        button.focus()
        button.click()
        await Promise.resolve()
        const dialog = document.activeElement.closest('.search-dialog')
        const title = dialog?.querySelector('h2').textContent
        const focused = document.activeElement.classList.contains('search-field-input')
        const searchQuery = document.activeElement.value
        ui.key('Escape')
        await Promise.resolve()
        await Promise.resolve()
        const restored = document.activeElement === button
        const filterKept = filter.value === '检查'
        ui.enter('.side-search-input', '')
        return { entry: true, label, filterLabel: filter.getAttribute('aria-label'), title, focused, searchQuery, restored, filterKept }
      }), { entry: true, label: '全文', filterLabel: '筛选会话', title: '全文搜索', focused: true, searchQuery: '', restored: true, filterKept: true })
    })
    await check('overview and sidebar totals follow the selected provider', async () => {
      const counts = await run(async () => {
        ui.click('.home-source-tab[data-agent="pi"]')
        await Promise.resolve()
        const text = document.querySelector('.home-count-summary').textContent
        const automated = document.querySelector('.side-filter-count')?.textContent
        ui.click('.home-source-tab[data-agent="all"]')
        return [text, automated]
      })
      assert.match(counts[0], /共 1 个会话/)
      assert.equal(counts[1], undefined)
    })
    await check('settings keeps focus inside and returns it to the opener', async () => {
      assert.deepEqual(await run(async () => {
        const opener = document.querySelector('.rail-button[aria-label="设置"]')
        opener.focus()
        opener.click()
        await Promise.resolve()
        opener.focus()
        const inside = !!document.activeElement.closest('.settings-shell')
        document.querySelector('.settings-shell button[aria-label="关闭"]').focus()
        ui.key('f', { ctrlKey: true, shiftKey: true })
        await Promise.resolve()
        const dialogs = document.querySelectorAll('[role="dialog"]').length
        ui.key('Escape')
        await Promise.resolve()
        await Promise.resolve()
        const restored = document.activeElement === opener
        document.querySelector('.search-dialog .dialog-close')?.click()
        return [inside, dialogs, restored]
      }), [true, 1, true])
    })
    await check('clearing a pending full-text search stops loading', async () => {
      await run(() => ui.key('f', { ctrlKey: true, shiftKey: true }))
      await run(() => ui.enter('.search-field-input', '慢查询'))
      await wait(450)
      await run(() => ui.enter('.search-field-input', ''))
      await wait(1150)
      const result = await run(() => {
        const spinning = !!document.querySelector('.search-field .spin')
        ui.click('.search-dialog .dialog-close')
        return spinning
      })
      assert.equal(result, false)
    })
    await check('editing a full-text query immediately invalidates the previous results', async () => {
      await run(() => ui.key('f', { ctrlKey: true, shiftKey: true }))
      await run(() => ui.enter('.search-field-input', '已有'))
      await wait(450)
      await run(() => ui.enter('.search-field-input', '找不到'))
      assert.equal(await run(() => document.querySelectorAll('.search-hit').length), 0)
      await wait(450)
      assert.match(await run(() => document.querySelector('.search-status').textContent), /没有匹配/)
      await run(() => ui.click('.search-dialog .dialog-close'))
    })
    await check('a pending search hit cannot override newer navigation', async () => {
      await run(() => ui.key('f', { ctrlKey: true, shiftKey: true }))
      await run(() => ui.enter('.search-field-input', '已有'))
      await wait(450)
      await run(() => ui.click('.search-hit'))
      await run(() => ui.click('.rail-button.pi'))
      await wait(600)
      const onOverview = await run(() => !!document.querySelector('.home-surface'))
      await run(() => ui.click('.rail-button[aria-label="全部会话"]'))
      assert.equal(onOverview, true)
    })
    await check('search jumps to the selected answer when the question also matches', async () => {
      await run(() => {
        document.querySelector('.rail-button[aria-label="全部会话"]').focus()
        ui.key('f', { ctrlKey: true, shiftKey: true })
      })
      await run(() => ui.enter('.search-field-input', '已有'))
      await wait(450)
      await run(() => ui.click('.search-hit:last-child'))
      assert.deepEqual(await run(() => [
        document.querySelector('.search-flash')?.dataset.timelineItem,
        document.activeElement.className
      ]), ['answer', 'head-title'])
      await run(() => ui.click('.rail-button[aria-label="全部会话"]'))
    })
    await check('Escape closes a file preview opened from the overview', async () => {
      await run(() => {
        const transfer = new DataTransfer()
        transfer.items.add(new File(['example'], 'test.md', { type: 'text/markdown' }))
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, cancelable: true }))
      })
      assert.equal(await run(() => !!document.querySelector('.file-preview')), true, await run(() => document.querySelector('.alert-inline')?.textContent ?? 'preview did not open'))
      await run(() => {
        document.querySelector('.file-preview button').focus()
        ui.key('Escape')
      })
      assert.equal(await run(() => !!document.querySelector('.file-preview')), false)
    })
    await check('compact sidebar fits above the status bar and closes with Escape', async () => {
      win.setContentSize(720, 500)
      win.webContents.setZoomFactor(1.5)
      await wait(250)
      assert.deepEqual(await run(async () => {
        ui.key('k', { ctrlKey: true })
        await Promise.resolve()
        await Promise.resolve()
        const list = document.querySelector('.sidebar').getBoundingClientRect()
        const status = document.querySelector('.status-bar').getBoundingClientRect()
        const fits = list.bottom <= status.top + 0.1
        ui.enter('.side-search-input', '检查')
        await Promise.resolve()
        ui.key('Escape')
        await Promise.resolve()
        const cleared = document.querySelector('.side-search-input').value === ''
        ui.key('Escape')
        await Promise.resolve()
        return [fits, cleared, !document.querySelector('.sidebar')]
      }), [true, true, true])
    })
    await check('the global entry fits at 150% and works with Tab, Enter and Escape', async () => {
      assert.deepEqual(await run(() => {
        const rail = document.querySelector('.icon-rail')
        const group = rail.firstElementChild.getBoundingClientRect()
        const settings = rail.lastElementChild.getBoundingClientRect()
        const search = rail.querySelector('.rail-search')
        return [!!search?.getClientRects().length, group.bottom <= settings.top, settings.bottom <= rail.getBoundingClientRect().bottom]
      }), [true, true, true])
      await run(() => document.querySelector('.rail-button[aria-label="全部会话"]').focus())
      const debuggerApi = win.webContents.debugger
      debuggerApi.attach('1.3')
      try {
        for (const [key, code] of [['Tab', 9], ['Enter', 13], ['Escape', 27]]) {
          for (const type of ['keyDown', 'keyUp']) {
            await debuggerApi.sendCommand('Input.dispatchKeyEvent', {
              type, key, code: key, windowsVirtualKeyCode: code, text: type === 'keyDown' && key === 'Enter' ? '\r' : undefined
            })
          }
          const expected = key === 'Enter' ? 'search-field-input' : 'rail-search'
          assert.equal(await run(() => document.activeElement.classList.contains('search-field-input') ? 'search-field-input' : document.activeElement.classList.contains('rail-search') ? 'rail-search' : ''), expected)
        }
      } finally {
        debuggerApi.detach()
      }
    })
    await check('KaiTi is selectable, applies immediately and survives a reload', async () => {
      const openAppearance = () => run(async () => {
        document.querySelector('.rail-button[aria-label="设置"]').click()
        await Promise.resolve()
        document.querySelector('.settings-link:nth-child(2)').click()
      })
      await openAppearance()
      assert.deepEqual(await run(() => {
        const select = document.querySelector('#appearance-font')
        const label = [...select.options].find((option) => option.value === 'kaiti')?.textContent
        select.value = 'kaiti'
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return [label, getComputedStyle(document.body).fontFamily.startsWith('KaiTi')]
      }), ['楷体', true])
      await win.loadFile(html)
      assert.equal(await run(() => getComputedStyle(document.body).fontFamily.startsWith('KaiTi')), true)
      await openAppearance()
      assert.equal(await run(() => document.querySelector('#appearance-font').value), 'kaiti')
    })
    app.exit(failures ? 1 : 0)
  }).catch((error) => {
    console.error(error)
    app.exit(1)
  })
}
