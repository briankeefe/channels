import markdownit from './markdown-it.mjs';

const markdown = markdownit({html: false, breaks: true});
markdown.validateLink = value => {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch {
    return false;
  }
};
markdown.renderer.rules.link_open = (tokens, i, options, _env, renderer) => {
  tokens[i].attrSet('rel', 'noreferrer');
  tokens[i].attrSet('target', '_blank');
  return renderer.renderToken(tokens, i, options);
};
// Only separately verified Channels attachments may create media elements.
markdown.renderer.rules.image = (tokens, i) => markdown.utils.escapeHtml(tokens[i].content);

export function renderReplyMarkdown(text) {
  return markdown.render(text);
}
