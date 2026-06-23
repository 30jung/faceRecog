const video = document.getElementById("cameraVideo");
const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");
const startOverlay = document.getElementById("startOverlay");
const resultOverlay = document.getElementById("resultOverlay");
const startButton = document.getElementById("startButton");
const restartButton = document.getElementById("restartButton");
const scoreValue = document.getElementById("scoreValue");
const bestValue = document.getElementById("bestValue");
const timeValue = document.getElementById("timeValue");
const finalScore = document.getElementById("finalScore");
const finalBest = document.getElementById("finalBest");
const finalCombo = document.getElementById("finalCombo");
const statusPill = document.getElementById("statusPill");
const messageBox = document.getElementById("messageBox");

const GAME_DURATION = 60;
const BASE_SPAWN_INTERVAL = 850;
const MIN_SPAWN_INTERVAL = 340;
const BASE_BLOCK_SPEED = 2.4;
const MAX_BLOCK_SPEED = 7.4;
const MOUTH_RADIUS = 56;
const STORAGE_KEY = "face-mouth-best-score";

let canvasWidth = 0;
let canvasHeight = 0;
let camera = null;
let faceMesh = null;
let gameRunning = false;
let cameraReady = false;
let rafId = 0;
let lastFrameTime = 0;
let lastSpawnTime = 0;
let gameStartTime = 0;
let elapsedSeconds = 0;
let score = 0;
let bestScore = Number(localStorage.getItem(STORAGE_KEY) || 0);
let combo = 0;
let maxCombo = 0;
let blocks = [];
let particles = [];
let detectedFaces = [];
let lastHitAt = 0;

bestValue.textContent = bestScore;
timeValue.textContent = GAME_DURATION;

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvasWidth = rect.width;
  canvasHeight = rect.height;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function setStatus(text, tone = "neutral") {
  statusPill.textContent = text;
  statusPill.style.color =
    tone === "good" ? "var(--good)" : tone === "warn" ? "var(--accent)" : "var(--muted)";
}

function setMessage(text) {
  messageBox.textContent = text;
}

function updateHud() {
  scoreValue.textContent = score;
  bestValue.textContent = bestScore;
  timeValue.textContent = Math.max(0, Math.ceil(GAME_DURATION - elapsedSeconds));
}

function saveBestScore() {
  if (score > bestScore) {
    bestScore = score;
    localStorage.setItem(STORAGE_KEY, String(bestScore));
  }
}

function resetGameState() {
  blocks = [];
  particles = [];
  detectedFaces = [];
  score = 0;
  combo = 0;
  maxCombo = 0;
  lastHitAt = 0;
  lastSpawnTime = 0;
  elapsedSeconds = 0;
  gameStartTime = performance.now();
  updateHud();
}

function makeBlock() {
  const spawnT = Math.min(1, elapsedSeconds / GAME_DURATION);
  const speed = Math.min(MAX_BLOCK_SPEED, BASE_BLOCK_SPEED + spawnT * 4.4);
  const size = 46 + Math.random() * 34;
  const x = 24 + Math.random() * Math.max(0, canvasWidth - size - 48);
  const types = [
    { color: "#69d2ff", points: 10 },
    { color: "#f6c945", points: 12 },
    { color: "#ff5d73", points: 14 },
  ];
  const type = types[Math.floor(Math.random() * types.length)];

  blocks.push({
    x,
    y: -size - 20,
    w: size,
    h: size,
    speed,
    color: type.color,
    points: type.points,
    spin: (Math.random() - 0.5) * 0.06,
    rotation: Math.random() * Math.PI,
  });
}

function addBurst(x, y, color) {
  for (let i = 0; i < 14; i += 1) {
    const angle = (Math.PI * 2 * i) / 14;
    const power = 1.5 + Math.random() * 2.4;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * power,
      vy: Math.sin(angle) * power,
      life: 28 + Math.random() * 12,
      color,
      size: 2.5 + Math.random() * 2.5,
    });
  }
}

function avgLandmarks(landmarks, indices) {
  const total = indices.reduce(
    (acc, idx) => {
      acc.x += landmarks[idx].x;
      acc.y += landmarks[idx].y;
      return acc;
    },
    { x: 0, y: 0 }
  );

  return {
    x: total.x / indices.length,
    y: total.y / indices.length,
  };
}

function convertFacePoint(point) {
  return {
    x: canvasWidth - point.x * canvasWidth,
    y: point.y * canvasHeight,
  };
}

