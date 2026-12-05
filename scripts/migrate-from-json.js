const db = require('../src/db/client');
const { migrateFromJson } = require('../src/db/migrate-json');

(async () => {
  try {
    const customPath = process.argv[2] || '';
    const res = await migrateFromJson({ jsonPath: customPath, businessId: 'default' });
    console.log(JSON.stringify(res, null, 2));
    await db.closeDb();
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  }
})();
