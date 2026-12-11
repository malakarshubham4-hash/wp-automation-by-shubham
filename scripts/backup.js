const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const env = require('../src/config/env');

async function copyDirSafe(src, dest) {
  if (!fs.existsSync(src)) return 0;
  await fsp.mkdir(dest, { recursive: true });
  let count = 0;
  const entries = await fsp.readdir(src, { withFileTypes: true });
  for (const e of entries) {
    const srcPath = path.join(src, e.name);
    const destPath = path.join(dest, e.name);
    if (e.isDirectory()) {
      count += await copyDirSafe(srcPath, destPath);
    } else if (e.isFile()) {
      await fsp.copyFile(srcPath, destPath);
      count++;
    }
  }
  return count;
}

async function runBackup(options = {}) {
  const dataDir = path.resolve(options.dataDir || env.DATA_DIR);
  const backupRoot = path.resolve(options.backupDir || path.join(dataDir, 'backups'));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshotDir = path.join(backupRoot, `snapshot-${stamp}`);
  await fsp.mkdir(snapshotDir, { recursive: true });

  const targets = ['auth', 'pgdata', 'uploads'];
  const summary = { snapshotDir, createdAt: new Date().toISOString(), filesCopied: 0, sections: {} };
  for (const t of targets) {
    const copied = await copyDirSafe(path.join(dataDir, t), path.join(snapshotDir, t));
    summary.sections[t] = copied;
    summary.filesCopied += copied;
  }

  await fsp.writeFile(path.join(snapshotDir, 'manifest.json'), JSON.stringify(summary, null, 2));

  // Retention: keep newest N snapshots (default 14)
  const keep = Number(options.keep || process.env.BACKUP_RETENTION_COUNT || 14);
  if (fs.existsSync(backupRoot)) {
    const dirs = (await fsp.readdir(backupRoot))
      .filter(n => n.startsWith('snapshot-'))
      .sort()
      .reverse();
    for (const stale of dirs.slice(keep)) {
      await fsp.rm(path.join(backupRoot, stale), { recursive: true, force: true });
    }
  }

  return summary;
}

if (require.main === module) {
  runBackup()
    .then(res => {
      console.log('BOT MAHARAJ Backup OK:', JSON.stringify(res));
      process.exit(0);
    })
    .catch(err => {
      console.error('Backup failed:', err.message);
      process.exit(1);
    });
}

module.exports = { runBackup, copyDirSafe };