function getFaceGuide(landmarks) {
  const forehead = convertFacePoint(landmarks[10]);
  const chin = convertFacePoint(landmarks[152]);
  const leftCheek = convertFacePoint(landmarks[234]);
  const rightCheek = convertFacePoint(landmarks[454]);
  const center = {
    x: (forehead.x + chin.x + leftCheek.x + rightCheek.x) / 4,
    y: (forehead.y + chin.y + leftCheek.y + rightCheek.y) / 4,
  };
  const width = Math.max(
    124,
    Math.hypot(leftCheek.x - rightCheek.x, leftCheek.y - rightCheek.y) * 1.05
  );
  const height = Math.max(
    160,
    Math.hypot(forehead.x - chin.x, forehead.y - chin.y) * 1.12
  );

  return {
    x: center.x,
    y: center.y,
    width,
    height,
  };
}

function getMouthTarget(landmarks) {
  const upperLip = landmarks[13];
  const lowerLip = landmarks[14];
  const leftCorner = landmarks[61];
  const rightCorner = landmarks[291];
  const center = avgLandmarks(landmarks, [13, 14, 61, 291]);
  const centerPoint = convertFacePoint(center);

  const lipOpen = Math.hypot(
    (upperLip.x - lowerLip.x) * canvasWidth,
    (upperLip.y - lowerLip.y) * canvasHeight
  );
  const mouthWidth = Math.hypot(
    (leftCorner.x - rightCorner.x) * canvasWidth,
    (leftCorner.y - rightCorner.y) * canvasHeight
  );

  const radius = Math.max(MOUTH_RADIUS, mouthWidth * 0.2, lipOpen * 0.7, 30);
  const width = Math.max(radius * 1.32, mouthWidth * 0.68, 56);
  const height = Math.max(radius * 0.56, lipOpen * 2.1, 18);

  return {
    x: centerPoint.x,
    y: centerPoint.y,
    radius,
    width,
    height,
    open: Math.max(0, lipOpen),
  };
}

