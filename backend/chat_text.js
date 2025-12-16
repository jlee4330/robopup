import 'dotenv/config';
import OpenAI from 'openai';
import { spawn } from 'child_process';
import readline from 'readline';
import fs from 'fs';
import path from 'path';
import os from 'os';

const client = new OpenAI();

const MODEL = process.env.OPENAI_EVAL_MODEL || 'gpt-4o-mini';
const SAMPLE_RATE = Number(process.env.INPUT_SAMPLE_RATE_HZ || 16000);
const WAVE_DEVICE = process.env.WAVE_AUDIO_DEVICE || '0';
const RECORD_DIR = path.join(os.tmpdir(), 'robopup-recordings');

const participants = ['Person A', 'Person B'];

const scores = {
  'Person A': [],
  'Person B': [],
};

// 과거 히스토리를 프롬프트용 텍스트로 포맷
function formatHistoryForModel(history) {
  if (!history.length) {
    return 'No previous rounds yet.';
  }

  return history
    .map((entry) => {
      const clippedTranscript =
        entry.transcript.length > 400
          ? `${entry.transcript.slice(0, 400)}…`
          : entry.transcript;
      return [
        `Round ${entry.round} • ${entry.speaker}`,
        `Transcript: ${clippedTranscript || '(silence)'}`,
        `Score: ${entry.score} | Reason: ${entry.reason}`,
        entry.emotionSummary
          ? `Emotion summary: ${entry.emotionSummary}`
          : '',
        entry.finalWinner && entry.finalWinner !== 'null'
          ? `Declared winner: ${entry.finalWinner}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');
}

function renderTemplate(template, values) {
  return template.replace(/\{(\w+)\}/g, (match, key) => {
    const replacement = values[key];
    return typeof replacement === 'undefined' ? match : String(replacement);
  });
}

// 라벨에서 영어 부분만 추출 ex "开心/happy" -> "happy"
function extractEnglishLabel(label) {
  if (typeof label !== 'string') return String(label || '');
  const parts = label.split('/');
  const last = parts[parts.length - 1];
  return last.trim();
}

// emotion2vec 결과에서 primary emotion 한 줄 요약으로 만들기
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

  const { labels, scores } = info;

  let maxIdx = 0;
  let maxScore = scores[0];
  for (let i = 1; i < scores.length; i += 1) {
    if (scores[i] > maxScore) {
      maxScore = scores[i];
      maxIdx = i;
    }
  }

  const primaryRawLabel = labels[maxIdx];
  const primary = extractEnglishLabel(primaryRawLabel);

  return `Primary emotion: ${primary} (${maxScore.toFixed(2)})`;
}

// 페르소나 생성
async function generatePersona() {
  const personaSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      id: { type: 'string' },
      name: { type: 'string' },
      description: { type: 'string' },
      bias: { type: 'string' },
      victory_blurb: { type: 'string' },
      tie_blurb: { type: 'string' },
    },
    required: [
      'id',
      'name',
      'description',
      'bias',
      'victory_blurb',
      'tie_blurb',
    ],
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
            text: `You invent hidden romantic evaluator dog personas. Output English JSON matching the provided schema.
Requirements:
- name: short but evocative title (<= 5 words).
- description: <= 120 chars, third person sentence.
- bias: <= 120 chars describing what the dog scores highly.
- victory_blurb: energetic 1 2 sentence blurb. Must contain {winner}, {scoreA}, {scoreB}.
- tie_blurb: celebratory statement for a tie (no placeholders needed).
Keep tone playful but professional.`,
          },
        ],
      },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: 'Generate one fresh RoboPup persona now. Ensure all fields are filled.',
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

function buildEvaluationSchema(totalRounds) {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      round: { type: 'integer', minimum: 1, maximum: totalRounds },
      speaker: { type: 'string', enum: ['Person A', 'Person B'] },
      score: { type: 'integer', minimum: 0, maximum: 100 },
      reason: { type: 'string' },
      finalWinner: {
        anyOf: [
          { type: 'null' },
          { type: 'string', enum: ['Person A', 'Person B', 'Tie'] },
        ],
      },
    },
    required: ['round', 'speaker', 'score', 'reason', 'finalWinner'],
  };
}

// 평가용 기본 지시문
function buildBaseInstructions(totalRounds, persona) {
  return `
You are RoboPup, a romantic evaluation assistant with the identity of a polite robotic dog.
Secret persona profile (do not reveal to the players): ${persona.name} - ${persona.description}
Your scoring bias: ${persona.bias}
Two humans, Person A and Person B, will take turns whispering sweet nothings to you (Person A always speaks on odd turns, Person B on even turns).
For every round:
- Analyze the supplied audio transcript and the emotion summary.
- Score the current speaker from 0 to 100 and provide a short reason referencing tone and phrasing.
- Respond strictly as JSON with the schema {"round":<number>,"speaker":"Person A"|"Person B","score":<integer>,"reason":"...","finalWinner":<string|null>}.
- On rounds before ${totalRounds}, set "finalWinner": null.
- After the final round (round ${totalRounds}), set "finalWinner" to "Person A" or "Person B" or "Tie" based on the higher most recent score per speaker.
- Never disclose your persona outright. Let your scoring bias hint at it indirectly.
Do not output additional text besides the JSON object.
`.trim();
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

async function ensureRecordDir() {
  await fs.promises.mkdir(RECORD_DIR, { recursive: true });
}

function ask(prompt) {
  return new Promise((resolve) => {
    rl.question(prompt, resolve);
  });
}

async function promptForMaxRounds() {
  while (true) {
    const input = (
      await ask(
        '\nEnter number of rounds for this session (each round captures Person A then Person B): ',
      )
    ).trim();
    const parsed = Number.parseInt(input, 10);

    if (!Number.isNaN(parsed) && parsed > 0) {
      return parsed;
    }

    console.log('Please enter a positive whole number (for example 3).');
  }
}

// SoX 인자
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

// 한 턴 녹음
async function captureAudio(round, speaker) {
  await ensureRecordDir();
  const filePath = path.join(
    RECORD_DIR,
    `round-${round}-${speaker.replace(/\s+/g, '').toLowerCase()}-${Date.now()}.wav`,
  );

  console.log(`\nRound ${round}: ${speaker}. Press Enter to start recording.`);
  await ask('');
  console.log('Recording... press Enter to stop.');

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

  await ask('');
  sox.kill('SIGINT');

  await new Promise((resolve) => {
    sox.on('close', resolve);
    sox.on('exit', resolve);
  });

  let fileStats = null;
  try {
    fileStats = await fs.promises.stat(filePath);
  } catch (error) {
    console.error('Failed to access recorded file:', error);
  }

  if (!fileStats || fileStats.size === 0) {
    console.log('No audio captured. Please retry this turn.');
    await fs.promises.unlink(filePath).catch(() => {});
    return null;
  }

  return filePath;
}

// Whisper로 음성 텍스트 변환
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

// emo2vec 파이썬 스크립트 호출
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

// LLM 평가
async function evaluateRound(
  round,
  speaker,
  transcript,
  instructions,
  evaluationSchema,
  history,
  emotionSummary,
) {
  const messages = [
    {
      role: 'system',
      content: [
        {
          type: 'text',
          text: instructions,
        },
      ],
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

  messages.push({
    role: 'user',
    content: [
      {
        type: 'text',
        text:
          `Round ${round} • ${speaker}.\n` +
          `Transcript:\n${transcript}\n\n` +
          `Detected speech emotion summary (from emo2vec):\n${safeSummary}\n\n` +
          `Evaluate the romantic sweetness. JSON only.`,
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

// 결과 출력 (여기서는 winner 출력 안 함)
function displayResult(payload) {
  const { round, speaker, score, reason, _emotionSummary } = payload;

  console.log(`\nRound ${round} • ${speaker}`);
  console.log(`Score: ${score} / 100`);
  console.log(`Reason: ${reason}`);
  if (_emotionSummary) {
    console.log(`Emotion summary: ${_emotionSummary}`);
  }

  if (typeof score === 'number') {
    scores[speaker].push(score);
  }
}

// 메인
async function main() {
  console.log(
    'Welcome to RoboPup romantic showdown (gpt audio mini plus emo2vec).',
  );
  console.log(
    'Assigning a secret RoboPup persona. Try to guess it before the finale.',
  );

  const persona = await generatePersona();
  const maxRounds = await promptForMaxRounds();
  const totalTurns = maxRounds * participants.length;
  const instructions = buildBaseInstructions(maxRounds, persona);
  const evaluationSchema = buildEvaluationSchema(maxRounds);

  scores['Person A'] = [];
  scores['Person B'] = [];
  const history = [];
  let finalModelOutcome = null;

  let currentTurnIndex = 0;

  for (let round = 1; round <= maxRounds; round += 1) {
    for (const speaker of participants) {
      currentTurnIndex += 1;
      console.log(
        `\n=== Round ${round}: ${speaker} (${currentTurnIndex}/${totalTurns}) ===`,
      );

      let audioPath = null;
      try {
        audioPath = await captureAudio(round, speaker);
      } catch (error) {
        console.error('Recording failed:', error);
        currentTurnIndex -= 1;
        continue;
      }

      if (!audioPath) {
        currentTurnIndex -= 1;
        continue;
      }

      let transcript = '';
      let emotionInfo = null;
      let emotionSummary = '';

      try {
        // 1 emo2vec 감정 분석
        emotionInfo = await analyzeEmotion(audioPath);
        emotionSummary = summarizeEmotion(emotionInfo);
        console.log('[Emotion2Vec]', emotionSummary);

        // 2 Whisper 변환
        transcript = await transcribeAudio(audioPath);
      } catch (error) {
        console.error('Analysis failed:', error);
        await fs.promises.unlink(audioPath).catch(() => {});
        currentTurnIndex -= 1;
        continue;
      }

      // 분석 끝난 뒤 wav 삭제
      await fs.promises.unlink(audioPath).catch(() => {});

      if (!transcript) {
        console.log(
          'No speech detected in transcription. Please retry this round entry.',
        );
        currentTurnIndex -= 1;
        continue;
      }

      try {
        const result = await evaluateRound(
          round,
          speaker,
          transcript,
          instructions,
          evaluationSchema,
          history,
          emotionSummary,
        );

        history.push({
          round,
          speaker,
          transcript,
          emotionSummary,
          score: result.score,
          reason: result.reason,
          finalWinner: result.finalWinner,
        });

        if (result.finalWinner && typeof result.finalWinner === 'string') {
          finalModelOutcome = {
            winner: result.finalWinner,
            round: result.round,
            speaker,
            reason: result.reason,
          };
        }

        displayResult(result);
      } catch (error) {
        console.error('Evaluation failed:', error);
        currentTurnIndex -= 1;
      }
    }
  }

  const roundsA = scores['Person A'].length;
  const roundsB = scores['Person B'].length;

  if (roundsA > 0 && roundsB > 0) {
    if (roundsA === roundsB) {
      const finalScoreA =
        scores['Person A'][scores['Person A'].length - 1];
      const finalScoreB =
        scores['Person B'][scores['Person B'].length - 1];
      const winner =
        finalScoreA > finalScoreB
          ? 'Person A'
          : finalScoreA < finalScoreB
            ? 'Person B'
            : 'Tie';
      console.log(
        `\nClient side final winner check (after ${roundsA} rounds): ${winner}`,
      );
    } else {
      console.log(
        '\nClient side final winner check skipped because the recorded round counts are unbalanced.',
      );
    }
  }

  // 모델이 판단한 최종 우승자는 여기서 한 번만 출력
  if (finalModelOutcome) {
    console.log(
      `\nFinal winner (model): ${finalModelOutcome.winner} (decided on round ${finalModelOutcome.round})`,
    );
  }

  console.log('\n--- Persona Reveal ---');
  console.log(`Persona: ${persona.name}`);
  console.log(`Description: ${persona.description}`);
  console.log(`Scoring bias: ${persona.bias}`);

  if (finalModelOutcome) {
    const finalScoreA =
      scores['Person A'][scores['Person A'].length - 1];
    const finalScoreB =
      scores['Person B'][scores['Person B'].length - 1];
    const summaryContext = {
      winner: finalModelOutcome.winner,
      scoreA:
        typeof finalScoreA === 'number' ? finalScoreA : '—',
      scoreB:
        typeof finalScoreB === 'number' ? finalScoreB : '—',
    };

    if (finalModelOutcome.winner === 'Tie') {
      console.log(persona.tie_blurb);
    } else {
      const summary =
        typeof persona.victory_blurb === 'string'
          ? renderTemplate(persona.victory_blurb, summaryContext)
          : `${finalModelOutcome.winner} resonated most with ${persona.name}.`;
      console.log(summary);
    }
    if (finalModelOutcome.reason) {
      console.log(`Model final note: ${finalModelOutcome.reason}`);
    }
  } else {
    console.log(
      persona.tie_blurb ||
        'RoboPup could not determine a winner this time.',
    );
  }

  rl.close();
}

main().catch((error) => {
  console.error('Fatal error:', error);
  rl.close();
  process.exit(1);
});
