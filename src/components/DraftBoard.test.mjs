import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { fearlessDraftRules } from '../services/FearlessDraftRules.ts';

let viteServer;
let DraftBoard;

before(async () => {
  viteServer = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  ({ DraftBoard } = await viteServer.ssrLoadModule('/src/components/DraftBoard.tsx'));
});

after(async () => {
  await viteServer?.close();
});

function draftState(firstSide) {
  return {
    gameNumber: 1,
    phase: 'ban',
    side: firstSide,
    userSide: 'blue',
    firstSide,
    bans: { blue: [], red: [] },
    picks: { blue: [], red: [] },
    fearlessPool: null,
    history: [],
    redoStack: [],
    slotHistory: [],
    slotRedoStack: [],
    currentBanIndex: 0,
    currentPickIndex: 0,
  };
}

function renderBoard(firstSide, extraProps = {}) {
  return renderToStaticMarkup(React.createElement(DraftBoard, {
    state: draftState(firstSide),
    order: fearlessDraftRules.getDraftOrder(1, firstSide),
    currentAction: null,
    championById: new Map(),
    teams: {
      blue: { teamId: 'blue-grid', name: 'Blue Org', region: 'LCK' },
      red: { teamId: 'red-grid', name: 'Red Org', region: 'LEC' },
    },
    ...extraProps,
  }));
}

test('DraftBoard labels first pick from the actual first side, not the side alone', () => {
  const redFirst = renderBoard('red');
  assert.match(redFirst, /RED SIDE · FIRST PICK/);
  assert.doesNotMatch(redFirst, /BLUE SIDE · FIRST PICK/);
  assert.match(redFirst, /RED FIRST PICK/, 'center note names the actual first-pick side');

  const blueFirst = renderBoard('blue');
  assert.match(blueFirst, /BLUE SIDE · FIRST PICK/);
  assert.doesNotMatch(blueFirst, /RED SIDE · FIRST PICK/);
});

test('draft board has no role-slots section and shows an open-next-game button beside the completion badge', () => {
  const inProgress = renderBoard('blue');
  assert.doesNotMatch(inProgress, /ROLE SLOTS|role assignment summary/, 'role slots are removed from the draft itself');

  const completeState = {
    ...draftState('blue'),
    phase: 'complete',
    history: Array.from({ length: 20 }, () => ({})),
  };
  const complete = renderBoard('blue', {
    state: completeState,
    onOpenNextGame: () => {},
    nextGameNumber: 2,
  });
  assert.match(complete, /CURRENT ACTION/);
  assert.match(complete, /DRAFT COMPLETE/);
  assert.match(complete, /OPEN GAME 2/, 'next-game button sits beside the completion badge');
  const completeWithoutNext = renderBoard('blue', { state: completeState });
  assert.doesNotMatch(completeWithoutNext, /OPEN GAME/, 'no next-game button without a pending next game');
});

test('completed draft board orders picks by predicted role and makes them draggable to swap', () => {
  const champion = (id, name, roles) => ({ id, name, title: '', roles, region: '', image: `${name}.png` });
  const championById = new Map([
    [10, champion(10, 'Topper', ['Top'])],
    [11, champion(11, 'Jungler', ['Jungle'])],
    [12, champion(12, 'Midlaner', ['Mid'])],
    [13, champion(13, 'Carry', ['Bot'])],
    [14, champion(14, 'Guardian', ['Support'])],
  ]);
  const completeState = {
    ...draftState('blue'),
    phase: 'complete',
    history: Array.from({ length: 20 }, () => ({})),
    picks: {
      blue: [
        { championId: 12, order: 1, slot: 0 },
        { championId: 10, order: 2, slot: 1 },
        { championId: 14, order: 3, slot: 2 },
        { championId: 11, order: 4, slot: 3 },
        { championId: 13, order: 5, slot: 4 },
      ],
      red: [],
    },
  };
  const markup = renderBoard('blue', { state: completeState, championById });

  assert.match(markup, /DRAG TO SWAP ROLES/);
  const bluePanel = markup.slice(markup.indexOf('Blue Org'), markup.indexOf('Red Org'));
  const positions = ['Topper', 'Jungler', 'Midlaner', 'Carry', 'Guardian'].map((name) => bluePanel.indexOf(name));
  assert.ok(positions.every((position) => position >= 0), 'every picked champion renders');
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'finished-draft picks are ordered by predicted role TOP to SUPPORT');
  assert.ok((bluePanel.match(/draggable="true"/g) || []).length >= 5, 'pick tiles are draggable for role swaps');
});

test('SeriesTabs have no first-pick toggles at the top', () => {
  const pendingGame = {
    ...draftState('red'),
    index: 1,
    gameNumber: 2,
    firstPickSide: 'red',
    status: 'pending',
  };
  const draftingGame = {
    ...draftState('blue'),
    index: 0,
    gameNumber: 1,
    firstPickSide: 'blue',
    status: 'drafting',
  };
  const markup = renderBoard('blue', {
    series: [draftingGame, pendingGame],
    activeGameIndex: 0,
    onChooseGame: () => {},
  });

  assert.match(markup, /GAME 2/);
  assert.doesNotMatch(markup, /First pick for Game 2|>Blue first<|>Red first</, 'first-pick choice no longer lives at the top');
  assert.doesNotMatch(markup, /NaN|undefined/);
});
