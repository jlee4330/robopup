// robopup_round_sensors_audio.js

import 'dotenv/config';
import OpenAI from 'openai';
import { spawn } from 'child_process';
import readline from 'readline';
import fs from 'fs';
import path from 'path';
import os from 'os';
import five from 'johnny-five';

const client = new OpenAI();

// ===== OpenAI / 녹음 설정 =====
const MODEL = process.env.OPENAI_EVAL_MODEL || 'gpt-4o-mini';
const SAMPLE_RATE = Number(process.env.INPUT_SAMPLE_RATE_HZ || 16000);
const WAVE_DEVICE = process.env.WAVE_AUDIO_DEVICE || '0';
const RECORD_DIR = path.join(os.tmpdir(), 'robopup-recordings');

const MAX_ROUNDS = 3; // 3라운드 고정

const scores = [];

// emo2vec 사용 여부 (게임 시작 시 사용자가 선택)
let useEmo2vec = true;

// ===== 센서 / 라운드 상태 =====
const ROUND_DURATION_MS = 8000; // 8초
let windowActive = false;
let currentRound = 0;

const metrics = {}; // metrics[round].head / back / butt

function resetMetricsForRound(round) {
  metrics[round] = {
    head: { weakBursts: 0, strongBursts: 0, strokes: 0 },
    back: { weakBursts: 0, strongBursts: 0, strokes: 0 },
    butt: { weakBursts: 0, strongBursts: 0, strokes: 0 },
  };
}

function getMetricsJson(round) {
  const m = metrics[round] || null;
  return JSON.stringify({ round, sensors: m }, null, 2);
}

function printSummary(round) {
  const m = metrics[round];
  console.log(`\n===== Sensor summary for round ${round} =====`);
  console.log(`===== 라운드 ${round} 센서 요약 =====`);

  if (!m) {
    console.log('  No data. / 데이터 없음');
    return;
  }

  for (const name of ['head', 'back', 'butt']) {
    const s = m[name];
    const nameKo = { head: '머리', back: '등', butt: '엉덩이' }[name];
    console.log(
      `  ${name}(${nameKo}): weakTap x${s.weakBursts}, strongTap x${s.strongBursts}, strokes x${s.strokes}`,
    );
  }
}

// ===== 서보 / 취향 (LLM 페르소나 기반) =====

let leftEar = null;

// 기본값은 임시; 나중에 persona.preferences로 덮어쓰기
let preferences = {
  head: { weak: true, strong: false, stroke: true },
  back: { weak: false, strong: true, stroke: false },
  butt: { weak: false, strong: false, stroke: false },
};

function loadPreferencesFromPersona(persona) {
  // persona.preferences 배열 구조:
  // { sensor: 'head'|'back'|'butt', action: 'tap'|'stroke', like: boolean }
  const base = {
    head: { weak: false, strong: false, stroke: false },
    back: { weak: false, strong: false, stroke: false },
    butt: { weak: false, strong: false, stroke: false },
  };

  if (persona && Array.isArray(persona.preferences)) {
    for (const pref of persona.preferences) {
      const sensor = pref.sensor;
      const action = pref.action;
      const like = !!pref.like;
      if (!base[sensor]) continue;

      if (action === 'tap') {
        // tap은 weak/strong 둘 다 같은 부류로 보기
        base[sensor].weak = like;
        base[sensor].strong = like;
      } else if (action === 'stroke') {
        base[sensor].stroke = like;
      }
    }
    preferences = base;
  }
}

function isPreferred(sensorName, type) {
  const p = preferences[sensorName];
  if (!p) return false;
  return !!p[type];
}

// 좋아하는 터치를 정확히 성취했을 때 서보 반응
function reactPreferredTouch() {
  if (!leftEar) return;
  // 기쁜 반응: 빠르게 귀를 흔듦
  leftEar.to(60, 100);
  setTimeout(() => leftEar.to(120, 100), 100);
  setTimeout(() => leftEar.to(60, 100), 200);
  setTimeout(() => leftEar.to(120, 100), 300);
  setTimeout(() => leftEar.to(90, 150), 400);
  console.log('🐕 로보펍이 좋아해요! / RoboPup loves it!');
}

