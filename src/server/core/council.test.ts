import { describe, expect, it } from 'vitest';
import { solutionPresses } from '../../shared/press';
import { pressBar, resultCard } from '../../shared/card';
import { cleanTitle, proposeTitle, removeTitle, settleTitle, titleBoard, titleProblem, voteTitle } from './council';
import { escapeMd, pressReport } from './daily';
import { fakeRedis } from './fakeRedis';
import { GameError, getGhost, getProof, getStats, submit } from './store';

const DAY = '2026-12-02';
const SUB = 'overprint_game_dev';

async function printed(users: string[]) {
  const redis = fakeRedis();
  const proof = await getProof(redis, DAY, SUB);
  const actions = solutionPresses(proof.solution).map((p) => ({ t: 'press' as const, ...p }));
  for (const user of users) await submit(redis, { day: DAY, user, proof, actions, practice: false });
  return { redis, proof };
}

async function rejects(p: Promise<unknown>, status?: number) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(GameError);
    if (status) expect((e as GameError).status).toBe(status);
    return;
  }
  throw new Error('expected a GameError');
}

describe('result card', () => {
  it('shows presses against par and hints, nothing about order', () => {
    expect(pressBar(3, 3, 0)).toBe('■■■');
    expect(pressBar(5, 3, 1)).toBe('■■■□□ ✎');
    expect(pressBar(15, 3, 0)).toBe('■■■□□□□□□□□□+3');
    const card = resultCard({ number: 2, dayName: 'The Turning Press', grade: 'artist', presses: 4, hintsUsed: 0, par: 3, edition: 7, editions: 9, streak: 3 });
    expect(card).toEqual([
      'Overprint #2 · The Turning Press',
      "■■■□  Artist's Proof",
      'No. 7 of 9 · 4 presses, par 3 · 3-day streak',
    ]);
  });
});

describe('title rules', () => {
  it('cleans and checks titles', () => {
    expect(cleanTitle('  Two   ghosts\n at dusk ')).toBe('Two ghosts at dusk');
    expect(titleProblem('ok')).not.toBe(null);
    expect(titleProblem('x'.repeat(41))).not.toBe(null);
    expect(titleProblem('1234')).not.toBe(null);
    expect(titleProblem('see r/whatever')).not.toBe(null);
    expect(titleProblem('visit example.com')).not.toBe(null);
    expect(titleProblem('Teal Gallows')).toBe(null);
  });
  it('escapes markdown in the report', () => {
    expect(escapeMd('*bold* [x](y)')).toBe('\\*bold\\* \\[x\\]\\(y\\)');
  });
});

describe('Title Council', () => {
  it('only printers can propose, once each', async () => {
    const { redis } = await printed(['a']);
    await rejects(proposeTitle(redis, { day: DAY, user: 'zed', name: 'zed', text: 'Too Early' }), 403);
    const t = await proposeTitle(redis, { day: DAY, user: 'a', name: 'amy', text: '  Teal  Gallows ' });
    expect(t.text).toBe('Teal Gallows');
    await rejects(proposeTitle(redis, { day: DAY, user: 'a', name: 'amy', text: 'Another One' }), 409);
  });

  it('refuses duplicates and own votes; votes can move', async () => {
    const { redis } = await printed(['a', 'b', 'c']);
    const ta = await proposeTitle(redis, { day: DAY, user: 'a', name: 'amy', text: 'Teal Gallows' });
    await rejects(proposeTitle(redis, { day: DAY, user: 'b', name: 'bo', text: 'teal gallows' }), 409);
    const tb = await proposeTitle(redis, { day: DAY, user: 'b', name: 'bo', text: 'Yellow Door' });
    await rejects(voteTitle(redis, { day: DAY, user: 'a', id: ta.id }), 403);
    await voteTitle(redis, { day: DAY, user: 'c', id: ta.id });
    await voteTitle(redis, { day: DAY, user: 'c', id: ta.id });
    let board = await titleBoard(redis, DAY, 'c');
    expect(board.titles.map((t) => [t.text, t.votes])).toEqual([['Teal Gallows', 1], ['Yellow Door', 0]]);
    expect(board.myVote).toBe(ta.id);
    await voteTitle(redis, { day: DAY, user: 'c', id: tb.id });
    board = await titleBoard(redis, DAY, 'b');
    expect(board.titles.map((t) => [t.text, t.votes, t.mine])).toEqual([['Yellow Door', 1, true], ['Teal Gallows', 0, false]]);
  });

  it('settles once, ties go to the earlier title, and then closes', async () => {
    const { redis } = await printed(['a', 'b', 'c', 'd']);
    const ta = await proposeTitle(redis, { day: DAY, user: 'a', name: 'amy', text: 'First Up' });
    const tb = await proposeTitle(redis, { day: DAY, user: 'b', name: 'bo', text: 'Second Up' });
    await voteTitle(redis, { day: DAY, user: 'c', id: tb.id });
    await voteTitle(redis, { day: DAY, user: 'd', id: ta.id });
    const w = await settleTitle(redis, DAY);
    expect(w?.text).toBe('First Up');
    await voteTitle(redis, { day: DAY, user: 'a', id: tb.id }).catch(() => undefined);
    expect((await settleTitle(redis, DAY))?.text).toBe('First Up');
    await rejects(proposeTitle(redis, { day: DAY, user: 'c', name: 'cy', text: 'Too Late' }), 409);
    const board = await titleBoard(redis, DAY, 'a');
    expect(board.open).toBe(false);
    expect(board.winner?.text).toBe('First Up');
  });

  it('needs at least one vote, and removed titles never win', async () => {
    const { redis } = await printed(['a', 'b', 'c']);
    const ta = await proposeTitle(redis, { day: DAY, user: 'a', name: 'amy', text: 'Rude Thing' });
    await proposeTitle(redis, { day: DAY, user: 'b', name: 'bo', text: 'Nice Thing' });
    await voteTitle(redis, { day: DAY, user: 'c', id: ta.id });
    await removeTitle(redis, DAY, ta.id);
    expect((await titleBoard(redis, DAY, 'c')).titles.map((t) => t.text)).toEqual(['Nice Thing']);
    expect(await settleTitle(redis, DAY)).toBe(null);
  });

  it('puts the winning title in the Press Report', async () => {
    const { redis, proof } = await printed(['a', 'b']);
    const t = await proposeTitle(redis, { day: DAY, user: 'a', name: 'amy', text: 'Teal *Gallows*' });
    await voteTitle(redis, { day: DAY, user: 'b', id: t.id });
    const text = pressReport({
      day: DAY,
      stats: await getStats(redis, DAY),
      ghost: await getGhost(redis, DAY, proof.solution),
      puzzle: proof.puzzle,
      title: await settleTitle(redis, DAY),
      nextUrl: null,
    });
    expect(text.includes('*“Teal \\*Gallows\\*”* (u/amy, 1 ink)')).toBe(true);
  });
});
