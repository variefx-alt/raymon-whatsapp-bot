const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { mkdtemp, readFile, readdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const sharp = require('sharp');
const creativeCommands = require('../commands/creative');
const { GeminiAssistant } = require('../commands/ai');
const { commandMap } = require('../lib/commands');

const ffmpeg = promisify(execFile);
const encoders = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' });
const hasAudioTools = encoders.status === 0 && /libopus/.test(encoders.stdout) && /libmp3lame/.test(encoders.stdout);

function fixture(overrides = {}) {
  const sent = [], context = {
    config: { prefix: '.', auddToken: 'test-token' },
    jid: 'test@g.us',
    sock: { sendMessage: async (jid, body) => sent.push({ jid, ...body }) }
  };
  const tools = creativeCommands({ quotedMedia: ctx => ctx.media, getBuffer: async media => media.bytes, ...overrides });
  const execute = (name, args = []) => tools.find(command => command.name === name).execute(context, args);
  return { context, execute, sent };
}

test('creative tools are registered as explicit Media tools commands', () => {
  for (const name of ['voicefx', 'quotesticker', 'poster', 'caption', 'songid']) {
    assert.equal(commandMap.get(name)?.category, 'Media tools');
    assert.equal(commandMap.get(name)?.prefixOnly, true);
  }
});

test('renders a 512px quote sticker and poster variants from user text and a photo', async () => {
  const { context, execute, sent } = fixture();
  context.quoted = { message: { extendedTextMessage: { text: 'Group classic <3 & "friends"' } } };
  assert.equal((await execute('quotesticker')).sent, true);
  const sticker = await sharp(sent[0].sticker).metadata();
  assert.deepEqual([sticker.format, sticker.width, sticker.height, sticker.hasAlpha], ['webp', 512, 512, true]);
  const photo = await sharp({ create: { width: 400, height: 600, channels: 3, background: '#3444a0' } }).png().toBuffer();
  context.media = { type: 'image', message: {}, bytes: photo };
  for (const style of ['matchday', 'premiere', 'wanted']) {
    assert.equal((await execute('poster', [style, 'Maxwell', '&', 'Dynasty'])).sent, true);
    const poster = await sharp(sent.at(-1).image).metadata();
    assert.deepEqual([poster.format, poster.width, poster.height], ['jpeg', 768, 960]);
  }
  assert.equal(new Set(sent.map(item => item.jid)).size, 1);
});

test('caption sends a resized JPEG to Gemini and returns three suggestions', async () => {
  const { context, execute } = fixture();
  const photo = await sharp({ create: { width: 1500, height: 1000, channels: 3, background: 'red' } }).png().toBuffer();
  context.media = { type: 'image', message: {}, bytes: photo };
  let request;
  context.ai = new GeminiAssistant({ geminiModel: 'test' }, {}, { models: {
    generateContent: async input => {
      request = input;
      return { text: JSON.stringify(['No wahala.', 'We dey outside.', 'Na so.']) };
    }
  } });
  assert.match((await execute('caption', ['naija'])).message, /1\. No wahala\.[\s\S]*2\. We dey outside\.[\s\S]*3\. Na so\./);
  const parts = request.contents[0].parts;
  assert.match(parts[0].text, /Nigerian Pidgin/);
  const image = await sharp(Buffer.from(parts[1].inlineData.data, 'base64')).metadata();
  assert.deepEqual([image.format, image.width], ['jpeg', 1024]);
  context.ai.client.models.generateContent = async () => ({ text: '["Only one"]' });
  assert.equal((await execute('caption')).ok, false);
});

test('voice presets and video-to-song samples work with real FFmpeg', { skip: !hasAudioTools }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'raymon-creative-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const audio = join(root, 'fixture.ogg'), video = join(root, 'fixture.mp4');
  await ffmpeg('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'libopus', audio]);
  await ffmpeg('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'color=size=160x120:duration=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'mpeg4', '-c:a', 'aac', video
  ]);
  let fileId = 0, sample;
  const { context, execute, sent } = fixture({
    temp: async (_ctx, ext) => join(root, String(++fileId) + '.' + ext),
    ffmpeg: (args, timeout) => ffmpeg('ffmpeg', args, { timeout }),
    identifySong: async (token, bytes, mimetype) => {
      assert.equal(token, 'test-token');
      sample = { bytes, mimetype };
      return { ok: true, message: 'Matched test artist' };
    }
  });
  context.media = { type: 'audio', message: { seconds: 1, mimetype: 'audio/ogg' }, bytes: await readFile(audio) };
  for (const effect of ['trailer', 'robot', 'chipmunk']) {
    assert.equal((await execute('voicefx', [effect])).sent, true);
    assert.equal(sent.at(-1).audio.toString('ascii', 0, 4), 'OggS');
    assert.equal(sent.at(-1).ptt, true);
  }
  assert.equal((await execute('songid')).message, 'Matched test artist');
  assert.equal(sample.mimetype, 'audio/ogg');
  context.media = { type: 'video', message: {}, bytes: await readFile(video) };
  assert.equal((await execute('songid')).message, 'Matched test artist');
  assert.equal(sample.mimetype, 'audio/mpeg');
  assert.ok(sample.bytes.length > 0);
  assert.deepEqual((await readdir(root)).sort(), ['fixture.mp4', 'fixture.ogg']);
});
