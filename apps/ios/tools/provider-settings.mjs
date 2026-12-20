/** Show installed device routes in the existing Settings > Models directory. */
export function patchProviderSettings(rewrite, replace) {
  rewrite('dsh-llm-pi-ai/lib/index.js', src => {
    // A provider-wide badge would be misleading for a mix of native and custom
    // models. Validate all descriptors, then check the provider's auth once.
    const anchor = '\tproviderInfo(provider) {'
    return "import { iosDeviceRoute, iosDeviceStatus } from './device-models.mjs'\n" + replace(src, anchor, `
    async iosSettingsStatus(provider) {
      const snapshot = this.current();
      const profile = this.profileOf(snapshot, provider);
      const models = snapshot.models.getModels(provider);
      if (!models.length) return;
      const installed = catalogModels(provider);
      const route = iosDeviceRoute(profile, models[0], () => installed);
      if (!route || !models.every(model => iosDeviceRoute(profile, model, () => installed, [route]))) return;
      const device = await deviceLogin(profile, models[0], snapshot.models, undefined, undefined,
        catalogModels, this.config.auth?.credentials);
      if (device) return iosDeviceStatus(provider);
    }
` + anchor)
  })

  // Like remoteDiscoverModels, wrap the remote read only. The synchronous
  // local directory and the composer's model catalog never wait for a CLI.
  rewrite('dsh-llm/lib/typert.host.js', src => {
    const anchor = "'llm/listConfigurableProviders': {"
    return replace(src, anchor, anchor + "\n      implementation: 'iosRemoteProviders',")
  })
  rewrite('dsh-llm/lib/index.js', src => {
    const anchor = 'listConfigurableProviders() {'
    return replace(src, anchor, `async iosRemoteProviders() {
      const entries = this.listConfigurableProviders();
      await Promise.all(entries.map(async entry => {
        const { provider, nativeAuth } = entry;
        if (!nativeAuth || (provider !== 'anthropic' && provider !== 'openai-codex')) return;
        try {
          const adapter = this.adapters.get(provider)?.adapter;
          const status = await adapter?.iosSettingsStatus?.(provider);
          if (typeof status === 'boolean') nativeAuth.iosSignedIn = status;
        } catch {
          // An unavailable check must not hide models or disclose diagnostics.
        }
      }));
      return entries;
    }
    ` + anchor)
  })

  rewrite('dsh-client-ui-settings-models/lib/client.js', src => {
    // Add the missing opposite of accountSignedIn to each locale dictionary.
    const states = {
      'Signed in': 'Signed out', '已登录': '未登录', 'ログイン済み': '未ログイン', 'Iniciado sesión': 'Sesión cerrada',
      'Connecté': 'Déconnecté', 'Angemeldet': 'Abgemeldet', 'Вошёл в систему': 'Вход не выполнен', 'Conectado': 'Desconectado',
    }
    for (const [signedIn, signedOut] of Object.entries(states)) {
      const field = (signedIn === 'ログイン済み' ? '"accountSignedIn"' : 'accountSignedIn') + ':`' + signedIn + '`'
      src = replace(src, field, field + ',iosSignedOut:`' + signedOut + '`')
    }
    // Keep the directory's existing join, editor target and removal policy.
    // The built-ins may be registered only in memory by iosProfiles.
    const configured = 'entry.settingsPath.length===0||this.schema.getPath(namespace.value,entry.settingsPath)!==void 0'
    src = replace(src, configured, configured +
      '||entry.active&&entry.settingsNs===PI_AI_ADAPTER_NS&&[`anthropic`,`openai-codex`].includes(entry.provider)')
    const account = 'if(rows.some(row=>row.entry.provider===`deepseek-account`)){const catalog=await this.ctx.remote.models.catalog();'
      + 'for(const row of rows)if(row.entry.provider===`deepseek-account`)row.accountAvailable=catalog.ok&&catalog.value.groups.some(group=>group.id===`deepseek-account`&&group.models.length>0)}'
    src = replace(src, account, `{
      const catalog=await this.ctx.remote.models.catalog();
      const groups=new Map(catalog.ok?catalog.value.groups.map(group=>[group.id,group]):[]);
      for(const row of rows){
        const group=groups.get(row.entry.provider);
        if(row.entry.provider==='deepseek-account')row.accountAvailable=!!group?.models.length;
        if(!row.configured)continue;
        const saved=group?undefined:this.schema.getPath(namespaces.get(row.entry.settingsNs).value,row.entry.settingsPath);
        iosSettingsRow(row,group,saved?.models);
      }
    }`)
    const usable = 'function providerUsable(row){'
    src = replace(src, usable, iosSettingsRow.toString() + '\n' + iosSettingsSummary.toString()
      + '\n' + usable + 'if(row.entry.nativeAuth?.iosSignedIn===false)return false;')
    // Avoid advising a signed-in user to supply an environment key. The native
    // editor still supports entering an override and clearing saved keys.
    src = replace(src, 'const keyHint=visibleRefs[0]', 'const keyHint=nativeAuth?.iosSignedIn===true?void 0:visibleRefs[0]')
    // The default intro tells the user they must supply keys for every provider.
    const intro = '(0,react_jsx_runtime.jsx)(`p`,{className:ModelsSection_module_css_default[`intro`],children:t(`intro`)})]}),!state.writable'
    src = replace(src, intro, 'configured.some(row=>row.entry.nativeAuth?.iosSignedIn===true)?null:' + intro)
    const identity = 'children:row.entry.displayName}),open&&row.entry.provider!==row.entry.displayName'
    return replace(src, identity, 'children:row.entry.displayName}),'
      + 'iosSettingsSummary(row,t),open&&row.entry.provider!==row.entry.displayName')
  })
}

