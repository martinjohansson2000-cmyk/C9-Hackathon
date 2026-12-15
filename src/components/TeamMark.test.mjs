import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let viteServer;
let TeamMark;

before(async () => {
  viteServer = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  ({ TeamMark } = await viteServer.ssrLoadModule('/src/components/TeamMark.tsx'));
});

after(async () => {
  await viteServer?.close();
});

const render = (team) => renderToStaticMarkup(React.createElement(TeamMark, { team }));

test('Cloud9 Kia and Cloud9 render the official C9Kia logo', () => {
  for (const name of ['Cloud9 Kia', 'Cloud9']) {
    const markup = render({ name, region: 'LCS' });
    assert.match(markup, /<img[^>]*src="https:\/\/static\.lolesports\.com\/teams\/1736924120254_C9Kia_IconBlue_Transparent_2000x2000\.png"/, `${name} resolves its logo`);
    assert.doesNotMatch(markup, />CK<|>C9</, 'logo replaces the initials fallback');
  }
});

test('alias names resolve logos and unknown teams fall back to initials', () => {
  const aliased = render({ name: 'Cloud 9', region: 'LCS', aliases: ['Cloud9 Kia'] });
  assert.match(aliased, /C9Kia_IconBlue/, 'alias lookup finds the logo when the display name differs');

  const unknown = render({ name: 'Unknown FC', region: 'Nowhere' });
  assert.match(unknown, />UF</, 'unknown teams keep the initials fallback');
  assert.doesNotMatch(unknown, /<img/, 'unknown teams render no broken image');
});
