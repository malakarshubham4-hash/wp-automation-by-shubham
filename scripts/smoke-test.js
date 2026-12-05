const fs = require('fs');
const required = [
  'src/server.js',
  'src/db/client.js',
  'src/db/migrations.js',
  'src/whatsapp/manager.js',
  'src/automation/engine.js',
  'src/automation/dental.js',
  'src/automation/restaurant.js',
  'public/index.html',
  'public/app.js',
  'public/styles.css',
  'public/docs.html',
  'ops/nginx.conf',
  'ops/ecosystem.config.js',
  'ops/bot-maharaj.service',
  'ops/backup.sh',
  'README.md',
  'package.json'
];
for (const f of required) {
  if (!fs.existsSync(f)) throw new Error(`Missing ${f}`);
}
console.log('Smoke test OK');
