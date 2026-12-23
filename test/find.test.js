import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchScore, pieces, rank } from '../public/find.js';

const item = (title, ...extra) => ({ title, extra });

test('a title that starts with the typed word comes before one that only holds it', () => {
  const items = [item('Fix the build again'), item('Read the build log'), item('Build the lab kit'), item('Rebuild the index')];
  assert.deepEqual(rank('build', items).map((x) => x.title), ['Build the lab kit', 'Fix the build again', 'Read the build log', 'Rebuild the index']);
});

test('every typed word has to fit, in the title or in the other text', () => {
  const items = [item('Check the login page', 'web-shop', 'Opus 5.6'), item('Check the parser', 'compiler')];
  assert.deepEqual(rank('check shop', items).map((x) => x.title), ['Check the login page']);
  assert.deepEqual(rank('check nothing', items), []);
  assert.ok(matchScore('login', items[0]) > matchScore('shop', items[0]));
});

test('nothing typed finds nothing, and odd values do no harm', () => {
  assert.deepEqual(rank('', [item('A')]), []);
  assert.deepEqual(rank('   ', [item('A')]), []);
  assert.equal(matchScore('a', { title: null }), 0);
  assert.equal(matchScore('(', item('a (b)')) > 0, true);
});

test('accents and capital letters do not matter', () => {
  assert.equal(rank('resume', [item('Résumé check')]).length, 1);
  assert.equal(rank('ÉTÉ', [item('ete plan')]).length, 1);
});

test('equal matches keep their order, and a boost lifts one', () => {
  const items = [item('Alpha one'), item('Alpha two'), { ...item('Alpha three'), boost: 5 }];
  assert.deepEqual(rank('alpha', items).map((x) => x.title), ['Alpha three', 'Alpha one', 'Alpha two']);
  assert.equal(rank('alpha', items, 2).length, 2);
});

test('the marked pieces join back into the title', () => {
  const show = (title, query) => pieces(title, query).map((p) => (p.hit ? `[${p.text}]` : p.text)).join('');
  assert.equal(show('Build the lab kit', 'lab bui'), '[Bui]ld the [lab] kit');
  assert.equal(show('aaa', 'aa'), '[aa]a');
  assert.equal(show('No match', 'zz'), 'No match');
  assert.deepEqual(pieces('', 'a'), []);
  for (const title of ['Résumé', 'İstanbul', 'plain']) assert.equal(pieces(title, 's').map((p) => p.text).join(''), title);
});