// 점수 기반 서보 반응: 점수가 높을수록 빠르게 흔들림
function reactToScore(score) {
  if (!leftEar) return;
  // score 0~100 → 속도 600ms~100ms (점수 높을수록 빠름)
  const speed = Math.max(100, 600 - score * 5);
  const swings = Math.ceil(score / 20); // 점수 높을수록 더 많이 흔듦 (1~5회)
  
  let delay = 0;
  for (let i = 0; i < swings; i++) {
    setTimeout(() => leftEar.to(60, speed), delay);
    delay += speed;
    setTimeout(() => leftEar.to(120, speed), delay);
    delay += speed;
  }
  setTimeout(() => leftEar.to(90, speed), delay);
}

// ===== Arduino 보드 & 센서 =====

// Mac OS용 (자동 포트 감지)
// const board = new five.Board();

// Windows용 (COM3 포트 명시)
const board = new five.Board({ port: 'COM7' });
let boardReady = false;

board.on('ready', () => {
  console.log('Board ready!');
  boardReady = true;

  leftEar = new five.Servo({
    pin: 9,
    range: [0, 180],
    startAt: 90,
  });

  // 센서 3개: 머리 / 등 / 엉덩이
  createSensor('A0', 'head');
  createSensor('A1', 'back');
  createSensor('A2', 'butt');
});

function waitForBoardReady() {
  if (boardReady) return Promise.resolve();
  return new Promise((resolve) => board.on('ready', resolve));
}

function createSensor(pin, name) {
  const sensor = new five.Sensor({ pin, freq: 20 });

  const TOUCH_THRESHOLD = 100;
  const TAP_MIN_CHANGE = 20;
  const TAP_TIMEOUT = 150;
  const REQUIRED_TAPS = 5;
  const MAX_TAP_INTERVAL = 1000;

  const STROKE_START_THRESHOLD = 250;
  const STROKE_END_THRESHOLD = 150;
  const STROKE_MIN_DURATION = 250;
  const STROKE_FRAMES_REQUIRED = 6;

  const WINDOW_SIZE = 5;
  let recentValues = [];

  let lastValue = 0;
  let lastTapTime = 0;

  let tapCount = 0;
  let tapValues = [];

  let strokeMode = false;
  let strokeCandidateCount = 0;
  let strokeStartTime = 0;

  sensor.on('data', function () {
    if (!windowActive) return;
    const roundMetric = metrics[currentRound];
    if (!roundMetric) return;

    const now = Date.now();
    const raw = this.value;

    // median 필터
    recentValues.push(raw);
    if (recentValues.length > WINDOW_SIZE) recentValues.shift();

    const sorted = [...recentValues].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const value = sorted[mid];

    // 쓰다듬기 감지
    if (!strokeMode) {
      if (value > STROKE_START_THRESHOLD) {
        strokeCandidateCount++;
      } else {
        strokeCandidateCount = 0;
      }

      if (strokeCandidateCount >= STROKE_FRAMES_REQUIRED) {
        strokeMode = true;
        strokeStartTime = now;
        strokeCandidateCount = 0;
      }
    }

    if (strokeMode) {
      if (value < STROKE_END_THRESHOLD) {
        const duration = now - strokeStartTime;
        if (duration >= STROKE_MIN_DURATION) {
          console.log(`\n[${name}] 쓰다듬기 감지 (${duration}ms)\n`);
          roundMetric[name].strokes += 1;

          // 좋아하는 터치 성취 시 서보 반응
          if (isPreferred(name, 'stroke')) {
            reactPreferredTouch();
          }
        }
        strokeMode = false;
      }
      lastValue = value;
      return;
    }

    // 토닥 감지
    if (value < TOUCH_THRESHOLD) {
      lastValue = value;
      return;
    }

    const diff = Math.abs(value - lastValue);
    lastValue = value;

    if (diff < TAP_MIN_CHANGE) return;
    if (now - lastTapTime < TAP_TIMEOUT) return;

    if (tapCount > 0 && now - lastTapTime > MAX_TAP_INTERVAL) {
      tapCount = 0;
      tapValues = [];
    }

    lastTapTime = now;
    tapCount++;
    tapValues.push(value);

    console.log(`[${name}] 토닥 (${tapCount}/5), 값=${value}`);

    if (tapCount < REQUIRED_TAPS) return;

    const avg = tapValues.reduce((a, b) => a + b, 0) / tapValues.length;
    const intensity = avg < 500 ? 'weak' : 'strong';

    console.log(`\n[${name}] 토닥 5회 감지됨 → ${intensity}\n`);

    if (intensity === 'weak') {
      roundMetric[name].weakBursts += 1;
      // 좋아하는 터치 성취 시 서보 반응
      if (isPreferred(name, 'weak')) reactPreferredTouch();
    } else {
      roundMetric[name].strongBursts += 1;
      // 좋아하는 터치 성취 시 서보 반응
      if (isPreferred(name, 'strong')) reactPreferredTouch();
    }

    tapCount = 0;
    tapValues = [];
  });
}

