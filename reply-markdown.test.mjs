import assert from 'node:assert/strict';
import {test} from 'node:test';
import {renderReplyMarkdown} from './reply-markdown.mjs';

test('formats assistant Markdown without loading remote media or rendering raw HTML', () => {
  const html = renderReplyMarkdown([
    '## Status', '', '- **Done**', '', '[Guide](https://example.org/docs)', '',
    '```js', 'const a = "<tag>";', '```', '',
    '<iframe src="https://example.org"></iframe>', '',
    '![A remote photo](https://example.org/photo.png)', '',
    '[unsafe](javascript:alert%281%29) [internal](/auth/logout) [invalid](https://name:pw@example.org)',
  ].join('\n'));
  assert.match(html, /<h2>Status<\/h2>/);
  assert.match(html, /<ul>\s*<li><strong>Done<\/strong><\/li>/);
  assert.match(html, /<a href="https:\/\/example\.org\/docs" rel="noreferrer" target="_blank">Guide<\/a>/);
  assert.match(html, /<pre><code class="language-js">const a = &quot;&lt;tag&gt;&quot;/);
  assert.match(html, /&lt;iframe/);
  assert.match(html, /A remote photo/);
  assert.equal((html.match(/<a\b/g) ?? []).length, 1);
  assert.doesNotMatch(html, /<(?:img|iframe)\b/);
});
