const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const env = require('../src/config/env');
const { copyDirSafe } = require('./backup');

async function runRestore({ snapshotDir, dataDir } = {}) {
  const targetData = path.resolve(dataDir || env.DATA_DIR);
  const src = path.resolve(snapshotDir || '');
  if (!snapshotDir || !fs.existsSync(path.join(src, 'manifest.json'))) {
    throw new Error('Valid snapshotDir containing manifest.json is required');
  }

  let restoredFiles = 0;
  for (const section of ['auth', 'pgdata', 'uploads']) {
    const srcSub = path.join(src, section);
    if (!fs.existsSync(srcSub)) continue;
    const destSub = path.join(targetData, section);
    await fsp.rm(destSub, { recursive: true, force: true });
    restoredFiles += await copyDirSafe(srcSub, destSub);
  }

  return { ok: true, snapshotDir: src, dataDir: targetData, restoredFiles };
}

if (require.main === module) {
  const snapshotArg = process.argv[2];
  runRestore({ snapshotDir: snapshotArg })
    .then(res => {
      console.log('BOT MAHARAJ Restore OK:', JSON.stringify(res));
      process.exit(0);
    })
    .catch(err => {
      console.error('Restore failed:', err.message);
      process.exit(1);
    });
}

module.exports = { runRestore };
