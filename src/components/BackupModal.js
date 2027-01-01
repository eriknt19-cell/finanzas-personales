// Pestaña Secundaria: iPhone 17 Pro Encrypted Cloud Sync + Robot ISIN 24/7 + Copia CSV/JSON
// Limpieza visual, indicadores discretos y zona destructiva aislada al final con confirmación explícita ("BORRAR").
import { h, useState, useMemo } from '../lib/ui.js';
import {
  exportFullJSONBackup,
  validateJSONBackup,
  exportTransactionsCSV,
  exportInvestmentsCSV,
  exportDailyFundsExcel,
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

  // Isolated explicit destructive confirmation state
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetConfirmWord, setResetConfirmWord] = useState('');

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

  const isResetUnlocked = resetConfirmWord.trim().toUpperCase() === 'BORRAR';

  return h(
    'div',
    null,
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', { className: 'page-title' }, 'iPhone, Sincronización y Datos'),
        h(
          'p',
          { className: 'page-subtitle' },
          'Sincronización cifrada AES-256-GCM, Robot ISIN 24/7 en la nube y copias CSV / JSON.'
        )
      ),
      cloudCfg
        ? h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              onClick: async () => {
                const ok = await syncWithCloudNow({ pushBack: true });
                await syncAutomaticIsinNavs({ force: true });
                showToast(
                  ok
                    ? 'Sincronizado con la nube cifrada y precios ISIN verificados.'
                    : 'Sin conexión temporal; se sincronizará al volver.',
                  ok ? 'good' : 'warn'
                );
              },
            },
            '↻ Sincronizar ahora'
          )
        : null
    ),

    // SECTION 1: IPHONE 17 PRO + ENCRYPTED CLOUD SYNC WIZARD
    h(
      'div',
      { className: 'card', style: { marginBottom: '20px' } },
      !cloudCfg
        ? isOnPC
          ? h(
              'div',
              null,
              h('h3', { className: 'card-title', style: { marginBottom: '4px' } }, 'Activar sincronización en iPhone + Robot ISIN 24/7 (AES-256)'),
              h(
                'p',
                { className: 'card-subtitle', style: { marginBottom: '16px' } },
                'Tus datos personales viajan cifrados con tu contraseña, mientras un flujo en GitHub recoge los valores liquidativos públicos de tus ISINs de lunes a viernes.'
              ),

              h(
                'div',
                {
                  style: {
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                    gap: '14px',
                    marginBottom: '16px',
                  },
                },
                h(
                  'div',
                  {
                    style: {
                      padding: '14px 16px',
                      borderRadius: '10px',
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-color)',
                    },
                  },
                  h('div', { style: { fontWeight: '600', marginBottom: '4px' } }, 'Paso 1 · Cuenta gratuita de GitHub'),
                  h(
                    'div',
                    { style: { fontSize: '12.5px', color: 'var(--text-secondary)', marginBottom: '10px' } },
                    'Entra en GitHub y regístrate gratis si aún no tienes cuenta.'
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
                      padding: '14px 16px',
                      borderRadius: '10px',
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-color)',
                    },
                  },
                  h('div', { style: { fontWeight: '600', marginBottom: '4px' } }, 'Paso 2 · Generar llave con Robot 24/7'),
                  h(
                    'div',
                    { style: { fontSize: '12.5px', color: 'var(--text-secondary)', marginBottom: '10px' } },
                    'Marca repo, gist y workflow. Elige "No expiration", pulsa "Generate token" y copia ghp_...'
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
                    h('label', null, 'Código de GitHub (ghp_...)'),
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
                    h('label', null, 'Contraseña personal de cifrado'),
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
                  ? h('div', { className: 'alert-box alert-info', style: { marginBottom: 0 } }, `Publicando: ${progressMsg}`)
                  : null,
                h(
                  'button',
                  { type: 'submit', className: 'btn btn-primary', disabled: publishing, style: { padding: '10px 14px' } },
                  publishing
                    ? 'Publicando aplicación...'
                    : 'Activar nube cifrada y Robot ISIN 24/7'
                )
              )
            )
          : h(
              'form',
              { onSubmit: handleConnectWithCode, className: 'form-grid' },
              h('h3', { className: 'card-title' }, 'Conectar tu iPhone'),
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
                { type: 'submit', className: 'btn btn-primary', disabled: connectingCode, style: { padding: '10px 14px' } },
                connectingCode ? 'Conectando y descifrando...' : 'Conectar y cargar mis datos'
              )
            )
        : // CONNECTED STATE
          h(
            'div',
            null,
            h(
              'div',
              { className: 'card-header', style: { marginBottom: '14px' } },
              h(
                'div',
                null,
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
                  h('span', { className: 'status-dot' }),
                  h('h3', { className: 'card-title' }, 'Sincronización cifrada iPhone + PC activa')
                ),
                h(
                  'p',
                  { className: 'card-subtitle' },
                  `Cuenta: ${cloudCfg.username || 'GitHub'} · AES-256-GCM · Fusión automática sin pérdida de datos.`
                )
              ),
              h(
                'span',
                { className: 'num text-muted', style: { fontSize: '12px' } },
                autoSave?.savedAt ? `Guardado ${autoSave.savedAt}` : 'Sincronizado'
              )
            ),

            // 24/7 Autonomous Cloud ISIN Robot Box
            h(
              'div',
              {
                style: {
                  padding: '14px 16px',
                  borderRadius: '10px',
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-color)',
                  marginBottom: '14px',
                },
              },
              h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '6px' } },
                h(
                  'div',
                  { style: { display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: '600' } },
                  h('span', { className: `status-dot ${cloudCfg.cloudCronActive ? '' : 'warn'}` }),
                  'Robot 24/7 de Fondos por ISIN en la Nube'
                ),
                h(
                  'span',
                  {
                    className: cloudCfg.cloudCronActive ? 'text-good' : 'text-warn',
                    style: { fontSize: '12px', fontWeight: '600' },
                  },
                  cloudCfg.cloudCronActive ? 'Activo L–V automático' : 'Requiere permiso workflow'
                )
              ),
              cloudCfg.cloudCronActive
                ? h(
                    'div',
                    null,
                    h(
                      'p',
                      { style: { margin: '0 0 10px', fontSize: '12.5px', color: 'var(--text-secondary)' } },
                      'GitHub consulta de lunes a viernes (08:30 y 21:05) el Valor Liquidativo oficial de tus 3 ISINs aunque tu PC e iPhone estén apagados.'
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
                      runningCloudRobot ? 'Lanzando robot...' : 'Ejecutar robot en la nube ahora'
                    )
                  )
                : isOnPC
                ? h(
                    'div',
                    null,
                    h(
                      'p',
                      { style: { margin: '0 0 10px', fontSize: '12.5px', color: 'var(--text-secondary)' } },
                      'Genera una llave con la casilla "workflow" marcada para que GitHub ejecute el robot diario con tu PC apagado:'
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
                        '1. Abrir llave Robot 24/7 ↗'
                      ),
                      h('input', {
                        type: 'password',
                        className: 'input num',
                        style: { flex: '1 1 200px', padding: '6px 10px' },
                        placeholder: '2. Pega la nueva llave ghp_...',
                        value: upgradeTokenInput,
                        onChange: (e) => setUpgradeTokenInput(e.target.value),
                      }),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'btn btn-primary btn-sm',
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
                        'Activar Robot 24/7'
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
                      padding: '14px 16px',
                      borderRadius: '10px',
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-color)',
                      marginBottom: '14px',
                    },
                  },
                  h('div', { style: { fontWeight: '600', fontSize: '13px', marginBottom: '8px' } }, 'Enlaces de conexión para tu iPhone:'),
                  h(
                    'div',
                    { className: 'toolbar-group' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-sm',
                        onClick: () => copyText(connectionCode, 'Código de Conexión para iPhone'),
                      },
                      'Copiar código de conexión'
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-sm',
                        onClick: () => copyText(cloudCfg.pagesUrl, 'Dirección web del iPhone'),
                      },
                      'Copiar URL Safari'
                    ),
                    magicLink
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'btn btn-sm',
                            onClick: () => copyText(magicLink, 'Enlace directo con conexión'),
                          },
                          'Copiar enlace directo 1-clic'
                        )
                      : null
                  )
                )
              : null,

            publishing
              ? h('div', { className: 'alert-box alert-info' }, `Publicando: ${progressMsg}`)
              : null,

            lastPublishedAt
              ? h(
                  'div',
                  { className: 'alert-box alert-info num' },
                  `✓ Versión publicada a las ${lastPublishedAt}. Espera ~45-60 s y pulsa "Recargar última interfaz" en tu iPhone.`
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
                    publishing ? 'Subiendo mejoras...' : '⬆ Subir mejoras de la app al iPhone'
                  )
                : null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-sm',
                  onClick: handleForceRefreshAppUI,
                },
                '↻ Recargar última interfaz'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm text-muted',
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

    // SECTION 1B: Connect with existing FP1 code on PC
    !cloudCfg && isOnPC
      ? h(
          'div',
          { className: 'card', style: { marginBottom: '20px' } },
          h('h4', { style: { margin: '0 0 8px', fontSize: '13.5px' } }, '¿Ya tienes un Código de Conexión (FP1-...)?'),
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
            h('button', { type: 'submit', className: 'btn btn-sm', disabled: connectingCode }, 'Conectar')
          )
        )
      : null,

    // SECTION 2: LOCAL DISK AUTO-SAVE STATUS
    isOnPC
      ? h(
          'div',
          { className: 'card', style: { marginBottom: '20px' } },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' } },
            h('span', { className: 'status-dot' }),
            h('h3', { className: 'card-title' }, 'Persistencia local automática en tu PC')
          ),
          h(
            'div',
            { style: { fontSize: '12.5px', color: 'var(--text-secondary)', lineHeight: '1.6' } },
            h('div', null, 'Archivo local en tiempo real: ', h('strong', { className: 'num' }, 'FinanzasPersonales/data/finanzas-datos.json')),
            h('div', null, 'Todo lo que registres desde tu móvil o capture el Robot ISIN 24/7 se respalda aquí automáticamente.')
          )
        )
      : null,

    // SECTION 3: CSV & JSON EXPORT / IMPORT
    h(
      'div',
      { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '18px', marginBottom: '12px' } },
      h(
        'div',
        { className: 'card' },
        h('h3', { className: 'card-title', style: { marginBottom: '4px' } }, 'Movimientos (.CSV)'),
        h('p', { className: 'card-subtitle num', style: { marginBottom: '14px' } }, `${state.transactions.length} movimientos registrados.`),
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
        h('h3', { className: 'card-title', style: { marginBottom: '4px' } }, 'Cartera y Copia Completa (.XLSX / .CSV / .JSON)'),
        h('p', { className: 'card-subtitle num', style: { marginBottom: '14px' } }, `${invTimeline.length} sesiones de precios diarios registradas.`),
        h(
          'div',
          { className: 'toolbar-group' },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              disabled: invTimeline.length === 0,
              onClick: () => {
                try {
                  const f = exportDailyFundsExcel(state.funds, invTimeline);
                  showToast(`Excel de precios diarios descargado (${f}).`, 'good');
                } catch (err) {
                  showToast(err.message || 'No se pudo generar el Excel.', 'danger');
                }
              },
            },
            '⬇ Excel Precios (.xlsx)'
          ),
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
          h(
            'label',
            { className: 'btn btn-sm', style: { cursor: 'pointer' } },
            '⬆ Inversiones CSV',
            h('input', {
              type: 'file',
              accept: '.csv,text/csv',
              style: { display: 'none' },
              onChange: (e) => handleImportInvCSV(e.target.files && e.target.files[0]),
            })
          ),
          h('button', { type: 'button', className: 'btn btn-sm', onClick: handleExportJSON }, '⬇ Copia JSON'),
          h(
            'label',
            { className: 'btn btn-sm', style: { cursor: 'pointer' } },
            '⬆ Restaurar JSON',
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
              {
                style: {
                  marginTop: '14px',
                  padding: '12px',
                  borderRadius: '8px',
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-color)',
                },
              },
              h(
                'div',
                { className: 'num', style: { fontSize: '12px', marginBottom: '10px', fontWeight: '600' } },
                `${jsonPreview.fileName}: ${jsonPreview.stats.transactions} movs · ${jsonPreview.stats.snapshots} sesiones`
              ),
              h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } },
                h(
                  'div',
                  { className: 'segmented' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: restoreMode === 'replace' ? 'active' : '',
                      onClick: () => setRestoreMode('replace'),
                    },
                    'Reemplazar'
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: restoreMode === 'merge' ? 'active' : '',
                      onClick: () => setRestoreMode('merge'),
                    },
                    'Fusionar'
                  )
                ),
                h(
                  'div',
                  { className: 'toolbar-group' },
                  h('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: handleApplyJSONRestore }, 'Restaurar'),
                  h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => setJsonPreview(null) }, 'Cancelar')
                )
              )
            )
          : null
      )
    ),

    // SECTION 4: ISOLATED DESTRUCTIVE ZONE AT THE VERY BOTTOM WITH EXPLICIT "BORRAR" CONFIRMATION
    h(
      'div',
      { className: 'danger-zone-section' },
      h(
        'div',
        {
          className: 'card',
          style: { borderColor: 'rgba(244, 63, 94, 0.24)' },
        },
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px' } },
          h(
            'div',
            null,
            h('h3', { className: 'card-title text-danger', style: { marginBottom: '2px' } }, 'Vaciar datos locales'),
            h(
              'p',
              { className: 'card-subtitle' },
              'Acción destructiva: elimina movimientos, fondos y cierres guardados en este dispositivo.'
            )
          ),
          !confirmResetOpen
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-danger btn-sm',
                  onClick: () => {
                    setConfirmResetOpen(true);
                    setResetConfirmWord('');
                  },
                },
                'Vaciar datos...'
              )
            : null
        ),
        confirmResetOpen
          ? h(
              'div',
              {
                style: {
                  marginTop: '14px',
                  padding: '12px 14px',
                  borderRadius: '8px',
                  background: 'var(--bg-elevated)',
                  border: '1px solid rgba(244, 63, 94, 0.28)',
                },
              },
              h(
                'div',
                { style: { fontSize: '12.5px', color: 'var(--text-secondary)', marginBottom: '10px' } },
                'Para confirmar el borrado completo, escribe ',
                h('strong', { className: 'text-danger num' }, 'BORRAR'),
                ' en el campo inferior:'
              ),
              h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' } },
                h('input', {
                  type: 'text',
                  className: 'input num',
                  style: { width: '160px', padding: '6px 10px' },
                  placeholder: 'Escribe BORRAR',
                  value: resetConfirmWord,
                  onChange: (e) => setResetConfirmWord(e.target.value),
                }),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-danger btn-sm',
                    disabled: !isResetUnlocked,
                    onClick: async () => {
                      if (!isResetUnlocked) return;
                      await resetAllData();
                      setConfirmResetOpen(false);
                      setResetConfirmWord('');
                      showToast('Datos locales reiniciados.', 'good');
                    },
                  },
                  'Confirmar borrado definitivo'
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-ghost btn-sm',
                    onClick: () => {
                      setConfirmResetOpen(false);
                      setResetConfirmWord('');
                    },
                  },
                  'Cancelar'
                )
              )
            )
          : null
      )
    )
  );
}
