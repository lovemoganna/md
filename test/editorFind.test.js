import assert from 'node:assert/strict';
import test from 'node:test';
import { findNextIndex, replaceAllText } from '../src/editorFind.js';

test('find next wraps to the start of the document', () => {
  assert.equal(findNextIndex('alpha beta alpha', 'alpha', 0), 0);
  assert.equal(findNextIndex('alpha beta alpha', 'alpha', 1), 11);
  assert.equal(findNextIndex('alpha beta alpha', 'alpha', 12), 0);
  assert.equal(findNextIndex('alpha beta', 'gamma', 0), -1);
  assert.equal(findNextIndex('alpha', '', 0), -1);
});

test('replace all counts literal matches', () => {
  assert.deepEqual(replaceAllText('a-b-a', 'a', 'x'), { text: 'x-b-x', count: 2 });
  assert.deepEqual(replaceAllText('keep', 'z', 'x'), { text: 'keep', count: 0 });
  assert.deepEqual(replaceAllText('keep', '', 'x'), { text: 'keep', count: 0 });
});
