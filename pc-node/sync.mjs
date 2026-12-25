// Delta-sync script: pulls latest catalog from GitHub mirror into local power-cut-safe SQLite PC node.
// Safe to run every 5 minutes or on Windows boot via Task Scheduler.
const PC_NODE_URL = (process.env.PC_NODE_URL || 'http://127.0.0.1:8788').replace(/\/+$/, '');
const PC_NODE_KEY = String(process.env.PC_NODE_KEY || '').trim();
const REPO_RAW_BASE =
  process.env.LUMINA_RAW_BASE ||
  'https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main';

const headers = { 'Content-Type': 'application/json' };
if (PC_NODE_KEY) headers['X-Lumina-PC-Key'] = PC_NODE_KEY;

async function syncOnce() {
  const ts = Date.now();
  const [metaRes, catalogRes, vaultRes] = await Promise.all([
    fetch(`${REPO_RAW_BASE}/public/data/meta.json?t=${ts}`).catch(() => null),
    fetch(`${REPO_RAW_BASE}/public/data/catalog.json?t=${ts}`),
    fetch(`${REPO_RAW_BASE}/src/worker/vault.json?t=${ts}`).catch(() => null),
  ]);

  if (!catalogRes.ok) {
    throw new Error(`Cloud catalog fetch failed: HTTP ${catalogRes.status}`);
  }
  const catalog = await catalogRes.json();
  const meta = metaRes && metaRes.ok ? await metaRes.json() : {
    version: catalog.version,
    streamBaseUrl: catalog.streamBaseUrl,
    heroTitle: catalog.heroTitle,
    heroSlugs: catalog.heroSlugs,
    siteConfig: catalog.siteConfig,
  };
  const vault = vaultRes && vaultRes.ok ? await vaultRes.json() : {};

  const pushRes = await fetch(`${PC_NODE_URL}/sync/push`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      meta: {
        version: meta.version || catalog.version,
        streamBaseUrl: meta.streamBaseUrl,
        heroTitle: meta.heroTitle,
        heroSlugs: meta.heroSlugs,
        siteConfig: meta.siteConfig,
      },
      items: Array.isArray(catalog.items) ? catalog.items : [],
      vault,
    }),
  });

  if (!pushRes.ok) {
    const errText = await pushRes.text().catch(() => '');
    throw new Error(`PC sync push failed (${pushRes.status}): ${errText}`);
  }
  const result = await pushRes.json();
  console.log(`[sync] OK (${result.mode}): ${result.upsertedItems} items, ${result.upsertedVault} vault entries synced.`);
}

syncOnce().catch((err) => {
  console.error('[sync] error:', err?.message || err);
  process.exit(1);
});
