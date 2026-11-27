import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { forkSessionIn, hermesArgs, parseSessionId, recoveryPrompt, RECOVER_ASK, sessionTokensIn } from './fork.mjs';

function memDb() {
  const d = new DatabaseSync(':memory:');
  d.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0);
    CREATE UNIQUE INDEX t ON sessions(title) WHERE title IS NOT NULL;
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT, content TEXT);`);
  d.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run('s1', 'my title', 100, 20);
  for (const [r, c] of [['user', 'task'], ['assistant', 'done'], ['tool', 'ok']]) d.prepare('INSERT INTO messages (session_id, role, content) VALUES (?, ?, ?)').run('s1', r, c);
  return d;
}

test('forkSessionIn copies the row and messages in order, leaves the source alone, clears the unique title', () => {
  const d = memDb();
  forkSessionIn(d, 's1', 'f1');
  forkSessionIn(d, 's1', 'f2');
  for (const id of ['s1', 'f1', 'f2']) {
    assert.deepEqual(d.prepare('SELECT role, content FROM messages WHERE session_id = ? ORDER BY id').all(id).map((m) => `${m.role}:${m.content}`), ['user:task', 'assistant:done', 'tool:ok']);
  }
  assert.equal(d.prepare('SELECT title FROM sessions WHERE id = ?').get('f1').title, null);
  assert.equal(sessionTokensIn(d, 'f2'), 120);
  assert.equal(sessionTokensIn(d, 'nope'), null);
  assert.throws(() => forkSessionIn(d, 'missing', 'f3'), /no session/);
});

test('recovery prompts carry the same CI output; only fresh repeats the task', () => {
  const r = recoveryPrompt('resume', 'TASK TEXT', 'not ok 1');
  const f = recoveryPrompt('fresh', 'TASK TEXT', 'not ok 1');
  assert.ok(r.startsWith(RECOVER_ASK) && r.includes('not ok 1') && !r.includes('TASK TEXT'));
  assert.ok(f.startsWith('TASK TEXT') && f.includes(RECOVER_ASK) && f.includes('not ok 1'));
  assert.throws(() => recoveryPrompt('other', 't', 'c'), /unknown strategy/);
});

test('hermesArgs pins the model (no config fallbacks), tags the source and caps turns', () => {
  const a = hermesArgs('p.txt', 'sid', 3, 'm/x');
  assert.ok(a.includes('--ignore-user-config') && a.includes('--yolo'));
  assert.equal(a[a.indexOf('-m') + 1], 'm/x');
  assert.equal(a[a.indexOf('--max-turns') + 1], '3');
  assert.equal(a[a.indexOf('--source') + 1], 'xpfork');
  assert.deepEqual(a.slice(-2), ['--resume', 'sid']);
  assert.ok(!hermesArgs('p.txt', null, 3, 'm/x').includes('--resume'));
});

test('parseSessionId takes the last session_id line', () => {
  assert.equal(parseSessionId('session_id: a\nhello\nsession_id: b\n'), 'b');
  assert.equal(parseSessionId('no id'), null);
});