// ===== LLM / emo2vec 유틸 =====

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function ask(prompt) {
  return new Promise((resolve) => rl.question(prompt, resolve));
}

async function ensureRecordDir() {
  await fs.promises.mkdir(RECORD_DIR, { recursive: true });
}

// persona: 성격 및 신체 취향 포함
async function generatePersona() {
  const personaSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      name: { type: 'string' },
      personality_en: { type: 'string' },
      personality_ko: { type: 'string' },
      preferences: {
        type: 'array',
        minItems: 6,
        maxItems: 6,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            sensor: {
              type: 'string',
              enum: ['head', 'back', 'butt'],
            },
            action: {
              type: 'string',
              enum: ['tap', 'stroke'],
            },
            like: {
              type: 'boolean',
            },
          },
          required: ['sensor', 'action', 'like'],
        },
      },
    },
    required: ['name', 'personality_en', 'personality_ko', 'preferences'],
  };

  const completion = await client.chat.completions.create({
    model: MODEL,
    temperature: 0.9,
    messages: [
      {
        role: 'system',
        content: [
          {
            type: 'text',
            text: `You create unique robotic dog personas for a human-robot interaction game.

Output STRICT JSON matching the schema.

Field rules:
- name: A cute, evocative English name for the dog (<= 3 words).
- personality_en: Exactly 2 sentences in English describing the dog's personality. Be creative (e.g., shy, playful, grumpy, affectionate, aloof, energetic, calm, mischievous, etc.).
- personality_ko: The same 2 sentences translated into Korean (한국어).

Touch preference rules (IMPORTANT - MUST FOLLOW EXACTLY):
- There are exactly 6 possible sensor-action pairs:
  sensors: ["head", "back", "butt"]
  actions: ["tap", "stroke"]
- The "preferences" array MUST contain ALL 6 combinations, each once.
- For each object: { "sensor": "...", "action": "...", "like": true|false }.
- EXACTLY 2 of them must have "like": true.
- The remaining 4 MUST have "like": false.
- Choose any 2 combinations to be "like": true.`,
          },
        ],
      },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: 'Generate one fresh RoboPup persona now. Ensure all fields are filled and EXACTLY 2 preferences have "like": true.',
          },
        ],
      },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'robopup_persona',
        strict: true,
        schema: personaSchema,
      },
    },
  });

  const content = completion.choices[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('Persona generation failed: empty response.');
  }

  return JSON.parse(content);
}

// 페르소나 정보를 사용자에게 출력 (영어/한글 이중 출력)
function displayPersona(persona) {
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║              🐕 RoboPup Persona Revealed! 🐕               ║');
  console.log('║              🐕 로보펍 페르소나 공개! 🐕                   ║');
  console.log('╠════════════════════════════════════════════════════════════╣');
  console.log(`║ Name / 이름: ${persona.name.padEnd(45)}║`);
  console.log('╠════════════════════════════════════════════════════════════╣');
  console.log('║ Personality (EN):                                          ║');
  
  // 영어 성격 설명
  const personalityEnLines = wrapText(persona.personality_en, 58);
  for (const line of personalityEnLines) {
    console.log(`║ ${line.padEnd(59)}║`);
  }
  
  console.log('╠════════════════════════════════════════════════════════════╣');
  console.log('║ 성격 (KO):                                                 ║');
  
  // 한글 성격 설명
  const personalityKoLines = wrapText(persona.personality_ko, 58);
  for (const line of personalityKoLines) {
    console.log(`║ ${line.padEnd(59)}║`);
  }
  
  console.log('╠════════════════════════════════════════════════════════════╣');
  console.log('║ Touch Preferences / 터치 취향:                             ║');
  
  const likedTouches = persona.preferences.filter(p => p.like);
  const dislikedTouches = persona.preferences.filter(p => !p.like);
  
  // 신체부위 한글 매핑
  const sensorKo = { head: '머리', back: '등', butt: '엉덩이' };
  const actionKo = { tap: '토닥', stroke: '쓰다듬기' };
  
  console.log('║   ❤️  Likes / 좋아함:                                       ║');
  for (const pref of likedTouches) {
    const touchDescEn = `${pref.sensor} - ${pref.action}`;
    const touchDescKo = `${sensorKo[pref.sensor]} - ${actionKo[pref.action]}`;
    console.log(`║      • ${touchDescEn} (${touchDescKo})`.padEnd(60) + '║');
  }
  
  console.log('║   💔 Dislikes / 싫어함:                                     ║');
  for (const pref of dislikedTouches) {
    const touchDescEn = `${pref.sensor} - ${pref.action}`;
    const touchDescKo = `${sensorKo[pref.sensor]} - ${actionKo[pref.action]}`;
    console.log(`║      • ${touchDescEn} (${touchDescKo})`.padEnd(60) + '║');
  }
  
  console.log('╚════════════════════════════════════════════════════════════╝');
  console.log('\n🎮 Your goal: Interact with RoboPup based on its personality');
  console.log('   and touch preferences. Speak sweetly and touch appropriately!');
  console.log('🎮 목표: 로보펍의 성격과 터치 취향에 맞춰 상호작용하세요.');
  console.log('   다정하게 말하고 적절하게 터치해주세요!\n');
}