function drawBackground() {
  const gradient = ctx.createLinearGradient(0, 0, 0, canvasHeight);
  gradient.addColorStop(0, "rgba(8, 15, 29, 0.04)");
  gradient.addColorStop(1, "rgba(5, 10, 19, 0.12)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  ctx.fillStyle = "rgba(255,255,255,0.02)";
  for (let i = 0; i < 18; i += 1) {
    const y = (i / 18) * canvasHeight;
    ctx.fillRect(0, y, canvasWidth, 1);
  }
}

function drawBlocks(dt) {
  for (const block of blocks) {
    block.y += block.speed * dt;
    block.rotation += block.spin * dt;

    ctx.save();
    ctx.translate(block.x + block.w / 2, block.y + block.h / 2);
    ctx.rotate(block.rotation);
    ctx.fillStyle = block.color;
    ctx.shadowColor = block.color;
    ctx.shadowBlur = 18;
    ctx.fillRect(-block.w / 2, -block.h / 2, block.w, block.h);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(-block.w / 2, -block.h / 2, block.w, block.h);
    ctx.restore();
  }
}

function drawFaceGuides() {
  if (!detectedFaces.length) {
    return;
  }

  const face = detectedFaces[0].faceGuide;
  if (!face) {
    return;
  }

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(face.x, face.y, face.width / 2, face.height / 2, 0, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(105, 210, 255, 0.24)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 8]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawMouths() {
  for (const face of detectedFaces) {
    const mouth = face.mouth;

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(mouth.x, mouth.y, mouth.width / 2, mouth.height / 2, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 93, 115, 0.06)";
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = "rgba(255, 93, 115, 0.95)";
    ctx.stroke();

    const lipOpen = Math.max(8, mouth.open * 1.18);
    ctx.beginPath();
    ctx.ellipse(mouth.x, mouth.y, mouth.width * 0.28, lipOpen / 2, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(22, 8, 14, 0.38)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(mouth.x - mouth.width * 0.18, mouth.y);
    ctx.quadraticCurveTo(mouth.x, mouth.y - lipOpen * 0.14, mouth.x + mouth.width * 0.18, mouth.y);
    ctx.quadraticCurveTo(mouth.x, mouth.y + lipOpen * 0.15, mouth.x - mouth.width * 0.18, mouth.y);
    ctx.strokeStyle = "rgba(255, 236, 240, 0.82)";
    ctx.lineWidth = 0.95;
    ctx.stroke();

    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.font = "700 12px Noto Sans KR, sans-serif";
    ctx.fillText("입", mouth.x + mouth.width * 0.42, mouth.y - mouth.height * 0.55);
    ctx.restore();
  }
}

function drawParticles(dt) {
  for (const particle of particles) {
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vy += 0.05 * dt;
    particle.life -= dt;

    ctx.fillStyle = particle.color;
    ctx.globalAlpha = Math.max(0, particle.life / 40);
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  particles = particles.filter((particle) => particle.life > 0);
}

function collideMouthWithBlock(mouth, block) {
  const closestX = Math.max(block.x, Math.min(mouth.x, block.x + block.w));
  const closestY = Math.max(block.y, Math.min(mouth.y, block.y + block.h));
  const dx = mouth.x - closestX;
  const dy = mouth.y - closestY;
  return dx * dx + dy * dy <= mouth.radius * mouth.radius;
}

function handleCollisions() {
  const now = performance.now();
  const survivors = [];

  for (const block of blocks) {
    const hit = detectedFaces.some((face) => collideMouthWithBlock(face.mouth, block));
    if (hit) {
      if (now - lastHitAt < 1200) {
        combo += 1;
      } else {
        combo = 1;
      }
      lastHitAt = now;
      maxCombo = Math.max(maxCombo, combo);
      score += block.points + Math.min(24, combo * 2);
      addBurst(block.x + block.w / 2, block.y + block.h / 2, block.color);
      continue;
    }
    survivors.push(block);
  }

  blocks = survivors;
}

function updateBlocksCleanup() {
  blocks = blocks.filter((block) => block.y < canvasHeight + 80);
}

function updateGame(timestamp) {
  if (!gameRunning) {
    return;
  }

  if (!lastFrameTime) {
    lastFrameTime = timestamp;
  }

  const dt = Math.min(32, timestamp - lastFrameTime) / 16.6667;
  lastFrameTime = timestamp;
  elapsedSeconds = (timestamp - gameStartTime) / 1000;

  if (elapsedSeconds >= GAME_DURATION) {
    endGame();
    return;
  }

  const spawnInterval = Math.max(
    MIN_SPAWN_INTERVAL,
    BASE_SPAWN_INTERVAL - (elapsedSeconds / GAME_DURATION) * 470
  );

  if (timestamp - lastSpawnTime >= spawnInterval) {
    makeBlock();
    if (Math.random() > 0.68) {
      makeBlock();
    }
    lastSpawnTime = timestamp;
  }

  drawBackground();
  drawBlocks(dt);
  drawFaceGuides();
  drawMouths();
  drawParticles(dt);
  handleCollisions();
  updateBlocksCleanup();
  updateHud();

  if (!detectedFaces.length) {
    setStatus("얼굴을 화면에 보여주세요", "warn");
    setMessage("얼굴이 잘 보이면 입 위치가 표시됩니다.");
  } else {
    setStatus("게임 진행 중", "good");
    setMessage("입으로 블록을 터치하세요.");
  }

  rafId = requestAnimationFrame(updateGame);
}

function endGame() {
  gameRunning = false;
  cancelAnimationFrame(rafId);
  saveBestScore();
  updateHud();
  finalScore.textContent = score;
  finalBest.textContent = bestScore;
  finalCombo.textContent = maxCombo;
  resultOverlay.classList.remove("hidden");
  setStatus("게임 종료", "warn");
  setMessage("다시하기를 누르면 새 게임을 시작합니다.");
}

function startGame() {
  if (!cameraReady) {
    setMessage("먼저 카메라 권한을 허용해 주세요.");
    return;
  }

  resultOverlay.classList.add("hidden");
  startOverlay.classList.add("hidden");
  resetGameState();
  gameRunning = true;
  setStatus("게임 진행 중", "good");
  setMessage("입으로 블록을 터치하세요.");
  lastFrameTime = 0;
  rafId = requestAnimationFrame(updateGame);
}

async function setupCamera() {
  setStatus("카메라 연결 중...", "warn");
  setMessage("브라우저가 카메라 권한을 요청합니다.");

  faceMesh = new FaceMesh({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`,
  });
  faceMesh.setOptions({
    maxNumFaces: 1,
    refineLandmarks: true,
    minDetectionConfidence: 0.6,
    minTrackingConfidence: 0.6,
  });
  faceMesh.onResults((results) => {
    detectedFaces = (results.multiFaceLandmarks || []).map((landmarks) => ({
      faceGuide: getFaceGuide(landmarks),
      mouth: getMouthTarget(landmarks),
    }));
  });

  try {
    camera = new Camera(video, {
      onFrame: async () => {
        await faceMesh.send({ image: video });
      },
      width: 1280,
      height: 720,
    });

    await camera.start();
    cameraReady = true;
    setStatus("카메라 준비 완료", "good");
    setMessage("시작 버튼을 누르면 게임이 시작됩니다.");
    startOverlay.classList.remove("hidden");
  } catch (error) {
    console.error(error);
    setStatus("카메라 오류", "warn");
    setMessage("카메라를 사용할 수 없습니다. 권한과 브라우저 설정을 확인해 주세요.");
  }
}

function wireEvents() {
  startButton.addEventListener("click", startGame);
  restartButton.addEventListener("click", startGame);
  window.addEventListener("resize", resizeCanvas);
}

function init() {
  resizeCanvas();
  wireEvents();
  updateHud();
  setupCamera();
}

init();
