// robopup_round_sensors_audio.js (Modified for no-Arduino/Simulation)

import "dotenv/config";
import OpenAI from "openai";
import { spawn } from "child_process";
import readline from "readline";
import fs from "fs";
import path from "path";
import os from "os";
import five from "johnny-five"; // Removed Johnny-Five
import http from "http";
import express from "express";
import { Server } from "socket.io";

const client = new OpenAI();

// ===== OpenAI / 녹음 설정 =====
const MODEL = process.env.OPENAI_EVAL_MODEL || "gpt-4o-mini";
const SAMPLE_RATE = Number(process.env.INPUT_SAMPLE_RATE_HZ || 16000);
const WAVE_DEVICE = process.env.WAVE_AUDIO_DEVICE || "0";
const RECORD_DIR = path.join(os.tmpdir(), "robopup-recordings");

const MAX_ROUNDS = 3;

const scores = [];

// emo2vec 사용 여부 (게임 시작 시 사용자가 선택)
let useEmo2vec = true;

// ===== 센서 / 라운드 상태 (시뮬레이션 모드) =====
const ROUND_DURATION_MS = 8000;
let windowActive = false;
let currentRound = 0;

const metrics = {};

// ==================socket========================

const app = express();
const server = http.createServer(app);
// 프론트엔드가 접속할 수 있도록 CORS 설정 (필요에 따라 수정)
const io = new Server(server, {
  cors: {
    origin: "*", // 모든 오리진 허용 (개발용)
    methods: ["GET", "POST"],
  },
});

let socketIoClient = null; // 연결된 클라이언트 소켓을 저장할 변수

io.on("connection", (socket) => {
  console.log(`\n[Socket.IO] Client connected: ${socket.id}`);
  socketIoClient = socket; // 연결된 소켓 저장

  socket.on("disconnect", () => {
    console.log(`\n[Socket.IO] Client disconnected: ${socket.id}`);
    socketIoClient = null;
  });

  // 클라이언트로부터 메시지를 수신하는 예시
  // socket.on('clientMessage', (data) => {
  //     console.log('Message from client:', data);
  // });
});

// HTTP 서버 시작 (main() 함수 호출 직전에 추가)
const PORT = process.env.SOCKET_PORT || 3000;
server.listen(PORT, () => {
  console.log(`[Socket.IO] Server listening on port ${PORT}`);
});

// ==================socket========================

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
  console.log(`\n===== Sensor summary for round ${round} (Simulation) =====`);
  console.log(`===== 라운드 ${round} 센서 요약 (시뮬레이션) =====`);

  if (!m) {
    console.log("  No data. / 데이터 없음");
    return;
  }

  for (const name of ["head", "back", "butt"]) {
    const s = m[name];
    const nameKo = { head: "머리", back: "등", butt: "엉덩이" }[name];
    console.log(
      `  ${name}(${nameKo}): weakTap x${s.weakBursts}, strongTap x${s.strongBursts}, strokes x${s.strokes}`
    );
  }
}

// ===== 서보 / 취향 (더미 함수) =====

let leftEar = null; // Removed

let preferences = {
  head: { weak: true, strong: false, stroke: true },
  back: { weak: false, strong: true, stroke: false },
  butt: { weak: false, strong: false, stroke: false },
};