// Serialized into the settings bundle. Use only catalog facts and existing UI
// translations. A saved custom display name takes precedence over a default.
function iosSettingsRow(row, group, saved) {
  const { provider, displayName } = row.entry
  const names = new Map([
    ['anthropic', 'Anthropic (Claude)'], ['openai-codex', 'OpenAI Codex'],
    ['deploy', 'Deploy'], ['openuncensored', 'OpenUncensored'],
  ])
  if (names.has(provider) && displayName.toLowerCase() === provider) row.entry.displayName = names.get(provider)
  row.iosCount = group?.models.length ?? (Array.isArray(saved) ? saved.length : undefined)
  if (!group) return
  // The catalog has no release dates. Show a current version in each family
  // by sorting version numbers numerically without changing picker order.
  let family
  if (provider === 'anthropic') family = 'claude-opus-'
  if (provider === 'openai-codex') family = 'gpt-'
  if (family) row.iosModel = group.models.filter(model => model.id.startsWith(family))
    .sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }))[0]?.name
}

function iosSettingsSummary(row, t) {
  const details = []
  if (row.iosCount) details.push(t(row.iosCount === 1 ? 'model' : 'models') + ' (' + row.iosCount + ')')
  if (row.iosModel) details.push(row.iosModel)
  const key = row.credential?.configured || Object.entries(row.credentialChecks ?? {})
    .some(([ref, info]) => ref.endsWith('_API_KEY') && info.configured)
  if (key) details.push(t('credentialConfigured'))
  else if (!row.apiKeyEnv && row.entry.nativeAuth?.iosSignedIn !== undefined) {
    details.push('iOS · ' + t(row.entry.nativeAuth.iosSignedIn ? 'accountSignedIn' : 'iosSignedOut'))
  }
  if (!details.length) return null
  return (0, react_jsx_runtime.jsx)('span', {
    className: ModelsSection_module_css_default.editorRoute,
    style: { order: 1, flexBasis: '100%', overflowWrap: 'anywhere' },
    children: details.join(' · '),
  })
}
