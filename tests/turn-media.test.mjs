import assert from 'node:assert/strict';
import test from 'node:test';
import {generatedFilesFromTurn} from '../src/hermes-client.js';

// A reply may repeat a previous turn's image marker or mention the output of
// an unrelated tool. Neither is a Channels attachment; video needs no marker.
test('only successful paired generation results from the exact turn become files', () => {
  const home = '/profile',
    root = `${home}/cache/generated`;
  const image = `${root}/images/drawn.png`,
    clip = `${root}/videos/render.webm`;
  const missing = `${root}/images/previous.png`;
  const pair = (id, name, output) => [
    {role: 'assistant', tool_calls: [{id, function: {name}}]},
    {role: 'tool', name, tool_call_id: id, content: JSON.stringify(output)}
  ];
  const result = {
    _messages_are_turn_suffix: true,
    final_response: `MEDIA: ${image}\nMEDIA: ${missing}`,
    messages: [
      ...pair('render', 'video_generate', {success: true, video: clip}),
      ...pair('failed', 'image_generate', {success: false, image: missing}),
      ...pair('different', 'image_generate', {
        success: true,
        image: `${root}/images/not-marked.png`
      }),
      ...pair('other', 'terminal', {success: true, image: missing}),
      ...pair('remote', 'video_generate', {
        success: true,
        video: 'https://example.invalid/movie.webm'
      }),
      ...pair('nested', 'video_generate', {
        success: true,
        video: `${root}/videos/other/clip.webm`
      }),
      ...pair('draw', 'image_generate', {success: true, image})
    ]
  };
  assert.deepEqual(
    generatedFilesFromTurn(result, home).map(file => file.url),
    ['/media/videos/render.webm', '/media/images/drawn.png']
  );
  assert.deepEqual(
    generatedFilesFromTurn({...result, _messages_are_turn_suffix: false}, home),
    []
  );
});