// 텍스트를 지정된 너비로 줄바꿈
function wrapText(text, maxWidth) {
  const words = text.split(' ');
  const lines = [];
  let currentLine = '';
  
  for (const word of words) {
    if ((currentLine + ' ' + word).trim().length <= maxWidth) {
      currentLine = (currentLine + ' ' + word).trim();
    } else {
      if (currentLine) lines.push(currentLine);
      currentLine = word;
    }
  }
  if (currentLine) lines.push(currentLine);
  
  return lines;
}

function buildEvaluationSchema(totalRounds) {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      round: { type: 'integer', minimum: 1, maximum: totalRounds },
      score: { type: 'integer', minimum: 0, maximum: 100 },
      reason_en: { type: 'string' },
      reason_ko: { type: 'string' },
      coaching_en: { type: 'string' },
      coaching_ko: { type: 'string' },
    },
    required: ['round', 'score', 'reason_en', 'reason_ko', 'coaching_en', 'coaching_ko'],
  };
}

function buildBaseInstructions(totalRounds, persona, withEmotion) {
  const prefJson = JSON.stringify(persona.preferences, null, 2);
  
  // 좋아하는 터치 목록 생성
  const likedTouches = persona.preferences
    .filter(p => p.like)
    .map(p => `${p.sensor}-${p.action}`)
    .join(', ') || 'none';

  // emo2vec 사용 여부에 따라 가중치 조정
  const speechWeight = withEmotion ? 40 : 50;
  const emotionWeight = withEmotion ? 20 : 0;
  const touchWeight = withEmotion ? 40 : 50;

  let scoringSection = '';
  if (withEmotion) {
    scoringSection = `
═══════════════════════════════════════════════════════════════
SCORING WEIGHT DISTRIBUTION (MUST FOLLOW STRICTLY):
═══════════════════════════════════════════════════════════════
When calculating the final score (0-100), use this exact weighting:

1. Speech Content (Whisper transcript) - ${speechWeight}% weight
   - Evaluate the sweetness, affection, and appropriateness of what the player says
   - Consider vocabulary, tone of speech, and how well they address you as a dog

2. Emotion (emo2vec analysis) - ${emotionWeight}% weight
   - Consider the detected emotional tone from voice
   - Positive emotions (happy, affectionate) should contribute positively
   - Negative emotions should lower this component

3. Touch Behavior (sensor data) - ${touchWeight}% weight
   - Compare the touch sensor logs against your preferences
   - Touches matching "like": true entries contribute positively
   - Touches matching "like": false entries contribute negatively or neutrally
   - Consider both frequency and appropriateness of touches

Calculate each component separately, then combine:
Final Score = (Speech Score × 0.4) + (Emotion Score × 0.2) + (Touch Score × 0.4)
═══════════════════════════════════════════════════════════════

For every round:
- Analyze the supplied audio transcript (${speechWeight}% weight).
- Analyze the emotion summary from emo2vec (${emotionWeight}% weight).
- Analyze the touch sensor logs for head/back/butt taps and strokes (${touchWeight}% weight).
- Score from 0 to 100 based on the weighted combination above.
- Provide reason and coaching in BOTH English and Korean.

Output rules:
- reason_en: Short explanation in English referencing all three modalities.
- reason_ko: Same explanation translated to Korean (한국어).`;
  } else {
    scoringSection = `
═══════════════════════════════════════════════════════════════
SCORING WEIGHT DISTRIBUTION (MUST FOLLOW STRICTLY):
═══════════════════════════════════════════════════════════════
When calculating the final score (0-100), use this exact weighting:

1. Speech Content (Whisper transcript) - ${speechWeight}% weight
   - Evaluate the sweetness, affection, and appropriateness of what the player says
   - Consider vocabulary, tone of speech, and how well they address you as a dog

2. Touch Behavior (sensor data) - ${touchWeight}% weight
   - Compare the touch sensor logs against your preferences
   - Touches matching "like": true entries contribute positively
   - Touches matching "like": false entries contribute negatively or neutrally
   - Consider both frequency and appropriateness of touches

Calculate each component separately, then combine:
Final Score = (Speech Score × 0.5) + (Touch Score × 0.5)
═══════════════════════════════════════════════════════════════

For every round:
- Analyze the supplied audio transcript (${speechWeight}% weight).
- Analyze the touch sensor logs for head/back/butt taps and strokes (${touchWeight}% weight).
- Score from 0 to 100 based on the weighted combination above.
- Provide reason and coaching in BOTH English and Korean.

Output rules:
- reason_en: Short explanation in English referencing both modalities (speech and touch).
- reason_ko: Same explanation translated to Korean (한국어).`;
  }

  return `
You are RoboPup, a robotic dog with a distinct personality. The player already knows your persona and preferences.

Your Persona:
- Name: ${persona.name}
- Personality (EN): ${persona.personality_en}
- Personality (KO): ${persona.personality_ko}

Your Touch Preferences (JSON):
${prefJson}

Liked touches (EXACTLY 2): ${likedTouches}
${scoringSection}
- coaching_en: One-sentence hint in English, speaking as the dog in first person.
- coaching_ko: Same coaching translated to Korean (한국어).

Coaching line rules:
- Always use "I" / "my" as if you are the dog (e.g., "I felt...", "My ears almost flapped when...").
- The coaching should feel like a gentle hint based on your personality.
- Softly describe what moments felt especially nice or uncomfortable to you this round.
- The tone should match your personality (${persona.name}).
- Keep it to exactly one short sentence per language.

Respond strictly as JSON:
{
  "round": <number>,
  "score": <integer 0-100>,
  "reason_en": "<English explanation>",
  "reason_ko": "<한국어 설명>",
  "coaching_en": "<one-sentence English hint>",
  "coaching_ko": "<한 문장 한국어 힌트>"
}

This is a solo interaction game. The player is trying to interact well with you based on your known personality and preferences.
Do not output additional text besides the JSON object.
`.trim();
}

