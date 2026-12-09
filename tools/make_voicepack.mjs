#!/usr/bin/env node
// Records a voice pack: every fixed line the app says (js/voice.js
// packPhrases), one MP3 each, with ElevenLabs text to speech, plus the
// manifest.json the app reads. Run it once on a computer with internet; the
// glasses then play the files offline with ?voicepack=NAME.
//
//   ELEVENLABS_API_KEY=... node tools/make_voicepack.mjs --voice VOICE_ID --name butler
//   node tools/make_voicepack.mjs --dry-run      (lists the lines, sends nothing)
//
// Options: --voice  ElevenLabs voice id (required unless --dry-run)
//          --name   pack name: voice/NAME/ (default: butler)
//          --label  what the app shows, e.g. "Daniel" (default: the name)
//          --model  model id (default: eleven_multilingual_v2, the API default)
//
// Only the lines' text goes to ElevenLabs, never anything the camera sees.
// Clips already in the folder are kept, so a stopped run carries on.
//
// API: POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}, key in
// the xi-api-key header, JSON body {text, model_id, seed}, output_format
// mp3_44100_128 (the default). Source:
// https://elevenlabs.io/docs/api-reference/text-to-speech/convert

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packPhrases, packKey } from '../js/voice.js';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : dflt;
};
const dry = args.includes('--dry-run');
const name = opt('name', 'butler');
if (!/^[a-z0-9_-]{1,40}$/i.test(name)) throw new Error('--name: letters, digits, - and _ only');
const label = opt('label', name);
const model = opt('model', 'eleven_multilingual_v2');
const voiceId = opt('voice', '');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'voice', name);

const lines = packPhrases();
const fileFor = (text) => `${packKey(text).replace(/ /g, '-')}.mp3`;

if (dry) {
  for (const t of lines) console.log(`${fileFor(t)}\t${t}`);
  console.log(`${lines.length} lines, ${lines.join('').length} characters`);
  process.exit(0);
}
const key = process.env.ELEVENLABS_API_KEY;
if (!voiceId || !key) {
  console.error('Needs --voice VOICE_ID and ELEVENLABS_API_KEY in the environment (or --dry-run).');
  process.exit(2);
}

fs.mkdirSync(out, { recursive: true });
const clips = {};
let made = 0;
for (const text of lines) {
  const file = fileFor(text);
  clips[text] = file;
  const dest = path.join(out, file);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) continue;
  // A full stop so every clip ends the same calm way; one seed for the pack.
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify({ text: `${text.charAt(0).toUpperCase()}${text.slice(1)}.`, model_id: model, seed: 7 }),
  });
  if (!res.ok) {
    console.error(`${res.status} for "${text}": ${(await res.text()).slice(0, 300)}`);
    process.exit(1);
  }
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  made++;
  console.log(`ok ${file}`);
}
const manifest = {
  name: label,
  voice_id: voiceId,
  model,
  made: new Date().toISOString().slice(0, 10),
  by: 'ElevenLabs text to speech (tools/make_voicepack.mjs)',
  clips,
};
fs.writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`${made} recorded, ${lines.length - made} already there. Try it: ?voicepack=${name}&voice`);
