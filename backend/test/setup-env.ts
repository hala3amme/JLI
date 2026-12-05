// CI points these at its own Postgres service; locally they default to the Docker dev database.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://jli:jli_dev_password@localhost:5440/jli_test';
process.env.APP_ENCRYPTION_KEY = 'a'.repeat(64);
process.env.COOKIE_SECURE = 'false';
process.env.STORAGE_DIR = require('path').join(require('os').tmpdir(), `jli-test-storage-${process.pid}`);
