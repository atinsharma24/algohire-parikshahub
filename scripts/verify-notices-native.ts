// Fresh native PostgreSQL only. No containers, broker, real contacts or vendor calls.
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn, spawnSync, type ChildProcess} from 'node:child_process';
import pg from 'pg';

const root = await mkdtemp(join(tmpdir(), 'parikshahub-notice-'));
const port = Number(process.env.NOTICE_TEST_PG_PORT || 56439);
const bin = process.env.PG_BIN ? process.env.PG_BIN + '/' : '';
let postgres: ChildProcess | undefined;
function run(command: string, args: string[], env = process.env) {
  const result = spawnSync(command, args, {stdio: 'inherit', env});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed with status ${result.status}`);
}
try {
  run(bin + 'initdb', ['-D', join(root, 'data'), '--username=notice_test', '--auth=trust', '--no-locale', '--no-instructions']);
  postgres = spawn(bin + 'postgres', ['-D', join(root, 'data'), '-h', '127.0.0.1', '-p', String(port), '-k', ''], {stdio: 'inherit'});
  const database = `postgres://notice_test@127.0.0.1:${port}/postgres`;
  for (let i = 0; i < 100; i++) {
    const client = new pg.Client({connectionString: database});
    try {await client.connect(); await client.end(); break;}
    catch (error) {
      await client.end().catch(() => {});
      if (postgres.exitCode !== null || i === 99) throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  run('node', ['--import', 'tsx', '--test', 'tests/notices.test.ts', 'tests/integration/notices.test.ts'],
    {...process.env, NOTICE_TEST_DATABASE_URL: database});
  console.log(JSON.stringify({noticeCoreTestsPassed: true, retainedDirectory: root, brokerTested: false, httpTested: false}));
} finally {
  if (postgres && postgres.exitCode === null) {
    postgres.kill('SIGTERM');
    await new Promise<void>(resolve => {
      postgres!.once('exit', () => resolve());
      setTimeout(() => {if (postgres!.exitCode === null) postgres!.kill('SIGKILL'); resolve();}, 5000).unref();
    });
  }
}
