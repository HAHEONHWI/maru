#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";

const SENTENCES = [
  "안녕하세요, 오늘 하루는 어떠셨어요?",
  "회의는 2025년 3월 12일 오후 2시 30분에 시작합니다.",
  "부산행 열차는 오후 2시 35분에 출발합니다.",
  "여기 커피 한 잔은 4,500원입니다.",
  "내일 아침 기온은 영하 3도까지 내려가겠습니다.",
  "보고서 초안을 메일로 보내 드렸습니다.",
  "이번 달 매출은 지난달보다 12% 늘었습니다.",
  "택배는 6월 10일에 도착할 예정입니다.",
  "회의실 예약은 3층 301호로 해 두었어요.",
  "점심 메뉴로 김치찌개와 된장찌개 중에 골라 주세요.",
  "다음 주 월요일까지 디자인 시안을 마무리하겠습니다.",
  "고객 문의가 오늘만 27건 들어왔습니다.",
  "비행기는 인천공항에서 오전 9시 5분에 이륙합니다.",
  "파일 크기는 약 250MB입니다.",
  "새 노트북은 1,890,000원에 주문했습니다.",
  "강아지 두 마리와 고양이 세 마리를 키우고 있어요.",
  "첫 번째 안건은 예산 조정입니다.",
  "오늘 걸음 수는 8,432보였습니다.",
  "서울에서 대전까지는 KTX로 한 시간쯤 걸립니다.",
  "회의록은 공유 폴더에 올려 두었습니다.",
  "환율은 1달러에 1,385원입니다.",
  "약속 시간을 오후 4시에서 5시 반으로 옮길까요?",
  "이 작업은 세 단계로 나누어 진행하면 됩니다.",
  "정답률은 97.5%로 지난번보다 높았습니다.",
  "엘리베이터 점검으로 오후 1시부터 3시까지 운행하지 않습니다.",
  "읽어야 할 책이 다섯 권 남았어요.",
  "주문하신 물건은 내일 오전 중에 배송됩니다.",
  "저녁 7시에 강남역 2번 출구에서 만나요.",
  "건물 높이는 약 555미터입니다.",
  "지난 분기 영업이익은 3억 2천만 원이었습니다.",
  "비밀번호는 여덟 글자 이상이어야 합니다.",
  "이번 여행은 4박 5일 일정입니다.",
  "학교 운동장에서 아이들이 축구를 하고 있습니다.",
  "날씨가 맑아서 산책하기 좋은 날이에요.",
  "프로젝트 마감일은 2026년 1월 15일입니다.",
  "회원 수가 드디어 10만 명을 넘었습니다.",
  "병원 예약은 목요일 오전 10시 20분입니다.",
  "책상 위에 있는 서류를 정리해 주시겠어요?",
  "배터리가 15% 남았으니 충전기를 연결하세요.",
  "올해 우리 팀의 목표는 고객 만족도 향상입니다.",
  "지하철 2호선이 10분 정도 지연되고 있습니다.",
  "커피는 하루에 두 잔만 마시려고 해요.",
  "이 문서는 총 34쪽입니다.",
  "새해 복 많이 받으세요.",
  "주말에는 가족과 함께 한강 공원에 갈 계획입니다.",
  "시험 점수는 100점 만점에 92점이었습니다.",
  "이 버튼을 누르면 설정 화면이 열립니다.",
  "오늘 할 일은 모두 끝냈습니다.",
  "공연은 저녁 8시에 시작하니 늦지 마세요.",
  "도움이 더 필요하시면 언제든지 말씀해 주세요.",
];

const { values } = parseArgs({
  allowNegative: true,
  options: {
    data: { type: "string" },
    voice: { type: "string", default: "seoyeon" },
    out: { type: "string" },
    stt: { type: "boolean", default: true },
  },
});
if (values.data === undefined) {
  process.stderr.write("usage: node scripts/voice-tts-measure.mjs --data <data folder with voice/> [--voice seoyeon|minjun] [--out result.json] [--no-stt]\n");
  process.exit(2);
}

const dist = new URL("../apps/server/dist/voice/", import.meta.url);
const { canora, CANORA_RATE } = await import(new URL("canora.js", dist).href);
const { cohereNano } = await import(new URL("nano.js", dist).href);
const { replay } = await import(new URL("registry.js", dist).href);
const { normalize } = await import(new URL("canora/g2p.js", dist).href);

async function peakOf(pid) {
  if (pid === null) return null;
  const status = await readFile(`/proc/${String(pid)}/status`, "utf8").catch(() => "");
  const line = status.split("\n").find((entry) => entry.startsWith("VmHWM:"));
  return line === undefined ? null : Number.parseInt(line.split(/\s+/)[1] ?? "", 10) * 1024;
}