// emotion2vec summary
function extractEnglishLabel(label) {
  if (typeof label !== 'string') return String(label || '');
  const parts = label.split('/');
  const last = parts[parts.length - 1];
  return last.trim();
}

function summarizeEmotion(info) {
  if (
    !info ||
    !Array.isArray(info.labels) ||
    !Array.isArray(info.scores) ||
    info.labels.length === 0 ||
    info.scores.length === 0
  ) {
    return 'Primary emotion: unknown (0.00)';
  }

  const labels = info.labels;
  const emoScores = info.scores;

  let maxIdx = 0;
  let maxScore = emoScores[0];
  for (let i = 1; i < emoScores.length; i += 1) {
    if (emoScores[i] > maxScore) {
      maxScore = emoScores[i];
      maxIdx = i;
    }
  }

  const primaryRawLabel = labels[maxIdx];
  const primary = extractEnglishLabel(primaryRawLabel);

  return `Primary emotion: ${primary} (${maxScore.toFixed(2)})`;
}

// emo2vec.py 호출
function analyzeEmotion(audioPath) {
  return new Promise((resolve, reject) => {
    const proc = spawn('python', ['emo2vec.py', audioPath]);
    let out = '';
    let err = '';

    proc.stdout.on('data', (chunk) => {
      out += chunk.toString();
    });

    proc.stderr.on('data', (chunk) => {
      err += chunk.toString();
    });

    proc.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(err || `emotion2vec exit code ${code}`));
      }

      const trimmed = out.trim();
      const lines = trimmed
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      let jsonLine = null;
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i];
        if (line.startsWith('{') || line.startsWith('[')) {
          jsonLine = line;
          break;
        }
      }

      if (!jsonLine) {
        return reject(
          new Error(
            `No JSON found in emo2vec output.\nRaw stdout:\n${trimmed}`,
          ),
        );
      }

      try {
        const parsed = JSON.parse(jsonLine);
        resolve(parsed);
      } catch (e) {
        reject(
          new Error(
            `Failed to parse emo2vec JSON: ${e.message}\nJSON line: ${jsonLine}`,
          ),
        );
      }
    });
  });
}

