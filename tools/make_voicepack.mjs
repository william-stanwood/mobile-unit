#!/usr/bin/env node
// Records a voice pack: every fixed line the app says (js/voice.js
// packPhrases), one clip each, plus the manifest.json the app reads. Run it
// once on a computer with internet; the glasses then play the files offline
// with ?voicepack=NAME.
//
// NVIDIA NIM (Magpie TTS), hosted on build.nvidia.com or your own NIM:
//   NVIDIA_API_KEY=nvapi-... node tools/make_voicepack.mjs --engine nim --voice Magpie-Multilingual.EN-US.Jason
//   node tools/make_voicepack.mjs --engine nim --url http://localhost:9000 --voice ...   (self-hosted, no key)
//   node tools/make_voicepack.mjs --engine nim --list-voices
// ElevenLabs:
//   ELEVENLABS_API_KEY=... node tools/make_voicepack.mjs --engine elevenlabs --voice VOICE_ID
// Either:
//   node tools/make_voicepack.mjs --dry-run      (lists the lines, sends nothing)
//
// Options: --engine nim | elevenlabs (default nim)
//          --voice  the engine's voice name or id (required)
//          --name   pack name: voice/NAME/ (default: butler)
//          --label  what the app shows, e.g. "Jason" (default: the name)
//          --model  ElevenLabs model id (default: eleven_multilingual_v2, the API default)
//          --url    NIM base URL (default: the hosted Magpie TTS function)
//          --lang   NIM language code (default: en-US)
//
// Only the lines' text goes to the engine, never anything the camera sees.
// Clips already in the folder are kept, so a stopped run carries on. With
// ffmpeg installed, NIM's WAV is stored as a 64 kb/s MP3 (a tenth the size).
//
// NIM API: POST {url}/v1/audio/synthesize, multipart form text, language,
// voice, encoding=LINEAR_PCM, sample_rate_hz; returns WAV. GET
// {url}/v1/audio/list_voices. Hosted: Authorization: Bearer $NVIDIA_API_KEY.
// Sources: https://build.nvidia.com/nvidia/magpie-tts-multilingual/api and
// https://docs.nvidia.com/nim/speech/latest/get-started/tutorials/tts.html
// ElevenLabs API: POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id},
// key in the xi-api-key header, JSON {text, model_id, seed}, mp3_44100_128
// (the default). Source:
// https://elevenlabs.io/docs/api-reference/text-to-speech/convert

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packPhrases, packKey } from '../js/voice.js';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : dflt;
};
const dry = args.includes('--dry-run');
const engine = opt('engine', 'nim');
if (!['nim', 'elevenlabs'].includes(engine)) throw new Error('--engine: nim or elevenlabs');
const name = opt('name', 'butler');
if (!/^[a-z0-9_-]{1,40}$/i.test(name)) throw new Error('--name: letters, digits, - and _ only');
const label = opt('label', name);
const model = opt('model', 'eleven_multilingual_v2');
const voiceId = opt('voice', '');
const NIM_HOSTED = 'https://877104f7-e885-42b9-8de8-f6e4c6303969.invocation.api.nvcf.nvidia.com';
const nimUrl = opt('url', NIM_HOSTED).replace(/\/$/, '');
const lang = opt('lang', 'en-US');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'voice', name);

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const ext = engine === 'nim' && !hasFfmpeg ? 'wav' : 'mp3';
const lines = packPhrases();
const fileFor = (text) => `${packKey(text).replace(/ /g, '-')}.${ext}`;
// A capital and a full stop so every clip ends the same calm way.
const sentence = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;

if (dry) {
  for (const t of lines) console.log(`${fileFor(t)}\t${t}`);
  console.log(`${lines.length} lines, ${lines.join('').length} characters`);
  process.exit(0);
}

const nimKey = process.env.NVIDIA_API_KEY;
const nimAuth = nimKey ? { authorization: `Bearer ${nimKey}` } : {};
if (engine === 'nim' && nimUrl === NIM_HOSTED && !nimKey) {
  console.error('The hosted NIM needs NVIDIA_API_KEY (from build.nvidia.com); a self-hosted one: --url http://localhost:9000');
  process.exit(2);
}
if (args.includes('--list-voices')) {
  if (engine !== 'nim') throw new Error('--list-voices: NIM only');
  const res = await fetch(`${nimUrl}/v1/audio/list_voices`, { headers: nimAuth });
  console.log(res.status, await res.text());
  process.exit(res.ok ? 0 : 1);
}
const elKey = process.env.ELEVENLABS_API_KEY;
if (!voiceId || (engine === 'elevenlabs' && !elKey)) {
  console.error(engine === 'nim' ? 'Needs --voice (see --list-voices).' : 'Needs --voice VOICE_ID and ELEVENLABS_API_KEY in the environment.');
  process.exit(2);
}

async function record(text) {
  if (engine === 'elevenlabs') {
    return fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': elKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({ text: sentence(text), model_id: model, seed: 7 }),
    });
  }
  const form = new FormData();
  form.set('text', sentence(text));
  form.set('language', lang);
  form.set('voice', voiceId);
  form.set('encoding', 'LINEAR_PCM');
  form.set('sample_rate_hz', '44100');
  return fetch(`${nimUrl}/v1/audio/synthesize`, { method: 'POST', headers: nimAuth, body: form });
}

fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'voicepack-'));
const clips = {};
let made = 0;
for (const text of lines) {
  const file = fileFor(text);
  clips[text] = file;
  const dest = path.join(out, file);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) continue;
  const res = await record(text);
  if (!res.ok) {
    console.error(`${res.status} for "${text}": ${(await res.text()).slice(0, 300)}`);
    process.exit(1);
  }
  const audio = Buffer.from(await res.arrayBuffer());
  if (engine === 'nim' && ext === 'mp3') {
    const wav = path.join(tmp, 'clip.wav');
    fs.writeFileSync(wav, audio);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', wav, '-ac', '1', '-b:a', '64k', dest]);
  } else {
    fs.writeFileSync(dest, audio);
  }
  made++;
  console.log(`ok ${file}`);
}
fs.rmSync(tmp, { recursive: true, force: true });
const manifest = {
  name: label,
  voice: voiceId,
  engine: engine === 'nim' ? `NVIDIA NIM text to speech (${nimUrl === NIM_HOSTED ? 'build.nvidia.com' : 'self-hosted'}, ${lang})` : `ElevenLabs text to speech (${model})`,
  made: new Date().toISOString().slice(0, 10),
  by: 'tools/make_voicepack.mjs',
  clips,
};
fs.writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`${made} recorded, ${lines.length - made} already there. Try it: ?voicepack=${name}&voice`);
