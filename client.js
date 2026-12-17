/**
 * dsh-folder-grant — browser half.
 *
 * A left-sidebar entry opens a page that lists the remembered writable
 * directories and withdraws them. The Host serves that state on two exact
 * routes this package registers, and the page asks for it through the same
 * origin the Web UI was loaded from.
 */

window.__ModuleLoader__.load({
  id: 'dsh-folder-grant',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dsh-folder-grant'

    const zh = {
      entry: '可写目录',
      title: '可写目录',
      subtitle: '为工作区添加额外可写目录。也可直接通过会话添加（agent将自动调 grant_write_dir）。审批通过的目录会在此显示：',
      refresh: '刷新',
      loading: '读取中…',
      empty: '还没有记住的授权。',
      revoke: '撤销',
      revoking: '撤销中…',
      failed: '读取失败：',
      sessionScope: '按会话记忆',
      addLabel: '选取对话添加附加目录',
      addPlaceholder: '绝对路径，例如 D:\\Obsidian\\Vault',
      add: '添加',
      pickSession: '先选一个对话。',
      noLive: '现在没有打开中的对话。',
      invalid: '需要绝对路径。',
    }

    const en = {
      entry: 'Writable folders',
      title: 'Writable folders',
      subtitle: 'Add extra writable directories for a workspace. You can also add from a conversation (the agent calls grant_write_dir automatically). Approved directories are listed here:',
      refresh: 'Refresh',
      loading: 'Loading…',
      empty: 'No remembered grants.',
      revoke: 'Revoke',
      revoking: 'Revoking…',
      failed: 'Failed to load: ',
      sessionScope: 'Session-scoped',
      addLabel: 'Select a conversation and add an extra directory',
      addPlaceholder: 'Absolute path, e.g. D:\\Obsidian\\Vault',
      add: 'Add',
      pickSession: 'Pick a conversation first.',
      noLive: 'No conversation is open.',
      invalid: 'An absolute path is required.',
    }

    /**
     * Same-origin URL for one route, resolved against the page itself: on the
     * Web the page is served by the Host, and on Desktop it runs from
     * `dsh-app://app`, whose protocol handler forwards `/api` to the Host with
     * the authenticated cookie. An absolute streamBaseUrl would be cross-origin
     * there and lose the cookie.
     */
    function endpoint(name) {
      try {
        return new URL(`api/dsh-folder-grant/${name}`, document.baseURI).toString()
      } catch {
        return `/api/dsh-folder-grant/${name}`
      }
    }

    async function call(name, body) {
      const response = await fetch(endpoint(name), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      const payload = await response.json().catch(() => undefined)
      if (!response.ok) {
        throw new Error(payload && payload.error ? String(payload.error) : `HTTP ${response.status}`)
      }
      return payload
    }

    function message(error) {
      return error && error.message ? error.message : String(error)
    }

    const secondary = { fontSize: 13, color: 'var(--dsw-alias-label-secondary)' }
    const button = {
      padding: '4px 10px',
      fontSize: 12,
      borderRadius: 6,
      border: '1px solid var(--dsw-alias-border-l2)',
      background: 'transparent',
      color: 'var(--dsw-alias-label-primary)',
      cursor: 'pointer',
    }
    const row = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      padding: '8px 14px',
    }
    const pathText = {
      fontSize: 12,
      fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
      color: 'var(--dsw-alias-label-primary)',
      wordBreak: 'break-all',
    }

    function FolderGrantIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
        style: { display: 'block' },
      },
      h('path', {
        d: 'M3 7.5A2.5 2.5 0 0 1 5.5 5h3.2l1.8 2h8A2.5 2.5 0 0 1 21 9.5v7A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5v-9Z',
        stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round',
      }),
      h('circle', { cx: 17.5, cy: 17.5, r: 4.6, fill: 'currentColor' }),
      h('path', {
        d: 'M17.5 15.1v4.8M15.1 17.5h4.8',
        stroke: 'var(--dsw-specific-sidebar-fill)',
        strokeWidth: 1.6, strokeLinecap: 'round',
      }))
    }

    function Page(props) {
      const t = typeof props.t === 'function' ? props.t : key => key
      const [state, setState] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [busy, setBusy] = React.useState(null)
      const [value, setValue] = React.useState('')
      const [sessionId, setSessionId] = React.useState('')
      const [hint, setHint] = React.useState(null)

      const load = React.useCallback(() => {
        call('state').then(next => {
          setState(next)
          setError(null)
        }).catch(err => { setError(message(err)) })
      }, [])

      React.useEffect(() => { load() }, [load])

      const revoke = async (scope, root) => {
        setBusy(root)
        try {
          await call('revoke', { scope, root })
          setState(await call('state'))
          setError(null)
        } catch (err) {
          setError(message(err))
        } finally {
          setBusy(null)
        }
      }

      const grant = async () => {
        const path = value.trim()
        if (sessionId === '') {
          setHint(t('pickSession'))
          return
        }
        if (!/^[A-Za-z]:[\\/]|^\//.test(path)) {
          setHint(t('invalid'))
          return
        }
        setHint(null)
        try {
          setState(await call('grant', { sessionId, path }))
          setError(null)
          setValue('')
        } catch (err) {
          setError(message(err))
        }
      }

      const scopes = state !== null && Array.isArray(state.scopes) ? state.scopes : []
      const liveIds = state !== null && Array.isArray(state.live) ? state.live : []
      const snapshot = typeof props.useSessions === 'function' ? props.useSessions(s => s) : null
      const liveSessions = snapshot === null
        ? []
        : (snapshot.ids ?? [])
            .map(id => snapshot.byId?.[id])
            .filter(s => s !== undefined && typeof s.cwd === 'string' && s.origin !== 'subagent' && liveIds.includes(s.id))

      const scopeBlock = scope => h('section', { key: scope.key, style: { marginBottom: 18 } },
        h('div', {
          style: { ...secondary, fontSize: 12, marginBottom: 6, wordBreak: 'break-all' },
        }, scope.cwd !== null ? scope.cwd : `${t('sessionScope')} · ${scope.key}`),
        h('div', {
          style: {
            border: '1px solid var(--dsw-alias-border-l1)',
            borderRadius: 8,
            background: 'var(--dsw-alias-bg-layer-1)',
            padding: '2px 0',
          },
        }, scope.roots.map(root => h('div', { key: `${scope.key}\u0000${root}`, style: row },
          h('span', { style: pathText }, root),
          h('button', {
            type: 'button',
            style: button,
            disabled: busy === root,
            onClick: () => { void revoke(scope.key, root) },
          }, busy === root ? t('revoking') : t('revoke'))))))

      const body = state === null && error === null
        ? h('p', { style: secondary }, t('loading'))
        : scopes.length === 0
          ? h('p', { style: secondary }, t('empty'))
          : scopes.map(scopeBlock)

      const addSection = h('div', {
        style: { marginTop: 28, paddingTop: 18, borderTop: '1px solid var(--dsw-alias-border-l1)' },
      },
      h('div', {
        style: { fontSize: 13, color: 'var(--dsw-alias-label-primary)', marginBottom: 8 },
      }, t('addLabel')),
      liveSessions.length === 0
        ? h('p', { style: secondary }, t('noLive'))
        : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          h('select', {
            value: sessionId,
            onChange: event => { setSessionId(event.target.value); setHint(null) },
            style: {
              padding: '6px 10px',
              fontSize: 13,
              borderRadius: 6,
              border: '1px solid var(--dsw-alias-border-l2)',
              background: 'var(--dsw-alias-bg-base)',
              color: 'var(--dsw-alias-label-primary)',
            },
          },
          h('option', { value: '' }, t('pickSession')),
          liveSessions.map(s => h('option', { key: s.id, value: s.id },
            `${s.displayTitle ?? s.id} · ${s.cwd}`))),
          h('div', { style: { display: 'flex', gap: 8 } },
            h('input', {
              value,
              spellCheck: false,
              placeholder: t('addPlaceholder'),
              onChange: event => { setValue(event.target.value); setHint(null) },
              style: {
                flex: 1,
                minWidth: 0,
                padding: '6px 10px',
                fontSize: 13,
                borderRadius: 6,
                border: '1px solid var(--dsw-alias-border-l2)',
                background: 'var(--dsw-alias-bg-base)',
                color: 'var(--dsw-alias-label-primary)',
              },
            }),
            h('button', { type: 'button', style: button, onClick: () => { void grant() } }, t('add')))),
      hint !== null
        ? h('p', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' } }, hint)
        : null)

      return h('div', {
        style: { height: '100%', overflowY: 'auto', background: 'var(--dsw-alias-bg-base)' },
      },
      h('div', { style: { maxWidth: 720, margin: '0 auto', padding: '28px 32px 48px' } },
        h('div', { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 } },
          h('h1', {
            style: { margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
          }, t('title')),
          h('button', { type: 'button', style: button, onClick: load }, t('refresh'))),
        h('p', { style: { ...secondary, margin: '8px 0 20px', lineHeight: 1.6 } }, t('subtitle')),
        error !== null
          ? h('p', { style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' } }, `${t('failed')}${error}`)
          : null,
        body,
        addSection))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'folder-grant: dictionaries')
        const t = ctx.locale.bind(NS)

        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'folder-grant',
          locale: NS,
        }, Page)), 'folder-grant: page')

        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'folder-grant',
          order: 40,
          locale: NS,
          label: () => t('entry'),
        }, FolderGrantIcon)), 'folder-grant: sidebar entry')
      },
    }
  },
})