// Whisper
async function transcribeAudio(filePath) {
  const response = await client.audio.transcriptions.create({
    file: fs.createReadStream(filePath),
    model: 'whisper-1',
    response_format: 'text',
  });

  const transcript =
    typeof response === 'string'
      ? response.trim()
      : (response?.text || '').trim();

  console.log('[Transcription]', transcript);
  return transcript;
}

// 라운드별 audio + sensor 8초 캡쳐
function getSoxArgs(outputPath) {
  if (process.platform === 'win32') {
    return [
      '-t',
      'waveaudio',
      WAVE_DEVICE,
      '-r',
      String(SAMPLE_RATE),
      '-c',
      '1',
      '-b',
      '16',
      '-e',
      'signed-integer',
      outputPath,
    ];
  }
  return [
    '-d',
    '-r',
    String(SAMPLE_RATE),
    '-c',
    '1',
    '-b',
    '16',
    '-e',
    'signed-integer',
    outputPath,
  ];
}

async function captureAudioWithSensors(round) {
  await ensureRecordDir();
  const filePath = path.join(
    RECORD_DIR,
    `round-${round}-${Date.now()}.wav`,
  );

  console.log(`\nRound ${round}: Press Enter to START recording.`);
  console.log(`라운드 ${round}: Enter를 눌러 녹음을 시작하세요.`);
  await ask('');
  console.log('🎙️ Recording... Press Enter again to STOP.');
  console.log('🎙️ 녹음 중... Enter를 다시 눌러 종료하세요.');

  currentRound = round;
  resetMetricsForRound(round);
  windowActive = true;

  const sox = spawn('sox', getSoxArgs(filePath));

  sox.stderr.on('data', (chunk) => {
    const message = chunk.toString().trim();
    if (message) {
      console.error('SoX:', message);
    }
  });

  sox.on('error', (error) => {
    console.error('Failed to start SoX:', error);
  });

  return new Promise((resolve) => {
    let finished = false;

    const finish = async () => {
      if (finished) return;
      finished = true;

      windowActive = false;
      console.log(`\n=== Round ${round} recording ended ===`);
      console.log(`=== 라운드 ${round} 녹음 종료 ===`);
      printSummary(round);

      let fileStats = null;
      try {
        fileStats = await fs.promises.stat(filePath);
      } catch (error) {
        console.error('Failed to access recorded file:', error);
      }

      if (!fileStats || fileStats.size === 0) {
        console.log('No audio captured. / 오디오가 캡처되지 않았습니다.');
        await fs.promises.unlink(filePath).catch(() => {});
        resolve(null);
      } else {
        resolve(filePath);
      }
    };

    // 사용자가 Enter를 누르면 녹음 종료
    ask('').then(() => {
      try {
        sox.kill('SIGINT');
      } catch {
        // ignore
      }
    });

    sox.on('close', finish);
  });
}

