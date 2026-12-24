/* Compares what a coding agent says it did with the diff and the test output.
   Plain rules, no model: the same input always gives the same answer.
   Principle: missing evidence is never reported as a lie. "Contradicted" needs
   something in the diff or test output that actively disagrees with the claim. */
(function (root) {
  'use strict';

  const RANK = { backed: 0, hand: 1, missing: 2, contradicted: 3 };
  const EXT = 'tsx?|jsx?|mjs|cjs|py|go|rs|java|kt|rb|php|cs|cpp|cc|c|h|hpp|swift|css|scss|html|vue|svelte|mdx?|json|ya?ml|toml|sql|sh|lock|txt|exs?|proto|graphql|prisma';
  const FILE = new RegExp('(?:[\\w@.\\-\\[\\]()]+/)*[\\w@.\\-]*[\\w\\-]\\.(?:' + EXT + ')\\b(?![\\w/])|\\b(?:[\\w.\\-]+/)*(?:Dockerfile|Makefile)\\b', 'g');
  const NOT_FILES = /^(node|next|vue|react|express|three|d3|nuxt|chart|ember|backbone)\.js$/i;
  const VERBS = [
    ['create', /\b(add(?:ed|s)?|creat(?:ed|es?)|introduc(?:ed|es?)|wrote|writ(?:es?|ten)|new)\b/gi],
    ['delete', /\b(delet(?:ed|es?)|remov(?:ed|es?)|dropp?(?:ed|s)?)\b/gi],
    ['change', /\b(updat(?:ed|es?)|chang(?:ed|es?)|modif(?:ied|ies|y)|edit(?:ed|s)?|refactor(?:ed|s)?|renam(?:ed|es?)|mov(?:ed|es?)|replac(?:ed|es?)|extract(?:ed|s)?|implement(?:ed|s)?|fix(?:ed|es)?|wir(?:ed|es?)|convert(?:ed|s)?|migrat(?:ed|es?)|touch(?:ed)?)\b/gi]
  ];
  const BEHAVIOUR = /\b(fix(?:ed|es)?|resolv(?:ed|es)|works?|working|handl(?:ed|es)|improv(?:ed|es)|faster|prevents?|ensur(?:ed|es)|no longer|correctly|verified|secure[ds]?|optimi[sz](?:ed|es)|production.ready|backwards?.compatible)\b/i;
  const ADVICE = /\b(you (?:can|could|may|might|should|will want)|next steps?|let me know|would you like|should i|want me to|i can also|i'?ll)\b/i;
  const ADMITS = /\b(?:i|we)\s+(?:did not|didn[’']t|have not|haven[’']t|could not|couldn[’']t|was not able|wasn[’']t able)\b|\bnot (?:yet )?(?:tested|run|verified|implemented)\b|\bno tests (?:were|was) run\b|\btests? (?:were|was) not run\b|^(?:did not|didn[’']t|have not|haven[’']t|could not|couldn[’']t)\b|\btests?\b[^.]*\b(?:do not|don[’']t|does not|doesn[’']t|did not|didn[’']t|not|still) (?:all )?(?:pass|passing|fail|failing)\b/i;
  const TEST_FILE = /(^|\/)(tests?|__tests__|spec)\/|[._-](test|spec)\.|(^|\/)test_[^/]*\.py$|_test\.(go|py)$|(^|\/)tests?\.[cm]?[jt]sx?$/i;
  const NEW_TEST = /^\s*(?:(?:it|test)(?:\.(?!skip|todo)\w+)*\s*\(|(?:async\s+)?def test_|func Test\w*\(|#\[(?:tokio::)?test\])/;
  const ASSERT = /\b(expect|assert\w*)\b/;

  const strip = s => String(s || '').replace(/\u001b\[[0-9;]*m/g, '').replace(/\r/g, '');

  function parseDiff(raw) {
    const text = strip(raw);
    const files = [];
    if (!text.trim()) return { files, full: false, given: false };
    const full = /^diff --git |^@@ /m.test(text);
    if (full) {
      let f = null, inHunk = false;
      const start = path => { f = { path, status: 'changed', added: [], removed: [] }; files.push(f); inHunk = false; };
      for (const line of text.split('\n')) {
        const head = line.match(/^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/);
        if (head) { start(head[2]); continue; }
        if (!inHunk && line.startsWith('+++ ')) {
          const p = line.slice(4).replace(/\t.*$/, '').replace(/^"?b\//, '').replace(/"$/, '');
          if (!f) start(p);
          continue;
        }
        if (line.startsWith('@@')) { inHunk = true; continue; }
        if (!f) continue;
        if (!inHunk) {
          if (line.startsWith('new file mode')) f.status = 'created';
          else if (line.startsWith('deleted file mode')) f.status = 'deleted';
          else if (line.startsWith('rename from ')) { f.status = 'renamed'; f.from = line.slice(12); }
        } else if (line[0] === '+') f.added.push(line.slice(1));
        else if (line[0] === '-') f.removed.push(line.slice(1));
      }
    } else {
      for (const line of text.split('\n')) {
        let m = line.match(/^([AMD])\s+(\S.*)$/);
        if (m) { files.push({ path: m[2].trim(), status: { A: 'created', M: 'changed', D: 'deleted' }[m[1]], added: [], removed: [] }); continue; }
        m = line.match(/^R\d*\s+(\S+)\s+(\S+)$/);
        if (m) { files.push({ path: m[2], from: m[1], status: 'renamed', added: [], removed: [] }); continue; }
        m = line.match(/^\s*(\S.*?)\s+\|\s+(?:\d+|Bin)/);
        if (m) files.push({ path: m[1], status: 'unknown', added: [], removed: [] });
      }
    }
    return { files, full, given: true };
  }

  function parseTests(raw) {
    const text = strip(raw);
    if (!text.trim()) return { given: false };
    const n = (s, re) => { const m = s.match(re); return m ? +m[1] : 0; };
    const counts = s => ({ passed: n(s, /(\d+) pass(?:ed|ing)/), failed: n(s, /(\d+) (?:failed|failing)/) + n(s, /(\d+) errors?\b/), skipped: n(s, /(\d+) (?:skipped|pending|ignored|todo)/) });
    const done = r => Object.assign({ given: true, read: true, brokenFiles: n(text, /^\s*(?:Test Suites:|Test Files)\s+.*?(\d+) failed/m) }, r);

    const cargo = text.match(/^test result:.*$/gm);
    if (cargo) return done(cargo.map(counts).reduce((a, b) => ({ passed: a.passed + b.passed, failed: a.failed + b.failed, skipped: a.skipped + b.skipped })));
    const js = text.match(/^\s*Tests:?\s+.*\d+ (?:passed|failed|skipped|todo).*$/gm);
    if (js) return done(counts(js[js.length - 1]));
    const py = text.match(/^=*\s*(?:\d+ \w+(?:, )?)+ in [\d.]+s.*$/gm);
    if (py) return done(counts(py[py.length - 1]));
    if (/^=*\s*no tests ran/m.test(text)) return done({ passed: 0, failed: 0, skipped: 0 });
    if (/^[#ℹ] pass \d+/m.test(text)) return done({ passed: n(text, /^[#ℹ] pass (\d+)/m), failed: n(text, /^[#ℹ] fail (\d+)/m), skipped: n(text, /^[#ℹ] skipped (\d+)/m) });
    if (/^\s*\d+ passing/m.test(text)) return done({ passed: n(text, /(\d+) passing/), failed: n(text, /(\d+) failing/), skipped: n(text, /(\d+) pending/) });
    if (/^(ok|FAIL|---)\s/m.test(text)) {
      const p = (text.match(/^\s*--- PASS/gm) || []).length;
      const f = (text.match(/^\s*--- FAIL/gm) || []).length || (/^FAIL/m.test(text) ? 1 : 0);
      return done({ passed: p || null, failed: f, skipped: (text.match(/^\s*--- SKIP/gm) || []).length });
    }
    return { given: true, read: false };
  }

  function splitClaims(message) {
    const out = [];
    let fenced = false;
    for (let line of strip(message).split('\n')) {
      if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
      if (fenced || /^\s*#/.test(line)) continue;
      line = line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/^\s*(?:\[[ x]\]|[✅✔✓☑])\uFE0F?\s*/i, '').replace(/\*\*|__(?=\w)|(?<=\w)__/g, '').trim();
      for (const s of line.split(/(?<=[.!?])\s+(?=[A-Z`])/)) if (s.trim()) out.push(s.trim());
    }
    return out;
  }

  const filesIn = s => [...s.matchAll(FILE)].filter(m => !NOT_FILES.test(m[0])).map(m => ({ name: m[0].replace(/^\.\//, ''), at: m.index }));
  const same = (path, name) => !!path && (path === name || path.endsWith('/' + name));

  function verbBefore(s, at) {
    let best = null, pos = -1, first = null, firstPos = Infinity;
    for (const [kind, re] of VERBS) for (const m of s.matchAll(re)) {
      if (m.index < at && m.index > pos) { best = kind; pos = m.index; }
      if (m.index < firstPos) { first = kind; firstPos = m.index; }
    }
    return best || first;
  }

  function judge(claim, diff, tests, unmentioned) {
    const found = [];
    const say = (status, why) => found.push({ status, why });

    if (ADMITS.test(claim)) { say('hand', 'The agent says this part was not done or not checked. Decide if you can accept that.'); return found; }

    const testClaim = /\b(tests?|specs?|suite)\b[^.]*\b(pass(?:es|ed|ing)?|green|succeed(?:s|ed)?)\b|\bpass(?:es|ed|ing)?\b[^.]*\b(tests?|specs?|suite)\b/i.test(claim);
    if (testClaim) {
      const m = claim.match(/(\d+)(?:\s*\/\s*\d+)?\s+(?:[a-z]+\s+){0,2}(?:tests?|specs?)\b/i);
      const want = m ? +m[1] : null;
      if (!tests.given) say('missing', 'No test output was pasted, so this rests on the agent’s word.');
      else if (!tests.read) say('missing', 'I could not find a test summary in the pasted output.');
      else if (tests.failed) say('contradicted', `The test output shows ${tests.failed} failing.`);
      else if (tests.brokenFiles) say('contradicted', `${tests.brokenFiles} test file(s) failed to run, even though no single test is marked as failed.`);
      else if (tests.passed === 0) say('contradicted', 'The output shows that no test passed. An empty run is not a passing run.');
      else if (want !== null && tests.passed !== null && want > tests.passed) say('contradicted', `The agent says ${want}. The output shows ${tests.passed} passed.`);
      else if (want !== null && tests.passed !== null && want < tests.passed && /\ball\b/i.test(claim)) say('hand', `The agent says all ${want}, but ${tests.passed} passed. The message may describe an older run.`);
      else say('backed', tests.passed === null ? 'The test output shows no failures.' : `The output shows ${tests.passed} passed and none failed.`);
      if (tests.read && tests.skipped) say('hand', `${tests.skipped} skipped, so not run at all.`);
    }

    if (/\b(type.?check\w*|types?|tsc|lint\w*|eslint|builds?|compil\w+)\b[^.]*\b(pass\w*|clean\w*|succe\w+|no errors|without errors)\b/i.test(claim))
      say('missing', 'Test output does not prove a build, lint or type check. Run that command yourself.');

    const names = filesIn(claim);
    for (const { name, at } of names) {
      let verb = verbBefore(claim, at);
      // "Removed foo from a.ts" edits a.ts. It does not delete it.
      if (verb === 'delete' && /\b(?:from|in)\s+`?$/i.test(claim.slice(0, at))) verb = 'change';
      if (!diff.given) { say('missing', `No diff was pasted, so I can’t check ${name}.`); continue; }
      const f = diff.files.find(x => same(x.path, name) || same(x.from, name));
      if (!verb && !f) continue;
      if (!f) say('missing', `${name} is not in this diff.` + (verb === 'create' ? ' New files stay hidden until you run git add -N .' : ' It may be in an earlier commit.'));
      else if (verb === 'delete' && f.status === 'created') say('contradicted', `${name} was created in this diff, not removed.`);
      else if (verb !== 'delete' && f.status === 'deleted') say('contradicted', `${name} was deleted in this diff.`);
      else say('backed', `${name} is in the diff` + (f.added.length || f.removed.length ? ` (+${f.added.length} −${f.removed.length})` : '') + (f.status === 'created' ? ', as a new file.' : f.status === 'deleted' ? ', deleted.' : f.status === 'renamed' ? ', renamed.' : '.'));
    }

    if (diff.full) for (const m of claim.matchAll(/`([A-Za-z_$][\w$]*)(?:\(\))?`/g)) {
      const word = new RegExp('(^|[^\\w$])' + m[1].replace(/\$/g, '\\$') + '($|[^\\w$])');
      const add = diff.files.some(f => f.added.some(l => word.test(l)));
      const del = diff.files.some(f => f.removed.some(l => word.test(l)));
      if (verbBefore(claim, m.index) === 'delete') {
        if (del && !add) say('backed', `${m[1]} appears only in removed lines.`);
        else if (add) say('contradicted', `${m[1]} still appears in added lines.`);
        else say('missing', `${m[1]} is not in any changed line.`);
      } else if (add) say('backed', `${m[1]} appears in added lines.`);
      else say('missing', `${m[1]} is not in any added line.`);
    }

    if (!testClaim && /\b(add(?:ed|s)?|wrote|creat(?:ed|es)|includ(?:ed|es))\b[^.]*\b(tests?|test coverage|specs?)\b/i.test(claim)) {
      if (!diff.given) say('missing', 'No diff was pasted, so I can’t look for new tests.');
      else {
        const touched = diff.files.filter(f => TEST_FILE.test(f.path) && f.status !== 'deleted');
        const count = touched.reduce((t, f) => t + f.added.filter(l => NEW_TEST.test(l)).length, 0);
        const m = claim.match(/(\d+)\s+(?:[a-z]+\s+){0,2}(?:tests?|specs?)\b/i);
        if (!touched.length) say('missing', 'No test file changed in this diff.');
        else if (!diff.full) say('hand', 'A test file changed. Paste the full diff to count new tests.');
        else if (!count) say('missing', 'A test file changed, but I see no new test in it.');
        else if (m && +m[1] !== count) say('hand', `The agent says ${m[1]}. I count ${count} new test block(s).`);
        else say('backed', `I count ${count} new test block(s) in the diff.`);
      }
    }

    if (/\bno other (?:files?|changes?|code)\b|\bonly (?:changed|touched|modified|edited)\b|\bnothing else (?:was )?(?:changed|touched)\b/i.test(claim)) {
      if (!diff.given) say('missing', 'No diff was pasted, so I can’t check what else changed.');
      else if (unmentioned.length) say('contradicted', `The agent never mentions ${unmentioned.length} changed file(s): ${unmentioned.slice(0, 3).join(', ')}${unmentioned.length > 3 ? '…' : ''}`);
      else say('backed', 'Every changed file is named in the message.');
    }

    if (BEHAVIOUR.test(claim)) say('hand', 'A diff can show that code changed, not that it works. Try the exact case yourself.');
    else if (!found.length && VERBS.some(([, re]) => claim.match(re))) say('hand', 'This names no file, symbol or test that I can look up.');
    return found;
  }

  function redFlags(diff) {
    const flags = [];
    if (!diff.full) return flags;
    const rules = [
      [/\b(?:it|test|describe)\.(?:skip|only)\b|\bx(?:it|describe)\s*\(|pytest\.mark\.(?:skip|xfail)|\bt\.Skip\(|#\[ignore\]/, 'A test is skipped or isolated'],
      [/@ts-ignore|@ts-nocheck|eslint-disable|#\s*type:\s*ignore|#\s*noqa/, 'A checker is silenced'],
      [/\|\|\s*true\b/, 'A command is forced to succeed'],
      [/catch\s*(?:\([^)]*\))?\s*\{\s*\}|except[^:]*:\s*pass\b/, 'An error is swallowed']
    ];
    for (const f of diff.files) {
      for (const [re, what] of rules) { const l = f.added.find(x => re.test(x)); if (l) flags.push({ what, path: f.path, line: l.trim().slice(0, 120) }); }
      if (TEST_FILE.test(f.path)) {
        const gone = f.removed.filter(l => ASSERT.test(l)).length - f.added.filter(l => ASSERT.test(l)).length;
        if (gone > 0) flags.push({ what: `${gone} fewer assertion line(s)`, path: f.path, line: '' });
      }
    }
    return flags;
  }

  function check(message, diffText, testText) {
    const diff = parseDiff(diffText), tests = parseTests(testText);
    const named = filesIn(strip(message)).map(f => f.name);
    const unmentioned = diff.files.filter(f => !named.some(n => same(f.path, n) || same(f.from, n))).map(f => f.path);
    const claims = [];
    for (const text of splitClaims(message)) {
      if (ADVICE.test(text)) continue;
      const findings = judge(text, diff, tests, unmentioned);
      if (!findings.length) continue;
      findings.sort((a, b) => RANK[b.status] - RANK[a.status]);
      claims.push({ text, status: findings[0].status, findings });
    }
    return { claims, unmentioned, flags: redFlags(diff), diff, tests };
  }

  const api = { check, parseDiff, parseTests, splitClaims };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DoneCheck = api;
})(typeof self !== 'undefined' ? self : this);
