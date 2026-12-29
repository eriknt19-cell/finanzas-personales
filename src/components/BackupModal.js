// iPhone 17 Pro Encrypted Cloud Sync Wizard + 24/7 Autonomous Cloud ISIN Robot + CSV/JSON Center
import { h, useState, useMemo } from '../lib/ui.js';
import {
  exportFullJSONBackup,
  validateJSONBackup,
  exportTransactionsCSV,
  exportInvestmentsCSV,
  parseTransactionsCSV,
  parseInvestmentsCSV,
} from '../importers/backupService.js';
import { buildInvestmentTimeline } from '../domain/investmentEngine.js';
import {
  restoreFullBackup,
  saveTransactionsBulk,
  importExcelBundle,
  saveSetting,
  resetAllData,
  getCurrentFullPayload,
  syncWithCloudNow,
  syncAutomaticIsinNavs,
  isLocalPCServer,
} from '../db/database.js';
import {
  getCloudConfig,
  saveCloudConfig,
  setupOneClickMobileCloud,
  triggerCloudNavWorkflowNow,
  buildConnectionCode,
  parseConnectionCode,
} from '../db/cloudSync.js';

export function BackupView({ state, autoSave, showToast }) {
  const [cloudCfg, setCloudCfg] = useState(() => getCloudConfig());
  const [ghToken, setGhToken] = useState(cloudCfg ? cloudCfg.token : '');
  const [encPassword, setEncPassword] = useState(cloudCfg ? cloudCfg.password : '');
  const [publishing, setPublishing] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [lastPublishedAt, setLastPublishedAt] = useState('');
  const [upgradeTokenInput, setUpgradeTokenInput] = useState('');
  const [runningCloudRobot, setRunningCloudRobot] = useState(false);
  const [pasteCode, setPasteCode] = useState('');
  const [connectingCode, setConnectingCode] = useState(false);

  const [jsonPreview, setJsonPreview] = useState(null);
  const [restoreMode, setRestoreMode] = useState('replace');
  const [confirmReset, setConfirmReset] = useState(false);

  const isOnPC = isLocalPCServer();
  const connectionCode = useMemo(() => buildConnectionCode(cloudCfg), [cloudCfg]);
  const magicLink = useMemo(
    () =>
      cloudCfg && cloudCfg.pagesUrl
        ? `${cloudCfg.pagesUrl}#connect=${encodeURIComponent(connectionCode)}`
        : '',
    [cloudCfg, connectionCode]
  );

  const invTimeline = useMemo(
    () =>
      buildInvestmentTimeline(
        state.funds,
        state.snapshots,
        state.snapshotItems,
        state.annualSummaries
      ).timeline,
    [state.funds, state.snapshots, state.snapshotItems, state.annualSummaries]
  );

  const handlePublishAndActivate = async (e) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const activeToken = ghToken || (cloudCfg && cloudCfg.token) || '';
    const activePass = encPassword || (cloudCfg && cloudCfg.password) || '';
    setPublishing(true);
    setProgressMsg('Iniciando subida a GitHub Pages...');
    try {
      const currentPayload = await getCurrentFullPayload();
      const cfg = await setupOneClickMobileCloud({
        token: activeToken,
        password: activePass,
        currentPayload,
        onProgress: (msg) => setProgressMsg(msg),
      });
      setCloudCfg(cfg);
      setGhToken(cfg.token);
      setEncPassword(cfg.password);
      setUpgradeTokenInput('');
      await syncWithCloudNow({ pushBack: true });
      const timeStr = new Date().toTimeString().slice(0, 8);
      setLastPublishedAt(timeStr);
      showToast(
        cfg.cloudCronActive
          ? '¡App y Robot 24/7 en la nube activados! Espera ~45 s para tu iPhone.'
          : '¡App subida! Añade el permiso workflow abajo si quieres activar el Robot 24/7 con el PC apagado.',
        'good'
      );
    } catch (err) {
      showToast(err.message || 'No se pudo completar la subida.', 'danger');
    } finally {
      setPublishing(false);
    }
  };

  const handleForceRefreshAppUI = async () => {
    try {
      if (cloudCfg) {
        await syncWithCloudNow({ pushBack: true });
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch (_) {
      // Proceed to hard reload
    }
    window.location.replace(`${window.location.pathname}?u=${Date.now()}`);
  };

  const handleConnectWithCode = async (e) => {
    e.preventDefault();
    setConnectingCode(true);
    try {
      const cfg = parseConnectionCode(pasteCode);
      saveCloudConfig(cfg);
      setCloudCfg(cfg);
      setGhToken(cfg.token);
      setEncPassword(cfg.password);
      const ok = await syncWithCloudNow({ pushBack: false });
      if (ok) {
        setPasteCode('');
        await syncAutomaticIsinNavs({ force: true });
        showToast('¡Dispositivo conectado y sincronizado con éxito!', 'good');
      } else {
        showToast('Código guardado, pero revisa tu conexión a internet o contraseña.', 'warn');
      }
    } catch (err) {
      showToast(err.message || 'Código inválido.', 'danger');
    } finally {
      setConnectingCode(false);
    }
  };

  const copyText = async (txt, label) => {
    try {
      await navigator.clipboard.writeText(txt);
      showToast(`${label} copiado al portapapeles.`, 'good');
    } catch (_) {
      showToast('Selecciona el texto y cópialo manualmente.', 'warn');
    }
  };

  const handleExportJSON = async () => {
    const fname = exportFullJSONBackup(state);
    await saveSetting('lastBackupAt', new Date().toISOString());
    showToast(`Archivo exportado (${fname}).`, 'good');
  };

  const handleSelectJSON = async (file) => {
    if (!file) return;
    try {
      const text = await file.text();
      const checked = validateJSONBackup(text);
      setJsonPreview({ fileName: file.name, ...checked });
    } catch (err) {
      showToast(err.message || 'Archivo JSON inválido.', 'danger');
    }
  };

  const handleApplyJSONRestore = async () => {
    if (!jsonPreview) return;
    await restoreFullBackup(jsonPreview.payload, restoreMode);
    setJsonPreview(null);
    showToast('Datos restaurados y sincronizados.', 'good');
  };

  const handleImportTxCSV = async (file) => {
    if (!file) return;
    try {
      const text = await file.text();
      const list = parseTransactionsCSV(text, state.categories);
      if (list.length === 0) {
        showToast('No se encontraron filas válidas en el CSV.', 'warn');
        return;
      }
      await saveTransactionsBulk(list);
      showToast(`Importados ${list.length} movimientos desde CSV.`, 'good');
    } catch (err) {
      showToast(err.message || 'Error al importar CSV de movimientos.', 'danger');
    }
  };

  const handleImportInvCSV = async (file) => {
    if (!file) return;
    try {
      const text = await file.text();
      const bundle = parseInvestmentsCSV(text);
      await importExcelBundle({ ...bundle, replaceExisting: false });
      showToast(`Importados ${bundle.snapshots.length} snapshots desde CSV.`, 'good');
    } catch (err) {
      showToast(err.message || 'Error al importar CSV de inversiones.', 'danger');
    }
  };

  return h(
    'div',
    null,
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', { className: 'page-title' }, 'Sincronización iPhone 17 Pro y Robot ISIN 24/7'),
        h(
          'p',
          { className: 'page-subtitle' },
          'Usa la aplicación desde cualquier lugar con 5G y mantén tus fondos actualizados incluso con el ordenador apagado.'
        )
      ),
      cloudCfg
        ? h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              onClick: async () => {
                const ok = await syncWithCloudNow({ pushBack: true });
                await syncAutomaticIsinNavs({ force: true });
                showToast(
                  ok ? 'Sincronizado con la nube cifrada y precios ISIN verificados.' : 'Sin conexión temporal; se sincronizará al volver.',
                  ok ? 'good' : 'warn'
                );
              },
            },
            '↻ Sincronizar Ahora'
          )
        : null
    ),

    // SECTION 1: IPHONE 17 PRO + ENCRYPTED CLOUD SYNC WIZARD
    h(
      'div',
      {
        className: 'card',
        style: { marginBottom: '18px', borderLeft: '4px solid var(--accent)' },
      },
      !cloudCfg
        ? isOnPC
          ? h(
              'div',
              null,
              h('h3', { className: 'card-title', style: { marginBottom: '4px' } }, '📱 Activar Aplicación en iPhone 17 Pro + Robot ISIN 24/7 (Gratis · AES-256)'),
              h(
                'p',
                { className: 'card-subtitle', style: { marginBottom: '14px' } },
                'Tus datos personales viajan cifrados con tu contraseña, mientras un robot en GitHub recoge los valores liquidativos públicos de tus ISINs de lunes a viernes.'
              ),

              h(
                'div',
                {
                  style: {
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                    gap: '12px',
                    marginBottom: '16px',
                  },
                },
                h(
                  'div',
                  {
                    style: {
                      padding: '12px 14px',
                      borderRadius: '10px',
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-color)',
                    },
                  },
                  h('div', { style: { fontWeight: '700', marginBottom: '4px' } }, 'Paso 1: Cuenta gratuita de GitHub'),
                  h(
                    'div',
                    { style: { fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '10px' } },
                    'Entra en GitHub y regístrate gratis con Google.'
                  ),
                  h(
                    'a',
                    {
                      href: 'https://github.com/signup',
                      target: '_blank',
                      rel: 'noopener noreferrer',
                      className: 'btn btn-sm',
                      style: { textDecoration: 'none' },
                    },
                    '1. Abrir GitHub ↗'
                  )
                ),
                h(
                  'div',
                  {
                    style: {
                      padding: '12px 14px',
                      borderRadius: '10px',
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-color)',
                    },
                  },
                  h('div', { style: { fontWeight: '700', marginBottom: '4px' } }, 'Paso 2: Generar llave con Robot 24/7'),
                  h(
                    'div',
                    { style: { fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '10px' } },
                    'Este botón ya marca repo, gist y workflow. Elige "No expiration", pulsa "Generate token" y copia el código ghp_...'
                  ),
                  h(
                    'a',
                    {
                      href: 'https://github.com/settings/tokens/new?scopes=repo,gist,workflow&description=FinanzasPersonales',
                      target: '_blank',
                      rel: 'noopener noreferrer',
                      className: 'btn btn-sm',
                      style: { textDecoration: 'none' },
                    },
                    '2. Generar llave automática ↗'
                  )
                )
              ),

              h(
                'form',
                { onSubmit: handlePublishAndActivate, className: 'form-grid' },
                h(
                  'div',
                  { className: 'form-row' },
                  h(
                    'div',
                    { className: 'field' },
                    h('label', null, 'Paso 3A: Código de GitHub (ghp_...)'),
                    h('input', {
                      type: 'password',
                      className: 'input num',
                      placeholder: 'ghp_xxxxxxxxxxxxxxxxxxxx',
                      value: ghToken,
                      onChange: (e) => setGhToken(e.target.value),
                      required: true,
                    })
                  ),
                  h(
                    'div',
                    { className: 'field' },
                    h('label', null, 'Paso 3B: Contraseña personal de cifrado'),
                    h('input', {
                      type: 'password',
                      className: 'input',
                      placeholder: 'Mínimo 4 caracteres',
                      value: encPassword,
                      onChange: (e) => setEncPassword(e.target.value),
                      required: true,
                    })
                  )
                ),
                publishing
                  ? h('div', { className: 'alert-box alert-info', style: { marginBottom: 0 } }, `⏳ ${progressMsg}`)
                  : null,
                h(
                  'button',
                  { type: 'submit', className: 'btn btn-primary', disabled: publishing, style: { padding: '11px' } },
                  publishing
                    ? 'Publicando aplicación y robot 24/7...'
                    : '🚀 Activar Nube Cifrada, Robot ISIN 24/7 y Enlace iPhone'
                )
              )
            )
          : h(
              'form',
              { onSubmit: handleConnectWithCode, className: 'form-grid' },
              h('h3', { className: 'card-title' }, '📱 Conectar tu iPhone 17 Pro'),
              h(
                'p',
                { className: 'card-subtitle' },
                'Pega una sola vez el "Código de Conexión (FP1-...)" desde tu ordenador:'
              ),
              h('input', {
                type: 'text',
                className: 'input num',
                placeholder: 'FP1-eyJ0IjoiZ2hwX...',
                value: pasteCode,
                onChange: (e) => setPasteCode(e.target.value),
                required: true,
              }),
              h(
                'button',
                { type: 'submit', className: 'btn btn-primary', disabled: connectingCode, style: { padding: '11px' } },
                connectingCode ? 'Conectando y descifrando...' : '🔓 Conectar y Cargar mis Datos'
              )
            )
        : // CONNECTED STATE
          h(
            'div',
            null,
            h(
              'div',
              { className: 'card-header', style: { marginBottom: '10px' } },
              h(
                'div',
                null,
                h('h3', { className: 'card-title text-good' }, '✓ Sincronización Cifrada iPhone + PC Activada'),
                h(
                  'p',
                  { className: 'card-subtitle' },
                  `Cuenta: ${cloudCfg.username || 'GitHub'} · Cifrado AES-256-GCM · Fusión automática sin pérdida de datos.`
                )
              ),
              h('span', { className: 'badge badge-good num' }, `Sincronizado (${autoSave?.savedAt || 'activo'})`)
            ),

            // 24/7 Autonomous Cloud ISIN Robot Box
            h(
              'div',
              {
                style: {
                  padding: '14px',
                  borderRadius: '10px',
                  background: 'var(--bg-elevated)',
                  border: `1px solid ${cloudCfg.cloudCronActive ? 'var(--good)' : 'var(--border-strong)'}`,
                  marginBottom: '12px',
                },
              },
              h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '6px' } },
                h('strong', null, '🤖 Robot 24/7 de Fondos por ISIN en la Nube (Sin PC ni App abierta)'),
                cloudCfg.cloudCronActive
                  ? h('span', { className: 'badge badge-good' }, '✓ Activo L–V automático')
                  : h('span', { className: 'badge badge-warn' }, 'Requiere activar permiso workflow (15 s)')
              ),
              cloudCfg.cloudCronActive
                ? h(
                    'div',
                    null,
                    h(
                      'p',
                      { style: { margin: '0 0 10px', fontSize: '12.5px', color: 'var(--text-secondary)' } },
                      'Los servidores de GitHub consultan solos de lunes a viernes (08:30 y 21:05) el Valor Liquidativo oficial de tus 3 ISINs aunque tu ordenador y tu iPhone estén apagados. Al abrir la app en cualquier dispositivo, todos los puntos diarios de la curva se completan solos.'
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-sm',
                        disabled: runningCloudRobot,
                        onClick: async () => {
                          setRunningCloudRobot(true);
                          try {
                            await triggerCloudNavWorkflowNow(cloudCfg);
                            showToast('Robot lanzado en GitHub. En ~30 s publicará los últimos precios oficiales.', 'good');
                            setTimeout(() => {
                              syncAutomaticIsinNavs({ force: true });
                            }, 28000);
                          } catch (err) {
                            showToast(err.message || 'No se pudo lanzar el robot.', 'warn');
                          } finally {
                            setRunningCloudRobot(false);
                          }
                        },
                      },
                      runningCloudRobot ? '⏳ Lanzando robot...' : '⚡ Ejecutar robot en la nube ahora'
                    )
                  )
                : isOnPC
                ? h(
                    'div',
                    null,
                    h(
                      'p',
                      { style: { margin: '0 0 10px', fontSize: '12.5px', color: 'var(--text-secondary)' } },
                      'Para que los servidores de GitHub ejecuten solos el robot diario con tu PC apagado, genera en 15 segundos una llave con la casilla "workflow" marcada (este enlace ya la marca sola; no borres la llave anterior para no tener que tocar nada en el iPhone):'
                    ),
                    h(
                      'div',
                      { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' } },
                      h(
                        'a',
                        {
                          href: 'https://github.com/settings/tokens/new?scopes=repo,gist,workflow&description=FinanzasRobot24x7',
                          target: '_blank',
                          rel: 'noopener noreferrer',
                          className: 'btn btn-sm',
                          style: { textDecoration: 'none' },
                        },
                        '1. Abrir llave con permiso Robot 24/7 ↗'
                      ),
                      h('input', {
                        type: 'password',
                        className: 'input num',
                        style: { flex: '1 1 200px', padding: '6px 10px' },
                        placeholder: '2. Pega aquí la nueva llave ghp_...',
                        value: upgradeTokenInput,
                        onChange: (e) => setUpgradeTokenInput(e.target.value),
                      }),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'btn btn-good btn-sm',
                          disabled: publishing || !upgradeTokenInput.trim(),
                          onClick: async () => {
                            const newTok = upgradeTokenInput.trim();
                            setGhToken(newTok);
                            setPublishing(true);
                            setProgressMsg('Instalando Robot 24/7 en GitHub Actions...');
                            try {
                              const currentPayload = await getCurrentFullPayload();
                              const cfg = await setupOneClickMobileCloud({
                                token: newTok,
                                password: cloudCfg.password,
                                currentPayload,
                                onProgress: (msg) => setProgressMsg(msg),
                              });
                              setCloudCfg(cfg);
                              setUpgradeTokenInput('');
                              await syncWithCloudNow({ pushBack: true });
                              setLastPublishedAt(new Date().toTimeString().slice(0, 8));
                              showToast(
                                cfg.cloudCronActive
                                  ? '¡Robot 24/7 activado en los servidores de GitHub!'
                                  : 'Revisa que la casilla "workflow" quedó marcada al generar el código.',
                                cfg.cloudCronActive ? 'good' : 'warn'
                              );
                            } catch (err) {
                              showToast(err.message || 'Error activando el robot.', 'danger');
                            } finally {
                              setPublishing(false);
                            }
                          },
                        },
                        '✓ Activar Robot 24/7'
                      )
                    )
                  )
                : h(
                    'p',
                    { style: { margin: 0, fontSize: '12px', color: 'var(--text-secondary)' } },
                    'Activa el permiso "workflow" una sola vez desde tu PC para dejar el robot corriendo 24/7 en GitHub.'
                  )
            ),

            cloudCfg.pagesUrl
              ? h(
                  'div',
                  {
                    style: {
                      padding: '14px',
                      borderRadius: '10px',
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-color)',
                      marginBottom: '12px',
                    },
                  },
                  h('div', { style: { fontWeight: '700', marginBottom: '8px' } }, 'Enlaces de conexión para tu iPhone 17 Pro:'),
                  h(
                    'div',
                    { className: 'toolbar-group' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-primary btn-sm',
                        onClick: () => copyText(connectionCode, 'Código de Conexión para iPhone'),
                      },
                      '📋 Copiar Código de Conexión'
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-sm',
                        onClick: () => copyText(cloudCfg.pagesUrl, 'Dirección web del iPhone'),
                      },
                      '🔗 Copiar dirección Safari'
                    ),
                    magicLink
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'btn btn-sm',
                            onClick: () => copyText(magicLink, 'Enlace directo con conexión'),
                          },
                          '⚡ Copiar enlace directo 1-clic'
                        )
                      : null
                  )
                )
              : null,

            publishing
              ? h('div', { className: 'alert-box alert-info' }, `⏳ ${progressMsg}`)
              : null,

            lastPublishedAt
              ? h(
                  'div',
                  { className: 'alert-box alert-info' },
                  `✓ Nueva versión publicada a las ${lastPublishedAt}. Espera ~45-60 segundos y usa "🔄 Recargar última interfaz" en tu iPhone (o cierra y reabre la app).`
                )
              : null,

            h(
              'div',
              { className: 'toolbar-group' },
              isOnPC
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-primary btn-sm',
                      disabled: publishing,
                      onClick: handlePublishAndActivate,
                    },
                    publishing ? '⏳ Subiendo mejoras...' : '⬆ Subir nuevas mejoras de la app al iPhone'
                  )
                : null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-sm',
                  onClick: handleForceRefreshAppUI,
                },
                '🔄 Recargar última interfaz en este dispositivo'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm text-danger',
                  onClick: () => {
                    saveCloudConfig(null);
                    setCloudCfg(null);
                    showToast('Sincronización en nube desconectada en este dispositivo.', 'warn');
                  },
                },
                'Desconectar nube'
              )
            )
          )
    ),

    // SECTION 1B (On PC, also allow connecting with an existing FP1 code if re-linking)
    !cloudCfg && isOnPC
      ? h(
          'div',
          { className: 'card', style: { marginBottom: '18px' } },
          h('h4', { style: { margin: '0 0 8px', fontSize: '13.5px' } }, '¿Ya tenías un Código de Conexión (FP1-...)?'),
          h(
            'form',
            { onSubmit: handleConnectWithCode, style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            h('input', {
              type: 'text',
              className: 'input num',
              style: { flex: '1 1 240px' },
              placeholder: 'Pega tu código FP1-...',
              value: pasteCode,
              onChange: (e) => setPasteCode(e.target.value),
            }),
            h('button', { type: 'submit', className: 'btn', disabled: connectingCode }, 'Conectar')
          )
        )
      : null,

    // SECTION 2: LOCAL DISK AUTO-SAVE STATUS
    isOnPC
      ? h(
          'div',
          {
            className: 'card',
            style: { marginBottom: '18px', borderLeft: '4px solid var(--good)' },
          },
          h('h3', { className: 'card-title', style: { marginBottom: '4px' } }, '✓ Copia Automática en el Disco Duro de tu PC'),
          h(
            'div',
            { style: { fontSize: '13px', color: 'var(--text-secondary)', lineHeight: '1.6' } },
            h('div', null, '• Archivo local en tiempo real: ', h('strong', null, 'FinanzasPersonales/data/finanzas-datos.json')),
            h('div', null, '• Todo lo que apuntes desde tu iPhone 17 Pro o lo que recoja el Robot ISIN 24/7 se guarda aquí automáticamente.')
          )
        )
      : null,

    // SECTION 3: CSV & JSON EXPORT / IMPORT
    h(
      'div',
      { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '18px', marginBottom: '18px' } },
      h(
        'div',
        { className: 'card' },
        h('h3', { className: 'card-title', style: { marginBottom: '4px' } }, 'Exportar / Importar Movimientos (.CSV)'),
        h('p', { className: 'card-subtitle', style: { marginBottom: '14px' } }, `${state.transactions.length} movimientos actuales.`),
        h(
          'div',
          { className: 'toolbar-group' },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-sm',
              onClick: () => {
                const f = exportTransactionsCSV(state.transactions, state.categories);
                showToast(`CSV exportado (${f}).`, 'good');
              },
            },
            '⬇ Exportar CSV'
          ),
          h(
            'label',
            { className: 'btn btn-sm', style: { cursor: 'pointer' } },
            '⬆ Importar CSV',
            h('input', {
              type: 'file',
              accept: '.csv,text/csv',
              style: { display: 'none' },
              onChange: (e) => handleImportTxCSV(e.target.files && e.target.files[0]),
            })
          )
        )
      ),
      h(
        'div',
        { className: 'card' },
        h('h3', { className: 'card-title', style: { marginBottom: '4px' } }, 'Exportar / Importar Inversiones (.CSV / .JSON)'),
        h('p', { className: 'card-subtitle', style: { marginBottom: '14px' } }, `${invTimeline.length} fotos de cartera actuales.`),
        h(
          'div',
          { className: 'toolbar-group' },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-sm',
              onClick: () => {
                const f = exportInvestmentsCSV(invTimeline);
                showToast(`CSV exportado (${f}).`, 'good');
              },
            },
            '⬇ Inversiones CSV'
          ),
          h('button', { type: 'button', className: 'btn btn-sm', onClick: handleExportJSON }, '⬇ Copia JSON'),
          h(
            'label',
            { className: 'btn btn-sm', style: { cursor: 'pointer' } },
            '⬆ Cargar JSON',
            h('input', {
              type: 'file',
              accept: '.json,application/json',
              style: { display: 'none' },
              onChange: (e) => handleSelectJSON(e.target.files && e.target.files[0]),
            })
          )
        ),
        jsonPreview
          ? h(
              'div',
              { style: { marginTop: '12px', padding: '10px', borderRadius: '8px', background: 'var(--bg-elevated)' } },
              h('div', { style: { fontSize: '12px', marginBottom: '8px' } }, `${jsonPreview.fileName}: ${jsonPreview.stats.transactions} movs, ${jsonPreview.stats.snapshots} fotos`),
              h(
                'div',
                { className: 'toolbar-group' },
                h('button', { type: 'button', className: 'btn btn-good btn-sm', onClick: handleApplyJSONRestore }, 'Confirmar'),
                h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => setJsonPreview(null) }, 'Cancelar')
              )
            )
          : null
      )
    ),

    // Danger Zone Reset
    h(
      'div',
      { className: 'card', style: { borderColor: 'rgba(220, 38, 38, 0.3)' } },
      h('h3', { className: 'card-title text-danger', style: { marginBottom: '4px' } }, 'Zona de Mantenimiento'),
      h('p', { className: 'card-subtitle', style: { marginBottom: '12px' } }, 'Reinicia la base de datos local.'),
      !confirmReset
        ? h('button', { type: 'button', className: 'btn btn-danger btn-sm', onClick: () => setConfirmReset(true) }, 'Vaciar todos los datos')
        : h(
            'div',
            { className: 'toolbar-group' },
            h('span', { style: { fontWeight: '600', color: 'var(--danger)' } }, '¿Seguro que deseas borrar los registros?'),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-danger btn-sm',
                onClick: async () => {
                  await resetAllData();
                  setConfirmReset(false);
                  showToast('Datos reiniciados.', 'good');
                },
              },
              'Sí, borrar todo'
            ),
            h('button', { type: 'button', className: 'btn btn-sm', onClick: () => setConfirmReset(false) }, 'Cancelar')
          )
    )
  );
}