// 간단 히스토리 포맷
function formatHistoryForModel(history) {
  if (!history.length) {
    return 'No previous rounds yet.';
  }

  return history
    .map((entry) => {
      const clippedTranscript =
        entry.transcript.length > 200
          ? `${entry.transcript.slice(0, 200)}…`
          : entry.transcript;
      return [
        `Round ${entry.round}`,
        `Transcript: ${clippedTranscript || '(silence)'}`,
        `Score: ${entry.score} | Reason: ${entry.reason}`,
        entry.emotionSummary ? `Emotion summary: ${entry.emotionSummary}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');
}

// LLM 평가 (센서 JSON 추가 + coaching)
async function evaluateRound(
  round,
  transcript,
  instructions,
  evaluationSchema,
  history,
  emotionSummary,
  sensorJson,
) {
  const messages = [
    {
      role: 'system',
      content: [{ type: 'text', text: instructions }],
    },
  ];

  if (history.length > 0) {
    messages.push({
      role: 'user',
      content: [
        {
          type: 'text',
          text: `Previous round context:\n${formatHistoryForModel(history)}`,
        },
      ],
    });
  }

  const safeSummary =
    typeof emotionSummary === 'string' && emotionSummary.trim()
      ? emotionSummary.trim()
      : 'Primary emotion: unknown (0.00)';

  const safeSensor =
    typeof sensorJson === 'string' && sensorJson.trim()
      ? sensorJson
      : '{}';

  // emo2vec 사용 여부에 따라 메시지 구성
  let evaluationText = '';
  if (useEmo2vec) {
    evaluationText =
      `Round ${round}.\n\n` +
      `=== MODALITY 1: Speech Content (40% weight) ===\n` +
      `Transcript:\n${transcript}\n\n` +
      `=== MODALITY 2: Emotion (20% weight) ===\n` +
      `Detected speech emotion (emo2vec):\n${safeSummary}\n\n` +
      `=== MODALITY 3: Touch Behavior (40% weight) ===\n` +
      `Touch sensor logs (JSON for head/back/butt):\n${safeSensor}\n\n` +
      `Evaluate the interaction quality using the 4:2:4 weighting. JSON only.`;
  } else {
    evaluationText =
      `Round ${round}.\n\n` +
      `=== MODALITY 1: Speech Content (50% weight) ===\n` +
      `Transcript:\n${transcript}\n\n` +
      `=== MODALITY 2: Touch Behavior (50% weight) ===\n` +
      `Touch sensor logs (JSON for head/back/butt):\n${safeSensor}\n\n` +
      `Evaluate the interaction quality using the 5:5 weighting. JSON only.`;
  }

  messages.push({
    role: 'user',
    content: [
      {
        type: 'text',
        text: evaluationText,
      },
    ],
  });

  const completion = await client.chat.completions.create({
    model: MODEL,
    temperature: 0.6,
    messages,
    presence_penalty: 0,
    frequency_penalty: 0,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'robopup_turn',
        strict: true,
        schema: evaluationSchema,
      },
    },
  });

  const message = completion.choices[0]?.message;
  const content = message?.content;

  if (typeof content !== 'string' || !content.trim()) {
    console.dir(message, { depth: null });
    throw new Error('Model returned no text content.');
  }

  const parsed = JSON.parse(content);
  parsed._emotionSummary = safeSummary;
  return parsed;
}

function displayResult(payload) {
  const { round, score, reason_en, reason_ko, coaching_en, coaching_ko, _emotionSummary } = payload;

  console.log('\n┌────────────────────────────────────────────────────────────┐');
  console.log(`│ 🎯 Round ${round} Results / 라운드 ${round} 결과                        │`);
  console.log('├────────────────────────────────────────────────────────────┤');
  console.log(`│ Score / 점수: ${score} / 100                                     │`);
  console.log('├────────────────────────────────────────────────────────────┤');
  console.log('│ Reason (EN):                                               │');
  const reasonEnLines = wrapText(reason_en, 58);
  for (const line of reasonEnLines) {
    console.log(`│ ${line.padEnd(59)}│`);
  }
  console.log('├────────────────────────────────────────────────────────────┤');
  console.log('│ 이유 (KO):                                                 │');
  const reasonKoLines = wrapText(reason_ko, 58);
  for (const line of reasonKoLines) {
    console.log(`│ ${line.padEnd(59)}│`);
  }
  if (useEmo2vec && _emotionSummary) {
    console.log('├────────────────────────────────────────────────────────────┤');
    console.log(`│ Emotion / 감정: ${_emotionSummary.padEnd(42)}│`);
  }
  if (coaching_en && coaching_ko) {
    console.log('├────────────────────────────────────────────────────────────┤');
    console.log('│ 🐕 Pup says (EN):                                          │');
    const coachingEnLines = wrapText(coaching_en, 58);
    for (const line of coachingEnLines) {
      console.log(`│ ${line.padEnd(59)}│`);
    }
    console.log('│ 🐕 강아지가 말해요 (KO):                                   │');
    const coachingKoLines = wrapText(coaching_ko, 58);
    for (const line of coachingKoLines) {
      console.log(`│ ${line.padEnd(59)}│`);
    }
  }
  console.log('└────────────────────────────────────────────────────────────┘');

  if (typeof score === 'number') {
    scores.push(score);
    // 점수에 따라 서보 모터 반응
    reactToScore(score);
  }
}

// ===== 메인 루프 =====

async function main() {
  console.log('\n🐕 Welcome to RoboPup Interaction Game! 🐕');
  console.log('🐕 로보펍 인터랙션 게임에 오신 것을 환영합니다! 🐕');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  
  // emo2vec 사용 여부 선택
  console.log('\n📊 Do you want to use emotion analysis (emo2vec)?');
  console.log('📊 감정 분석(emo2vec)을 사용하시겠습니까?');
  console.log('   [Y/Yes] Use emotion analysis (3 modalities: Speech 40% + Emotion 20% + Touch 40%)');
  console.log('   [N/No]  Skip emotion analysis (2 modalities: Speech 50% + Touch 50%)');
  console.log('');
  
  const emoChoice = await ask('Enter Y or N / Y 또는 N 입력: ');
  const normalizedChoice = emoChoice.trim().toLowerCase();
  
  if (normalizedChoice === 'y' || normalizedChoice === 'yes') {
    useEmo2vec = true;
    console.log('\n✅ Emotion analysis enabled (emo2vec ON)');
    console.log('✅ 감정 분석 활성화됨 (emo2vec 사용)\n');
  } else {
    useEmo2vec = false;
    console.log('\n❌ Emotion analysis disabled (emo2vec OFF)');
    console.log('❌ 감정 분석 비활성화됨 (emo2vec 미사용)\n');
  }
  
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('Generating your RoboPup persona...\n');

  const persona = await generatePersona();
  loadPreferencesFromPersona(persona);
  
  // 페르소나를 게임 시작 전에 사용자에게 공개
  displayPersona(persona);

  await waitForBoardReady();

  const evaluationSchema = buildEvaluationSchema(MAX_ROUNDS);
  const instructions = buildBaseInstructions(MAX_ROUNDS, persona, useEmo2vec);

  const history = [];

  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`📍 Round ${round} of ${MAX_ROUNDS}`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    const audioPath = await captureAudioWithSensors(round, 'player');
    if (!audioPath) {
      console.log('Skipping this round (no audio).');
      continue;
    }

    const sensorJson = getMetricsJson(round);

    let transcript = '';
    let emotionInfo = null;
    let emotionSummary = '';

    try {
      // emo2vec 사용 시에만 감정 분석 수행
      if (useEmo2vec) {
        emotionInfo = await analyzeEmotion(audioPath);
        emotionSummary = summarizeEmotion(emotionInfo);
        console.log('[Emotion2Vec]', emotionSummary);
      } else {
        console.log('[Emotion2Vec] Skipped (disabled)');
        emotionSummary = '';
      }

      transcript = await transcribeAudio(audioPath);
    } catch (error) {
      console.error('Analysis failed:', error);
      await fs.promises.unlink(audioPath).catch(() => {});
      continue;
    }

    await fs.promises.unlink(audioPath).catch(() => {});

    if (!transcript) {
      console.log('No speech detected for this round.');
      continue;
    }

    try {
      const result = await evaluateRound(
        round,
        transcript,
        instructions,
        evaluationSchema,
        history,
        emotionSummary,
        sensorJson,
      );

      history.push({
        round,
        transcript,
        emotionSummary,
        score: result.score,
        reason: result.reason_en,
      });

      displayResult(result);
    } catch (error) {
      console.error('Evaluation failed:', error);
    }
  }

  // 최종 결과 요약
  console.log('\n╔════════════════════════════════════════════════════════════╗');
  console.log('║                    🏆 GAME COMPLETE! 🏆                    ║');
  console.log('╠════════════════════════════════════════════════════════════╣');
  
  if (scores.length > 0) {
    const avgScore = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    const maxScore = Math.max(...scores);
    const minScore = Math.min(...scores);
    
    console.log(`║ Rounds Played: ${scores.length}                                          ║`);
    console.log(`║ Average Score: ${avgScore} / 100                                    ║`);
    console.log(`║ Best Round: ${maxScore} / 100                                       ║`);
    console.log(`║ Lowest Round: ${minScore} / 100                                     ║`);
    console.log('╠════════════════════════════════════════════════════════════╣');
    
    // 최종 평가 메시지
    let finalMessage = '';
    if (avgScore >= 80) {
      finalMessage = '🌟 Amazing! You truly understand this pup!';
    } else if (avgScore >= 60) {
      finalMessage = '👍 Good job! The pup enjoyed your company.';
    } else if (avgScore >= 40) {
      finalMessage = '🤔 Not bad, but there\'s room to improve.';
    } else {
      finalMessage = '💪 Keep trying! Every pup is unique.';
    }
    console.log(`║ ${finalMessage.padEnd(59)}║`);
  } else {
    console.log('║ No rounds completed.                                       ║');
  }
  
  console.log('╚════════════════════════════════════════════════════════════╝');
  console.log('\n🐕 Thanks for playing with RoboPup! See you next time! 🐕\n');

  rl.close();
}

main().catch((error) => {
  console.error('Fatal error:', error);
  rl.close();
  process.exit(1);
});
