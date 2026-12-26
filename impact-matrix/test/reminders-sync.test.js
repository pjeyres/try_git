import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeReminders } from './fake-reminders.js';

const page = readFileSync(new URL('../artifact/impact-matrix.html', import.meta.url), 'utf8');
const part = (name) => page.split(`/* ${name}:start`)[1].split('*/').slice(1).join('*/').split(`/* ${name}:end`)[0];
const { planSync, looksWrong } = new Function(part('sync-plan') + 'return { planSync, looksWrong };')();
const { reminderJob } = new Function(part('sync-jxa') + 'return { reminderJob };')();

const task = (id, p = {}) => ({ id, title: id, notes: '', dueDate: null, done: false, ...p });
const rem = (id, p = {}) => ({ id, title: id, notes: null, due: null, done: false, ...p });
const link = (rid, p = {}) => ({ rid, made: true, base: { title: 'a', notes: '', due: null, done: false, ...p } });
const plan = (o) => planSync({ items: [], reminders: [], links: {}, ignored: [], inScope: () => true, importNew: false, ...o });
const none = (p, ...keys) => { for (const k of keys) assert.deepEqual(p[k], [], k); };

test('open tasks in scope become reminders; done and out-of-scope ones do not', () => {
  const p = plan({ items: [task('a'), task('b', { done: true }), task('c')], inScope: (i) => i.id !== 'c' });
  assert.deepEqual(p.create.map((c) => c.itemId), ['a']);
});
test('nothing to do when both sides match', () => {
  const p = plan({ items: [task('a')], reminders: [rem('r', { title: 'a' })], links: { a: link('r') } });
  none(p, 'create', 'update', 'remove', 'pull', 'bring', 'gone');
});
test('a change on one side is carried to the other', () => {
  const items = [task('a', { dueDate: '2027-01-08' })];
  const reminders = [rem('r', { title: 'a', done: true, notes: 'hi' })];
  const p = plan({ items, reminders, links: { a: link('r') } });
  assert.deepEqual(p.update[0].fields, { due: '2027-01-08' });
  assert.deepEqual(p.pull[0].fields, { notes: 'hi', done: true });
});
test('the matrix wins when both changed, and an emptied title is not taken', () => {
  const p = plan({ items: [task('a', { title: 'mine' })], reminders: [rem('r', { title: 'theirs' })], links: { a: link('r') } });
  assert.deepEqual(p.update[0].fields, { title: 'mine' });
  const q = plan({ items: [task('a')], reminders: [rem('r', { title: '' })], links: { a: link('r') } });
  assert.deepEqual(q.update[0].fields, { title: 'a' });
  none(q, 'pull');
});
test('a deleted reminder never deletes the task and is not made again', () => {
  const p = plan({ items: [task('a')], links: { a: link('r') } });
  assert.deepEqual(p.gone, ['a']);
  none(p, 'create', 'pull');
  const q = plan({ items: [task('a')], links: p.links });
  none(q, 'create', 'gone');
});
test('clearing completed reminders is not treated as reminders disappearing', () => {
  const p = plan({ items: [task('a', { done: true })], links: { a: link('r', { done: true }) } });
  none(p, 'gone', 'create');
});
test('only reminders this app made are removed with their task', () => {
  const reminders = [rem('r1', { title: 'a' }), rem('r2', { title: 'a' })];
  const p = plan({ reminders, links: { a: link('r1'), b: { ...link('r2'), made: false } }, importNew: true });
  assert.deepEqual(p.remove.map((r) => r.rid), ['r1']);
  assert.deepEqual(p.ignored, ['r2']);
  none(p, 'bring');
});
test('ticking a reminder wins over its task leaving the scope', () => {
  const p = plan({ items: [task('a')], reminders: [rem('r', { title: 'a', done: true })], links: { a: link('r') }, inScope: () => false });
  assert.deepEqual(p.pull[0].fields, { done: true });
  none(p, 'remove');
});
test('same-title reminders are linked, filling blanks instead of erasing them', () => {
  const p = plan({ items: [task('Fix tap', { dueDate: '2027-02-01' })], reminders: [rem('r', { title: 'fix tap', notes: 'washer' })], importNew: true });
  none(p, 'create', 'bring');
  assert.equal(p.adopted, 1);
  assert.deepEqual(p.pull[0].fields, { notes: 'washer' });
  assert.deepEqual(p.update[0].fields, { title: 'Fix tap', due: '2027-02-01' });
});
test('new reminders come in only when asked, and completed ones never do', () => {
  const reminders = [rem('x'), rem('y', { done: true })];
  none(plan({ reminders }), 'bring');
  assert.deepEqual(plan({ reminders, importNew: true }).bring.map((b) => b.rid), ['x']);
});
test('mass disappearance is flagged', () => {
  assert.equal(looksWrong(2, 2), false);
  assert.equal(looksWrong(3, 4), true);
  assert.equal(looksWrong(3, 20), false);
});

test('the Reminders script creates, reads, changes and removes, in plain ASCII', () => {
  const fake = fakeReminders({ Home: [{ name: 'Old – £5', body: 'x' }] });
  const run = (job) => {
    const src = reminderJob(job);
    assert.doesNotMatch(src, /[^\x00-\x7f]/);
    const out = new Function('Application', 'src', 'return eval(src)')(fake.Application, src);
    assert.doesNotMatch(out, /[^\x00-\x7f]/);
    return JSON.parse(out);
  };
  assert.deepEqual(run({ op: 'lists' }).lists, [{ id: 'list-Home', name: 'Home' }]);
  assert.equal(run({ op: 'read', listId: 'list-Home' }).reminders[0].title, 'Old – £5');
  assert.deepEqual(run({ op: 'read', listId: 'nope' }), { missing: true });
  const made = run({ op: 'apply', listId: null, newName: 'Impact Matrix', ops: [{ kind: 'create', fields: { title: 'Café “£20”', notes: 'a\nb', due: '2027-01-08', done: false } }] });
  assert.equal(made.listId, 'list-Impact Matrix');
  const now = made.results[0].now;
  assert.deepEqual([now.title, now.notes, now.due, now.done], ['Café “£20”', 'a\nb', '2027-01-08', false]);
  const upd = run({ op: 'apply', listId: made.listId, ops: [{ kind: 'update', rid: now.id, fields: { done: true, due: null } }, { kind: 'update', rid: 'gone', fields: { done: true } }] });
  assert.deepEqual([upd.results[0].now.done, upd.results[0].now.due, upd.results[1].ok], [true, null, false]);
  run({ op: 'apply', listId: made.listId, ops: [{ kind: 'remove', rid: now.id }] });
  assert.deepEqual(run({ op: 'read', listId: made.listId }).reminders, []);
});
