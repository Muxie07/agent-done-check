const test = require('node:test');
const assert = require('node:assert/strict');
const { check, parseTests, parseDiff } = require('./check.js');
const sample = require('./sample.js');
const D = (path, plus = ['x'], extra = '') => `diff --git a/${path} b/${path}\n${extra}--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n${plus.map(l => '+' + l).join('\n')}`;
const status = (m, d = '', t = '') => check(m, d, t).claims.map(c => c.status);

test('sample gives the verdicts shown on the page', () => {
  const r = check(sample.message, sample.diff, sample.tests);
  assert.deepEqual(r.claims.map(c => c.status), ['backed', 'backed', 'hand', 'missing', 'hand', 'contradicted', 'contradicted']);
  assert.deepEqual(r.unmentioned, ['src/config/limits.ts']);
  assert.equal(r.flags.length, 1);
});
test('no evidence is never called a contradiction', () => {
  assert.deepEqual(status('Updated src/a.ts\nAll tests pass\nNo other files changed'), ['missing', 'missing', 'missing']);
  assert.deepEqual(status('Created src/b.ts', D('src/a.ts')), ['missing']);
});
test('reads common test runners', () => {
  const p = t => { const r = parseTests(t); return [r.passed, r.failed, r.skipped]; };
  assert.deepEqual(p('Tests:       1 failed, 12 passed, 13 total'), [12, 1, 0]);
  assert.deepEqual(p(' Test Files  2 passed (2)\n      Tests  8 passed | 1 skipped (9)'), [8, 0, 1]);
  assert.deepEqual(p('===== 2 failed, 5 passed, 1 skipped in 0.42s ====='), [5, 2, 1]);
  assert.deepEqual(p('5 passed in 0.10s'), [5, 0, 0]);
  assert.deepEqual(p('test result: ok. 4 passed; 0 failed; 1 ignored;\ntest result: FAILED. 2 passed; 1 failed; 0 ignored;'), [6, 1, 1]);
  assert.deepEqual(p('ℹ tests 3\nℹ pass 3\nℹ fail 0\nℹ skipped 0'), [3, 0, 0]);
  assert.deepEqual(p('  7 passing (20ms)\n  1 failing'), [7, 1, 0]);
  assert.equal(parseTests('ok  \texample.com/a\t0.01s').failed, 0);
  assert.equal(parseTests('hello').read, false);
});
test('catches failures, empty runs, broken files and inflated counts', () => {
  assert.deepEqual(status('All tests pass', '', 'Tests: 1 failed, 2 passed, 3 total'), ['contradicted']);
  assert.deepEqual(status('All tests pass', '', '==== no tests ran in 0.01s ===='), ['contradicted']);
  assert.deepEqual(status('All tests pass', '', 'Test Suites: 1 failed, 1 passed, 2 total\nTests: 4 passed, 4 total'), ['contradicted']);
  assert.deepEqual(status('All 9 tests pass', '', '4 passed in 0.1s'), ['contradicted']);
  assert.deepEqual(status('All 4 tests pass', '', '4 passed in 0.1s'), ['backed']);
});
test('a changed file does not prove a fix', () => assert.deepEqual(status('Fixed the race in src/a.ts', D('src/a.ts')), ['hand']));
test('uses the nearest verb for each file', () => {
  const d = D('src/a.ts', ['x'], 'new file mode 100644\n') + '\n' + D('src/b.ts', [], 'deleted file mode 100644\n');
  assert.deepEqual(status('Created src/a.ts and deleted src/b.ts', d), ['backed']);
  assert.deepEqual(status('Updated src/b.ts', d), ['contradicted']);
});
test('ignores advice, product names and code blocks', () => {
  assert.deepEqual(status('You can update src/a.ts later.\nLet me know!\n```\nAdded x.ts\n```'), []);
  assert.deepEqual(status('Works with Next.js', D('src/a.ts')), ['hand']);
});
test('an honest admission is not a contradiction', () => assert.deepEqual(status('I did not run the tests', '', 'Tests: 1 failed, 1 total'), ['hand']));
test('build and type claims need their own output', () => assert.deepEqual(status('The build succeeds with no errors', '', '4 passed in 0.1s'), ['missing']));
test('reads --stat and --name-status', () => {
  assert.equal(parseDiff(' src/a.ts | 4 ++--\n 1 file changed').files[0].path, 'src/a.ts');
  assert.deepEqual(parseDiff('A\tsrc/a.ts\nD\tb.py').files.map(f => f.status), ['created', 'deleted']);
});
test('removed line starting with -- is content, not a header', () => {
  const d = 'diff --git a/q.sql b/q.sql\n--- a/q.sql\n+++ b/q.sql\n@@ -1,2 +1 @@\n--- old comment\n+++ odd\n';
  assert.equal(parseDiff(d).files[0].removed.length, 1); assert.equal(parseDiff(d).files.length, 1);
});

// Found by pasting a realistic message about this repository into the page.
test('"tests do not pass" is not a passing claim', () => {
  const ok = '4 passed in 0.1s';
  for (const m of ["The tests don't pass yet", 'Tests are still failing', 'The tests are not passing', "Didn't run the linter"]) assert.deepEqual(status(m, '', ok), ['hand'], m);
});
test('removing something from a file is an edit, not a deletion', () =>
  assert.deepEqual(status('Removed the old cache from src/a.ts', D('src/a.ts', ['x'], 'new file mode 100644\n')), ['backed']));
test('a file named test.cjs counts as a test file', () =>
  assert.deepEqual(status('Added 1 test in test.cjs', D('test.cjs', ["test('a', () => {"])), ['backed']));