function loadPreferencesFromPersona(persona) {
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

      if (action === "tap") {
        base[sensor].weak = like;
        base[sensor].strong = like;
      } else if (action === "stroke") {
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

// 좋아하는 터치를 정확히 성취했을 때 서보 반응 (더미)
// function reactPreferredTouch() {
//   console.log(
//     "🐕 로보펍이 좋아해요! (서보 반응 시뮬레이션) / RoboPup loves it! (Servo sim)"
//   );
// }

function reactPreferredTouch() {
  if (!leftEar) return;
  // 기쁜 반응: 빠르게 귀를 흔듦
  leftEar.to(60, 80);
  setTimeout(() => leftEar.to(120, 100), 100);
  setTimeout(() => leftEar.to(60, 100), 200);
  setTimeout(() => leftEar.to(120, 100), 300);
  setTimeout(() => leftEar.to(90, 150), 400);
  console.log("🐕 로보펍이 좋아해요! / RoboPup loves it!");
}

// 점수 기반 서보 반응 (더미)
// function reactToScore(score) {
//   console.log(`[Servo Sim] 점수 ${score} 기반 반응 (귀 흔들림 시뮬레이션)`);
// }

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

// ===== Arduino 보드 & 센서 (제거됨) =====

// Board/Sensor logic removed. Data will be static in captureAudioWithSensors.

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

async function generatePersona() {
  const personaSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string" },
      personality_en: { type: "string" },
      personality_ko: { type: "string" },
      preferences: {
        type: "array",
        minItems: 6,
        maxItems: 6,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            sensor: {
              type: "string",
              enum: ["head", "back", "butt"],
            },
            action: {
              type: "string",
              enum: ["tap", "stroke"],
            },
            like: {
              type: "boolean",
            },
          },
          required: ["sensor", "action", "like"],
        },
      },
    },
    required: ["name", "personality_en", "personality_ko", "preferences"],
  };

  const completion = await client.chat.completions.create({
    model: MODEL,
    temperature: 0.9,
    messages: [
      {
        role: "system",
        content: [
          {
            type: "text",
            text: `You create unique robotic dog personas for a human-robot interaction game.

Output STRICT JSON matching the schema.

Field rules:
- name: A cute, evocative English name for the dog (<= 3 words).
- personality_en: Exactly 2 sentences in English describing the dog's personality.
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
        role: "user",
        content: [
          {
            type: "text",
            text: 'Generate one fresh RoboPup persona now. Ensure all fields are filled and EXACTLY 2 preferences have "like": true.',
          },
        ],
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "robopup_persona",
        strict: true,
        schema: personaSchema,
      },
    },
  });

  const content = completion.choices[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Persona generation failed: empty response.");
  }

  socketIoClient.emit("persona", JSON.parse(content).personality_en);

  return JSON.parse(content);
}

function displayPersona(persona) {
  console.log(
    "\n╔════════════════════════════════════════════════════════════╗"
  );
  console.log("║              🐕 RoboPup Persona Revealed! 🐕               ║");
  console.log("║              🐕 로보펍 페르소나 공개! 🐕                   ║");
  console.log("╠════════════════════════════════════════════════════════════╣");
  console.log(`║ Name / 이름: ${persona.name.padEnd(45)}║`);
  console.log("╠════════════════════════════════════════════════════════════╣");
  console.log("║ Personality (EN):                                          ║");

  const personalityEnLines = wrapText(persona.personality_en, 58);
  for (const line of personalityEnLines) {
    console.log(`║ ${line.padEnd(59)}║`);
  }

  console.log("╠════════════════════════════════════════════════════════════╣");
  console.log("║ 성격 (KO):                                                 ║");

  const personalityKoLines = wrapText(persona.personality_ko, 58);
  for (const line of personalityKoLines) {
    console.log(`║ ${line.padEnd(59)}║`);
  }

  console.log("╠════════════════════════════════════════════════════════════╣");
  console.log("║ Touch Preferences / 터치 취향:                             ║");

  const likedTouches = persona.preferences.filter((p) => p.like);
  const dislikedTouches = persona.preferences.filter((p) => !p.like);

  const sensorKo = { head: "머리", back: "등", butt: "엉덩이" };
  const actionKo = { tap: "토닥", stroke: "쓰다듬기" };

  console.log(
    "║   ❤️  Likes / 좋아함:                                       ║"
  );
  for (const pref of likedTouches) {
    const touchDescEn = `${pref.sensor} - ${pref.action}`;
    const touchDescKo = `${sensorKo[pref.sensor]} - ${actionKo[pref.action]}`;
    console.log(`║      • ${touchDescEn} (${touchDescKo})`.padEnd(60) + "║");
  }

  console.log(
    "║   💔 Dislikes / 싫어함:                                     ║"
  );
  for (const pref of dislikedTouches) {
    const touchDescEn = `${pref.sensor} - ${pref.action}`;
    const touchDescKo = `${sensorKo[pref.sensor]} - ${actionKo[pref.action]}`;
    console.log(`║      • ${touchDescEn} (${touchDescKo})`.padEnd(60) + "║");
  }

  console.log("╚════════════════════════════════════════════════════════════╝");
  console.log("\n🎮 Your goal: Interact with RoboPup based on its personality");
  console.log(
    "   and touch preferences. Speak sweetly and touch appropriately!"
  );
  console.log("🎮 목표: 로보펍의 성격과 터치 취향에 맞춰 상호작용하세요.");
  console.log("   다정하게 말하고 적절하게 터치해주세요!\n");
}

function wrapText(text, maxWidth) {
  const words = text.split(" ");
  const lines = [];
  let currentLine = "";

  for (const word of words) {
    if ((currentLine + " " + word).trim().length <= maxWidth) {
      currentLine = (currentLine + " " + word).trim();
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
    type: "object",
    additionalProperties: false,
    properties: {
      round: { type: "integer", minimum: 1, maximum: totalRounds },
      score: { type: "integer", minimum: 0, maximum: 100 },
      reason_en: { type: "string" },
      reason_ko: { type: "string" },
      coaching_en: { type: "string" },
      coaching_ko: { type: "string" },
    },
    required: [
      "round",
      "score",
      "reason_en",
      "reason_ko",
      "coaching_en",
      "coaching_ko",
    ],
  };
}

function buildBaseInstructions(totalRounds, persona, withEmotion) {
  const prefJson = JSON.stringify(persona.preferences, null, 2);

  const likedTouches =
    persona.preferences
      .filter((p) => p.like)
      .map((p) => `${p.sensor}-${p.action}`)
      .join(", ") || "none";

  const speechWeight = withEmotion ? 40 : 50;
  const emotionWeight = withEmotion ? 20 : 0;
  const touchWeight = withEmotion ? 40 : 50;

  let scoringSection = "";
  if (withEmotion) {
    scoringSection = `
═══════════════════════════════════════════════════════════════
SCORING WEIGHT DISTRIBUTION (MUST FOLLOW STRICTLY):
═══════════════════════════════════════════════════════════════
Final Score = (Speech Score × 0.4) + (Emotion Score × 0.2) + (Touch Score × 0.4)
Touch Score: Compare sensor logs against your preferences.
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
Final Score = (Speech Score × 0.5) + (Touch Score × 0.5)
Touch Score: Compare sensor logs against your preferences.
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
- Always use "I" / "my" as if you are the dog.
- The coaching should feel like a gentle hint based on your personality.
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

This is a solo interaction game.
Do not output additional text besides the JSON object.
`.trim();
}

function extractEnglishLabel(label) {
  if (typeof label !== "string") return String(label || "");
  const parts = label.split("/");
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
    return "Primary emotion: unknown (0.00)";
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

function analyzeEmotion(audioPath) {
  return new Promise((resolve, reject) => {
    const proc = spawn("python", ["emo2vec.py", audioPath]);
    let out = "";
    let err = "";

    proc.stdout.on("data", (chunk) => {
      out += chunk.toString();
    });

    proc.stderr.on("data", (chunk) => {
      err += chunk.toString();
    });

    proc.on("close", (code) => {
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
        if (line.startsWith("{") || line.startsWith("[")) {
          jsonLine = line;
          break;
        }
      }

      if (!jsonLine) {
        return reject(
          new Error(`No JSON found in emo2vec output.\nRaw stdout:\n${trimmed}`)
        );
      }

      try {
        const parsed = JSON.parse(jsonLine);
        resolve(parsed);
      } catch (e) {
        reject(
          new Error(
            `Failed to parse emo2vec JSON: ${e.message}\nJSON line: ${jsonLine}`
          )
        );
      }
    });
  });
}

async function transcribeAudio(filePath) {
  const response = await client.audio.transcriptions.create({
    file: fs.createReadStream(filePath),
    model: "whisper-1",
    response_format: "text",
  });

  const transcript =
    typeof response === "string"
      ? response.trim()
      : (response?.text || "").trim();

  console.log("[Transcription]", transcript);
  return transcript;
}

function getSoxArgs(outputPath) {
  if (process.platform === "win32") {
    return [
      "-t",
      "waveaudio",
      WAVE_DEVICE,
      "-r",
      String(SAMPLE_RATE),
      "-c",
      "1",
      "-b",
      "16",
      "-e",
      "signed-integer",
      outputPath,
    ];
  }
  return [
    "-d",
    "-r",
    String(SAMPLE_RATE),
    "-c",
    "1",
    "-b",
    "16",
    "-e",
    "signed-integer",
    outputPath,
  ];
}

async function captureAudioWithSensors(round) {
  await ensureRecordDir();
  const filePath = path.join(RECORD_DIR, `round-${round}-${Date.now()}.wav`);

  // console.log(`\nRound ${round}: Press Enter to START recording.`);
  // console.log(`라운드 ${round}: Enter를 눌러 녹음을 시작하세요.`);
  // await ask("");
  // console.log("🎙️ Recording... Press Enter again to STOP.");
  // console.log("🎙️ 녹음 중... Enter를 다시 눌러 종료하세요.");
  await waitForSocketEvent("inputStart");
  currentRound = round;
  resetMetricsForRound(round);
  windowActive = true;

  const sox = spawn("sox", getSoxArgs(filePath));

  sox.stderr.on("data", (chunk) => {
    const message = chunk.toString().trim();
    if (message) {
      console.error("SoX:", message);
    }
  });

  sox.on("error", (error) => {
    console.error("Failed to start SoX:", error);
  });

  return new Promise((resolve) => {
    let finished = false;

    const finish = async () => {
      if (finished) return;
      finished = true;

      windowActive = false;

      // HACK: 시뮬레이션 센서 데이터 주입
      // Arduino 연결이 없을 때 고정된 더미 데이터 사용 (모든 값 0)
      // metrics[currentRound] = {
      //   head: { weakBursts: 0, strongBursts: 0, strokes: 0 },
      //   back: { weakBursts: 0, strongBursts: 0, strokes: 0 },
      //   butt: { weakBursts: 0, strongBursts: 0, strokes: 0 },
      // };

      console.log(`\n=== Round ${round} recording ended ===`);
      console.log(`=== 라운드 ${round} 녹음 종료 ===`);
      printSummary(round);

      let fileStats = null;
      try {
        fileStats = await fs.promises.stat(filePath);
      } catch (error) {
        console.error("Failed to access recorded file:", error);
      }

      if (!fileStats || fileStats.size === 0) {
        console.log("No audio captured. / 오디오가 캡처되지 않았습니다.");
        await fs.promises.unlink(filePath).catch(() => {});
        resolve(null);
      } else {
        resolve(filePath);
      }
    };

    // ask("").then(() => {
    //   try {
    //     sox.kill("SIGINT");
    //   } catch {
    //     // ignore
    //   }
    // });
    waitForSocketEvent("inputEnd").then(() => {
      try {
        sox.kill("SIGINT");
      } catch {
        // ignore
      }
    });

    sox.on("close", finish);
  });
}

function formatHistoryForModel(history) {
  if (!history.length) {
    return "No previous rounds yet.";
  }

  return history
    .map((entry) => {
      const clippedTranscript =
        entry.transcript.length > 200
          ? `${entry.transcript.slice(0, 200)}…`
          : entry.transcript;
      return [
        `Round ${entry.round}`,
        `Transcript: ${clippedTranscript || "(silence)"}`,
        `Score: ${entry.score} | Reason: ${entry.reason}`,
        entry.emotionSummary ? `Emotion summary: ${entry.emotionSummary}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
}

async function evaluateRound(
  round,
  transcript,
  instructions,
  evaluationSchema,
  history,
  emotionSummary,
  sensorJson
) {
  const messages = [
    {
      role: "system",
      content: [{ type: "text", text: instructions }],
    },
  ];

  if (history.length > 0) {
    messages.push({
      role: "user",
      content: [
        {
          type: "text",
          text: `Previous round context:\n${formatHistoryForModel(history)}`,
        },
      ],
    });
  }

  const safeSummary =
    typeof emotionSummary === "string" && emotionSummary.trim()
      ? emotionSummary.trim()
      : "Primary emotion: unknown (0.00)";

  const safeSensor =
    typeof sensorJson === "string" && sensorJson.trim() ? sensorJson : "{}";

  let evaluationText = "";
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
    role: "user",
    content: [
      {
        type: "text",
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
      type: "json_schema",
      json_schema: {
        name: "robopup_turn",
        strict: true,
        schema: evaluationSchema,
      },
    },
  });

  const message = completion.choices[0]?.message;
  const content = message?.content;

  if (typeof content !== "string" || !content.trim()) {
    console.dir(message, { depth: null });
    throw new Error("Model returned no text content.");
  }

    const parsed = JSON.parse(content);
  parsed._emotionSummary = safeSummary;

  // 라운드 전체 결과 객체 그대로 전송
  socketIoClient.emit("round-end", parsed);

  // 강아지 피드백(코칭) 텍스트만 따로 전송
  socketIoClient.emit("dog-talk", {
    en: parsed.coaching_en,
    ko: parsed.coaching_ko,
  });

  // 점수 따로 쓰고 싶으면 이거도
  socketIoClient.emit("score", parsed.score);

  return parsed;

}

function waitForPersonaStart() {
  return new Promise((resolve) => {
    // 이미 클라이언트 소켓이 연결되어 있다면, 해당 소켓에 이벤트 리스너를 설정
    if (socketIoClient) {
      console.log(
        "[Socket.IO] Client already connected. Waiting for 'Enter' signal..."
      );
      socketIoClient.once("startPersonaGeneration", resolve);
    } else {
      // 아직 클라이언트가 연결되지 않았다면, 연결된 후 이벤트 리스너를 설정
      console.log(
        "[Socket.IO] Client not connected yet. Waiting for connection and 'Enter' signal..."
      );
      io.once("connection", (socket) => {
        // socketIoClient는 io.on('connection')에서 이미 설정되므로 여기서는 생략 가능
        socket.once("startPersonaGeneration", resolve);
      });
    }
  });
}

function waitForSocketEvent(eventName) {
  return new Promise((resolve) => {
    // 클라이언트가 연결되어 있어야 작동합니다.
    if (socketIoClient) {
      socketIoClient.once(eventName, resolve);
    } else {
      console.error(
        `[Socket.IO ERROR] Cannot wait for ${eventName}. Client not connected.`
      );
      // 연결이 안 되어 있다면 1초 후 강제 종료 처리 (혹은 오류 던지기)
      setTimeout(resolve, 1000);
    }
  });
}

function displayResult(payload) {
  const {
    round,
    score,
    reason_en,
    reason_ko,
    coaching_en,
    coaching_ko,
    _emotionSummary,
  } = payload;

  console.log(
    "\n┌────────────────────────────────────────────────────────────┐"
  );
  console.log(
    `│ 🎯 Round ${round} Results / 라운드 ${round} 결과                        │`
  );
  console.log("├────────────────────────────────────────────────────────────┤");
  console.log(
    `│ Score / 점수: ${score} / 100                                     │`
  );
  console.log("├────────────────────────────────────────────────────────────┤");
  console.log("│ Reason (EN):                                               │");
  const reasonEnLines = wrapText(reason_en, 58);
  for (const line of reasonEnLines) {
    console.log(`│ ${line.padEnd(59)}│`);
  }
  console.log("├────────────────────────────────────────────────────────────┤");
  console.log("│ 이유 (KO):                                                 │");
  const reasonKoLines = wrapText(reason_ko, 58);
  for (const line of reasonKoLines) {
    console.log(`│ ${line.padEnd(59)}│`);
  }
  if (useEmo2vec && _emotionSummary) {
    console.log(
      "├────────────────────────────────────────────────────────────┤"
    );
    console.log(`│ Emotion / 감정: ${_emotionSummary.padEnd(42)}│`);
  }
  if (coaching_en && coaching_ko) {
    console.log(
      "├────────────────────────────────────────────────────────────┤"
    );
    console.log(
      "│ 🐕 Pup says (EN):                                          │"
    );
    const coachingEnLines = wrapText(coaching_en, 58);
    for (const line of coachingEnLines) {
      console.log(`│ ${line.padEnd(59)}│`);
    }
    console.log(
      "│ 🐕 강아지가 말해요 (KO):                                   │"
    );
    const coachingKoLines = wrapText(coaching_ko, 58);
    for (const line of coachingKoLines) {
      console.log(`│ ${line.padEnd(59)}│`);
    }
  }
  console.log("└────────────────────────────────────────────────────────────┘");

  if (typeof score === "number") {
    scores.push(score);
    reactToScore(score);
  }
}

// ===== 메인 루프 =====

async function main() {
  console.log("\n🐕 Welcome to RoboPup Interaction Game! (Simulation Mode) 🐕");
  console.log(
    "🐕 로보펍 인터랙션 게임에 오신 것을 환영합니다! (시뮬레이션 모드) 🐕"
  );
  console.log(
    "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  );

  console.log("\n📊 Do you want to use emotion analysis (emo2vec)?");
  console.log("📊 감정 분석(emo2vec)을 사용하시겠습니까?");
  console.log(
    "   [Y/Yes] Use emotion analysis (3 modalities: Speech 40% + Emotion 20% + Touch 40%)"
  );
  console.log(
    "   [N/No]  Skip emotion analysis (2 modalities: Speech 50% + Touch 50%)"
  );
  console.log("");

  const emoChoice = await ask("Enter Y or N / Y 또는 N 입력: ");
  const normalizedChoice = emoChoice.trim().toLowerCase();

  if (normalizedChoice === "y" || normalizedChoice === "yes") {
    useEmo2vec = true;
    console.log("\n✅ Emotion analysis enabled (emo2vec ON)");
    console.log("✅ 감정 분석 활성화됨 (emo2vec 사용)\n");
  } else {
    useEmo2vec = false;
    console.log("\n❌ Emotion analysis disabled (emo2vec OFF)");
    console.log("❌ 감정 분석 비활성화됨 (emo2vec 미사용)\n");
  }

  console.log(
    "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  );

  console.log(
    "Waiting for Frontend signal to generate Persona (Press Enter on Frontend)..."
  );
  await waitForPersonaStart();

  console.log("Generating your RoboPup persona...\n");

  const persona = await generatePersona();
  loadPreferencesFromPersona(persona);

  displayPersona(persona);

  await waitForBoardReady(); // Removed

  const evaluationSchema = buildEvaluationSchema(MAX_ROUNDS);
  const instructions = buildBaseInstructions(MAX_ROUNDS, persona, useEmo2vec);

  const history = [];

  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    console.log(
      "\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
    );
    console.log(`📍 Round ${round} of ${MAX_ROUNDS}`);
    console.log(
      "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
    );

    const audioPath = await captureAudioWithSensors(round, "player");
    if (!audioPath) {
      console.log("Skipping this round (no audio).");
      continue;
    }

    const sensorJson = getMetricsJson(round);

    let transcript = "";
    let emotionInfo = null;
    let emotionSummary = "";

    try {
      if (useEmo2vec) {
        emotionInfo = await analyzeEmotion(audioPath);
        emotionSummary = summarizeEmotion(emotionInfo);
        console.log("[Emotion2Vec]", emotionSummary);
      } else {
        console.log("[Emotion2Vec] Skipped (disabled)");
        emotionSummary = "";
      }

      transcript = await transcribeAudio(audioPath);
    } catch (error) {
      console.error("Analysis failed:", error);
      await fs.promises.unlink(audioPath).catch(() => {});
      continue;
    }

    await fs.promises.unlink(audioPath).catch(() => {});

    if (!transcript) {
      console.log("No speech detected for this round.");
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
        sensorJson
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
      console.error("Evaluation failed:", error);
    }
  }

  // 최종 결과 요약
  console.log(
    "\n╔════════════════════════════════════════════════════════════╗"
  );
  console.log("║                    🏆 GAME COMPLETE! 🏆                    ║");
  console.log("╠════════════════════════════════════════════════════════════╣");

  if (scores.length > 0) {
    const avgScore = Math.round(
      scores.reduce((a, b) => a + b, 0) / scores.length
    );
    const maxScore = Math.max(...scores);
    const minScore = Math.min(...scores);

    console.log(
      `║ Rounds Played: ${scores.length}                                          ║`
    );
    console.log(
      `║ Average Score: ${avgScore} / 100                                    ║`
    );
    console.log(
      `║ Best Round: ${maxScore} / 100                                       ║`
    );
    console.log(
      `║ Lowest Round: ${minScore} / 100                                     ║`
    );
    console.log(
      "╠════════════════════════════════════════════════════════════╣"
    );

    let finalMessage = "";
    if (avgScore >= 80) {
      finalMessage = "🌟 Amazing! You truly understand this pup!";
    } else if (avgScore >= 60) {
      finalMessage = "👍 Good job! The pup enjoyed your company.";
    } else if (avgScore >= 40) {
      finalMessage = "🤔 Not bad, but there's room to improve.";
    } else {
      finalMessage = "💪 Keep trying! Every pup is unique.";
    }
    console.log(`║ ${finalMessage.padEnd(59)}║`);
  } else {
    console.log(
      "║ No rounds completed.                                       ║"
    );
  }

  console.log("╚════════════════════════════════════════════════════════════╝");
  console.log("\n🐕 Thanks for playing with RoboPup! See you next time! 🐕\n");

  rl.close();
}

main().catch((error) => {
  console.error("Fatal error:", error);
  rl.close();
  process.exit(1);
});

// =================================================

// import five from "johnny-five";
const board = new five.Board();
let boardReady = false;
board.on("ready", () => {
  console.log("Board ready!");
  boardReady = true;

  leftEar = new five.Servo({
    // <-- Servo 초기화
    pin: 9,
    range: [0, 180],
    startAt: 90,
  });

  // 센서 3개 생성
  createSensor("A0", "head");
  createSensor("A1", "back");
  createSensor("A2", "butt");
});

function waitForBoardReady() {
  // <-- Arduino 준비 대기 함수 추가
  if (boardReady) return Promise.resolve();
  return new Promise((resolve) => board.on("ready", resolve));
}

function createSensor(pin, name) {
  // A0: head
  // A1: back
  // A2: butt
  const sensor = new five.Sensor({ pin, freq: 20 });

  // 토닥관련 파라미터
  const TOUCH_THRESHOLD = 150; // 센서 값이 50 미만이면 잡음(noise) 또는 터치가 없는 상태로 간주 <<<<<<<
  const TAP_MIN_CHANGE = 20; // 이전 값과의 차이가 20 이상이어야 "토닥 1회"로 인정됨
  const TAP_TIMEOUT = 150; // 150ms 안에 들어온 연속 입력은 중복 처리로 보고 무시
  // const REQUIRED_TAPS = 5; // 총 5번 연속 토닥해야 실제 이벤트로 인정
  const MAX_TAP_INTERVAL = 1000; // 마지막 토닥 이후 1초가 지나면 tapCount 초기화

  // 쓰다듬기 관련 파라미터
  const STROKE_START_THRESHOLD = 250; // 이 이상이면 쓰다듬기 시작 '후보'로 판단
  const STROKE_END_THRESHOLD = 150; // 이 아래로 내려오면 쓰다듬기 종료
  const STROKE_MIN_DURATION = 500; // 최소 250ms 이상 지속되어야 쓰다듬기로 인식 <<<<<
  const STROKE_FRAMES_REQUIRED = 6; // 6프레임(120ms) 연속으로 threshold 이상이면 쓰다듬기 시작

  // 센서 값을 안정화 위한 median 필터
  const WINDOW_SIZE = 5; // 최근 5개의 raw값을 저장하여 중앙값(median)을 계산
  let recentValues = []; // median 계산용

  // 센서 상태 추적 변수들
  let lastValue = 0; // 이전 프레임 값 (diff 계산용)
  let lastTapTime = 0; // 마지막 토닥이 발생한 시간

  // let tapCount = 0; // 현재까지 감지된 토닥 횟수 (0~5)
  // let tapValues = []; // 5회 동안의 값 저장 → 강도 계산용

  let strokeMode = false; // 현재 쓰다듬기 감지 중인지 여부
  let strokeCandidateCount = 0; // 쓰다듬기 카운트
  let strokeStartTime = 0; // stroke 시작한 시점

  // 센서에서 새로운 값이 들어올 때마다 실행
  sensor.on("data", function () {
    if (!windowActive) return; // <-- windowActive 체크
    const roundMetric = metrics[currentRound]; // <-- 현재 라운드 metrics 가져오기
    if (!roundMetric) return; // <-- metrics 존재 여부 체크

    let raw = this.value; // 실제값
    const now = Date.now();

    // === median 필터 ===
    recentValues.push(raw);
    if (recentValues.length > WINDOW_SIZE) recentValues.shift();

    const sorted = [...recentValues].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const value = sorted[mid];

    // === 쓰다듬기 감지 ===
    if (!strokeMode) {
      if (value > STROKE_START_THRESHOLD) strokeCandidateCount++;
      else strokeCandidateCount = 0;

      if (strokeCandidateCount >= STROKE_FRAMES_REQUIRED) {
        strokeMode = true;
        strokeStartTime = now;
        strokeCandidateCount = 0;
      }
    }

    // === 쓰다듬기로 인식되면 ===
    if (strokeMode) {
      if (value < STROKE_END_THRESHOLD) {
        const duration = now - strokeStartTime;
        if (duration >= STROKE_MIN_DURATION) {
          socketIoClient.emit("pat", pin);
          console.log(`\n[${name}] 쓰다듬기 감지됨 (${duration}ms)\n`); // 부위 + 쓰다듬기 출력

          // **********************************
          // * 터치 기록 및 서보 반응 추가 *
          roundMetric[name].strokes += 1;
          if (isPreferred(name, "stroke")) {
            reactPreferredTouch();
          }
          // **********************************
        }
        strokeMode = false; // 다시 초기화
      }
      lastValue = value;
      return;
    }

    // 노이즈제거
    if (value < TOUCH_THRESHOLD) {
      lastValue = value;
      return;
    }

    // === 토닥 detection ===
    const diff = Math.abs(value - lastValue); // 변화량
    lastValue = value;

    if (diff < TAP_MIN_CHANGE) return; // min change보다 변화량이 작으면 스킵
    if (now - lastTapTime < TAP_TIMEOUT) return; // 한번 두드려도 센서값이 4번정도 튀는거 잡음
    lastTapTime = now;

    // 현재 값으로 강도 판단
    const intensity = value < 500 ? "weak" : "strong";

    console.log(`[${name}] 토닥 1회 감지됨 → ${intensity}, 값=${value}`);

    socketIoClient.emit("tap", pin);

    // **********************************
    // * 즉시 터치 기록 및 서보 반응 *
    if (intensity === "weak") {
      roundMetric[name].weakBursts += 1;
      if (isPreferred(name, "weak")) reactPreferredTouch();
    } else {
      roundMetric[name].strongBursts += 1;
      if (isPreferred(name, "strong")) reactPreferredTouch();
    }
    // **********************************
  });
}