async function scopePeak() {
  const group = (await readFile("/proc/self/cgroup", "utf8")).trim().split("::").at(-1);
  const peak = await readFile(`/sys/fs/cgroup${group}/memory.peak`, "utf8").catch(() => null);
  const max = await readFile(`/sys/fs/cgroup${group}/memory.max`, "utf8").catch(() => null);
  const events = await readFile(`/sys/fs/cgroup${group}/memory.events`, "utf8").catch(() => "");
  const oomKills = Number(/^oom_kill (\d+)$/m.exec(events)?.[1] ?? Number.NaN);
  return { peak: peak === null ? null : Number(peak.trim()), max: max?.trim() ?? null, oomKills };
}

function lowpassTaps(count, cutoff) {
  const taps = new Float64Array(count);
  const middle = (count - 1) / 2;
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const x = i - middle;
    const sinc = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
    const window = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (count - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (count - 1));
    taps[i] = sinc * window;
    sum += taps[i];
  }
  return taps.map((tap) => tap / sum);
}

const TAPS = lowpassTaps(95, 7_600 / 48_000);

function to16k(pcm) {
  const input = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 2);
  const out = new Int16Array(Math.floor((input.length * 2) / 3));
  const middle = (TAPS.length - 1) / 2;
  for (let n = 0; n < out.length; n++) {
    const center = 3 * n;
    let acc = 0;
    for (let k = 0; k < TAPS.length; k++) {
      const up = center - k + middle;
      if (up % 2 !== 0) continue;
      const sample = input[up / 2];
      if (sample !== undefined) acc += sample * TAPS[k] * 2;
    }
    out[n] = Math.max(-32768, Math.min(32767, Math.round(acc)));
  }
  return new Uint8Array(out.buffer);
}

function letters(text) {
  return [...normalize(text).replaceAll(/[^\p{Script=Hangul}\p{L}\p{N}]/gu, "")];
}

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

const signal = new AbortController().signal;
const tts = canora({ dataDir: values.data, installed: () => Promise.resolve(true), voice: () => values.voice });
const speak = async (sentence) => {
  const started = performance.now();
  const chunks = [];
  for await (const chunk of tts.stream(replay([sentence]), { signal })) chunks.push(chunk);
  const audio = Buffer.concat(chunks.map((chunk) => chunk.audio));
  return { audio, ms: performance.now() - started, seconds: audio.byteLength / 2 / CANORA_RATE };
};

const cold = await speak("네.");
const spoken = [];
for (const sentence of SENTENCES) spoken.push({ sentence, ...(await speak(sentence)) });
const ttsPeak = await peakOf(tts.pid());
const synthMs = spoken.reduce((sum, item) => sum + item.ms, 0);
const audioSeconds = spoken.reduce((sum, item) => sum + item.seconds, 0);

const result = {
  voice: values.voice,
  sentences: SENTENCES.length,
  firstLoadMs: Math.round(cold.ms),
  warmSentenceMs: { median: Math.round(spoken.map((item) => item.ms).sort((a, b) => a - b)[Math.floor(spoken.length / 2)]), max: Math.round(Math.max(...spoken.map((item) => item.ms))) },
  audioSeconds: Number(audioSeconds.toFixed(1)),
  rtf: Number((synthMs / 1000 / audioSeconds).toFixed(3)),
  ttsWorkerPeakRssMb: ttsPeak === null ? null : Math.round(ttsPeak / 1e6),
};

if (values.stt) {
  const stt = cohereNano({ dataDir: values.data, installed: () => Promise.resolve(true) });
  const heard = [];
  for (const item of spoken) {
    let text = "";
    for await (const chunk of stt.stream(replay([to16k(item.audio)]), { language: "ko", signal })) text += chunk.text;
    const reference = letters(item.sentence);
    const errors = distance(reference, letters(text));
    heard.push({ sentence: item.sentence, heard: text, errors, letters: reference.length });
  }
  const errors = heard.reduce((sum, item) => sum + item.errors, 0);
  const total = heard.reduce((sum, item) => sum + item.letters, 0);
  result.sttWorkerPeakRssMb = Math.round(((await peakOf(stt.pid())) ?? 0) / 1e6);
  result.cer = Number(((errors / total) * 100).toFixed(2));
  result.exact = heard.filter((item) => item.errors === 0).length;
  result.heard = heard;
  stt.stop();
}
tts.stop();
const scope = await scopePeak();
result.scopePeakMb = scope.peak === null ? null : Math.round(scope.peak / 1e6);
result.scopeMax = scope.max;
result.scopeOomKills = scope.oomKills;
result.serverPeakRssMb = Math.round(((await peakOf(process.pid)) ?? 0) / 1e6);
const { heard, ...summary } = result;
process.stdout.write(`${JSON.stringify(summary, null, 1)}\n`);
if (values.out !== undefined) await writeFile(values.out, `${JSON.stringify(result, null, 1)}\n`);
