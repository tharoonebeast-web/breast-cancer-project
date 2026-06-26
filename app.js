const video = document.querySelector("#cameraFeed");
const emptyCamera = document.querySelector("#emptyCamera");
const emptyResult = document.querySelector("#emptyResult");
const startCameraButton = document.querySelector("#startCamera");
const captureButton = document.querySelector("#captureImage");
const uploadInput = document.querySelector("#uploadImage");
const clearButton = document.querySelector("#clearImages");
const gallery = document.querySelector("#imageGallery");
const canvas = document.querySelector("#thermalCanvas");
const ctx = canvas.getContext("2d", { willReadFrequently: true });
const cameraStatus = document.querySelector("#cameraStatus");
const analysisStatus = document.querySelector("#analysisStatus");
const hotspotScore = document.querySelector("#hotspotScore");
const highlightedArea = document.querySelector("#highlightedArea");
const sensitivityInput = document.querySelector("#sensitivity");
const contrastInput = document.querySelector("#contrast");
const liveThermalButton = document.querySelector("#liveThermal");
const openRouterKeyInput = document.querySelector("#openRouterKey");
const openRouterModelSelect = document.querySelector("#openRouterModel");
const aiAnalyzeButton = document.querySelector("#aiAnalyze");
const aiResult = document.querySelector("#aiResult");

let stream = null;
let selectedImage = null;
let selectedId = null;
let imageCounter = 0;
let liveMode = false;
let liveFrame = null;
let hasThermalOutput = false;

const heatStops = [
  [0, 0, 0, 0],
  [0.08, 0, 9, 26],
  [0.18, 0, 57, 189],
  [0.3, 0, 184, 223],
  [0.46, 30, 218, 73],
  [0.62, 233, 238, 38],
  [0.78, 244, 91, 19],
  [0.9, 199, 18, 20],
  [1, 255, 255, 236],
];

startCameraButton.addEventListener("click", startCamera);
liveThermalButton.addEventListener("click", toggleLiveThermal);
captureButton.addEventListener("click", captureImage);
uploadInput.addEventListener("change", handleUploads);
clearButton.addEventListener("click", clearImages);
sensitivityInput.addEventListener("input", refreshThermalMap);
contrastInput.addEventListener("input", refreshThermalMap);
openRouterKeyInput.addEventListener("input", updateAiButtonState);
aiAnalyzeButton.addEventListener("click", analyzeWithOpenRouter);

loadOpenRouterModels();

async function startCamera() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment" },
      audio: false,
    });

    video.srcObject = stream;
    emptyCamera.classList.add("is-hidden");
    captureButton.disabled = false;
    liveThermalButton.disabled = false;
    startCameraButton.textContent = "Camera On";
    cameraStatus.textContent = "Camera ready";
  } catch (error) {
    cameraStatus.textContent = "Camera unavailable";
    console.error(error);
  }
}

function toggleLiveThermal() {
  liveMode = !liveMode;
  liveThermalButton.textContent = liveMode ? "Stop Live" : "Live Map";
  liveThermalButton.classList.toggle("is-active", liveMode);
  analysisStatus.textContent = liveMode ? "Live thermal map" : "Live map stopped";

  if (liveMode) {
    selectedId = null;
    document.querySelectorAll(".thumb").forEach((thumb) => {
      thumb.classList.remove("is-selected");
    });
    renderLiveFrame();
  } else if (liveFrame) {
    cancelAnimationFrame(liveFrame);
  }
}

function renderLiveFrame() {
  if (!liveMode) return;

  if (video.videoWidth && video.videoHeight) {
    const maxWidth = 1200;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(video, 0, 0, width, height);
    applyThermalMap(width, height, "Live thermal map");
  }

  liveFrame = requestAnimationFrame(renderLiveFrame);
}

function captureImage() {
  if (!video.videoWidth || !video.videoHeight) return;

  const captureCanvas = document.createElement("canvas");
  captureCanvas.width = video.videoWidth;
  captureCanvas.height = video.videoHeight;
  captureCanvas.getContext("2d").drawImage(video, 0, 0);
  addImage(captureCanvas.toDataURL("image/png"), "Camera capture");
}

function handleUploads(event) {
  const files = Array.from(event.target.files || []);
  files
    .filter((file) => file.type.startsWith("image/"))
    .forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => addImage(reader.result, file.name);
      reader.readAsDataURL(file);
    });

  uploadInput.value = "";
}

function addImage(src, label) {
  const id = `image-${++imageCounter}`;
  const image = new Image();
  image.onload = () => {
    const button = document.createElement("button");
    button.className = "thumb";
    button.type = "button";
    button.dataset.id = id;
    button.title = label;
    button.setAttribute("aria-label", `Analyze ${label}`);
    button.appendChild(image);
    button.addEventListener("click", () => selectImage(id, image));
    gallery.prepend(button);
    selectImage(id, image);
  };
  image.src = src;
}

function selectImage(id, image) {
  liveMode = false;
  liveThermalButton.textContent = "Live Map";
  liveThermalButton.classList.remove("is-active");
  if (liveFrame) {
    cancelAnimationFrame(liveFrame);
  }
  selectedId = id;
  selectedImage = image;
  document.querySelectorAll(".thumb").forEach((thumb) => {
    thumb.classList.toggle("is-selected", thumb.dataset.id === id);
  });
  renderSelectedImage();
}

function renderSelectedImage() {
  if (liveMode || !selectedImage) return;

  const maxWidth = 1200;
  const scale = Math.min(1, maxWidth / selectedImage.naturalWidth);
  const width = Math.max(1, Math.round(selectedImage.naturalWidth * scale));
  const height = Math.max(1, Math.round(selectedImage.naturalHeight * scale));

  canvas.width = width;
  canvas.height = height;
  ctx.drawImage(selectedImage, 0, 0, width, height);
  applyThermalMap(width, height, `Analyzed ${selectedId.replace("image-", "#")}`);
}

function applyThermalMap(width, height, statusText) {
  const imageData = ctx.getImageData(0, 0, width, height);
  const sourceData = new Uint8ClampedArray(imageData.data);
  const data = imageData.data;
  const sensitivity = Number(sensitivityInput.value) / 100;
  const contrast = Number(contrastInput.value) / 100;
  let hotPixels = 0;
  let heatSum = 0;

  for (let index = 0; index < data.length; index += 4) {
    const red = data[index];
    const green = data[index + 1];
    const blue = data[index + 2];
    const pixel = index / 4;
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    const heat = thermalHeat(red, green, blue, x, y, width, height, contrast);
    const color = thermalColor(heat);

    data[index] = color[0];
    data[index + 1] = color[1];
    data[index + 2] = color[2];

    if (heat >= sensitivity) {
      hotPixels += 1;
      data[index] = Math.min(255, data[index] + 34);
      data[index + 1] = Math.min(255, data[index + 1] + 20);
      data[index + 2] = Math.min(255, data[index + 2] + 18);
    }

    heatSum += heat;
  }

  ctx.putImageData(imageData, 0, 0);
  drawHotspotOutlines(sourceData, width, height, sensitivity);
  addThermalScanTexture(width, height);

  const totalPixels = width * height;
  const hotPercent = totalPixels ? (hotPixels / totalPixels) * 100 : 0;
  const score = Math.min(100, Math.round((heatSum / totalPixels) * 68 + hotPercent * 1.4));

  hotspotScore.textContent = `${score}%`;
  highlightedArea.textContent = `${hotPercent.toFixed(hotPercent < 10 ? 1 : 0)}%`;
  analysisStatus.textContent = statusText;
  emptyResult.classList.add("is-hidden");
  hasThermalOutput = true;
  updateAiButtonState();
}

function refreshThermalMap() {
  if (!liveMode) {
    renderSelectedImage();
  }
}

function drawHotspotOutlines(source, width, height, sensitivity) {
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.92)";
  ctx.lineWidth = Math.max(2, Math.round(width / 260));

  for (let y = 2; y < height - 2; y += 4) {
    for (let x = 2; x < width - 2; x += 4) {
      const pos = (y * width + x) * 4;
      const heat = pixelHeat(source[pos], source[pos + 1], source[pos + 2], x, y, width, height);
      if (heat < sensitivity) continue;

      const left = pixelHeatAt(source, width, x - 4, y);
      const right = pixelHeatAt(source, width, x + 4, y);
      const top = pixelHeatAt(source, width, x, y - 4);
      const bottom = pixelHeatAt(source, width, x, y + 4);

      if ([left, right, top, bottom].some((value) => value < sensitivity)) {
        ctx.strokeRect(x - 2, y - 2, 5, 5);
      }
    }
  }

  ctx.restore();
}

function pixelHeatAt(data, width, x, y) {
  const height = data.length / 4 / width;
  const safeX = Math.round(clamp(x, 0, width - 1));
  const safeY = Math.round(clamp(y, 0, height - 1));
  const pos = (safeY * width + safeX) * 4;
  return pixelHeat(data[pos], data[pos + 1], data[pos + 2], safeX, safeY, width, height);
}

function pixelHeat(red, green, blue, x, y, width, height) {
  return thermalHeat(red, green, blue, x, y, width, height, Number(contrastInput.value) / 100);
}

function thermalHeat(red, green, blue, x, y, width, height, contrast) {
  const brightness = (red * 0.299 + green * 0.587 + blue * 0.114) / 255;
  const maxChannel = Math.max(red, green, blue) / 255;
  const minChannel = Math.min(red, green, blue) / 255;
  const saturation = maxChannel === 0 ? 0 : (maxChannel - minChannel) / maxChannel;
  const redDominance = clamp((red - Math.max(green, blue)) / 255, -0.35, 0.45);
  const centerX = Math.abs(x / width - 0.5);
  const centerY = Math.abs(y / height - 0.5);
  const bodyBias = clamp(1 - centerX * 0.34 - centerY * 0.2, 0.78, 1);
  const vascularNoise =
    Math.sin(x * 0.09 + y * 0.021) * 0.045 +
    Math.sin(x * 0.023 - y * 0.075) * 0.04 +
    seededNoise(x, y) * 0.055;

  if (brightness < 0.045 && saturation < 0.35) {
    return 0;
  }

  const base = clamp((brightness - 0.55) * contrast + 0.34, 0, 1);
  const highlightBoost = clamp((brightness - 0.88) * 1.35, 0, 0.18);
  const heat = base * bodyBias + redDominance * 0.58 + saturation * 0.16 + vascularNoise + highlightBoost;
  return Math.pow(clamp(heat, 0, 1), 0.82);
}

function thermalColor(value) {
  const clamped = clamp(value, 0, 1);
  const upperIndex = heatStops.findIndex((stop) => clamped <= stop[0]);
  const upper = heatStops[Math.max(1, upperIndex)];
  const lower = heatStops[Math.max(0, heatStops.indexOf(upper) - 1)];
  const span = upper[0] - lower[0] || 1;
  const amount = (clamped - lower[0]) / span;

  return [
    lerp(lower[1], upper[1], amount),
    lerp(lower[2], upper[2], amount),
    lerp(lower[3], upper[3], amount),
  ];
}

function lerp(start, end, amount) {
  return Math.round(start + (end - start) * amount);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function seededNoise(x, y) {
  const value = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return (value - Math.floor(value)) - 0.5;
}

function addThermalScanTexture(width, height) {
  ctx.save();
  ctx.globalCompositeOperation = "overlay";
  ctx.globalAlpha = 0.16;

  for (let y = 0; y < height; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.18)";
    ctx.fillRect(0, y, width, 1);
  }

  ctx.restore();
}

function clearImages() {
  liveMode = false;
  liveThermalButton.textContent = "Live Map";
  liveThermalButton.classList.remove("is-active");
  if (liveFrame) {
    cancelAnimationFrame(liveFrame);
  }
  gallery.innerHTML = "";
  selectedImage = null;
  selectedId = null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  hasThermalOutput = false;
  emptyResult.classList.remove("is-hidden");
  analysisStatus.textContent = "No image selected";
  hotspotScore.textContent = "0%";
  highlightedArea.textContent = "0%";
  aiResult.classList.remove("has-content");
  aiResult.textContent = "Add your key, choose a free vision model, then analyze the thermal map.";
  updateAiButtonState();
}

function updateAiButtonState() {
  aiAnalyzeButton.disabled = !hasThermalOutput || !openRouterKeyInput.value.trim();
}

async function loadOpenRouterModels() {
  try {
    const response = await fetch(
      "https://openrouter.ai/api/v1/models?input_modalities=image&output_modalities=text&max_price=0&sort=pricing-low-to-high",
    );
    if (!response.ok) return;

    const payload = await response.json();
    const models = (payload.data || [])
      .filter((model) => model.id && model.id.includes(":free"))
      .slice(0, 20);

    if (!models.length) return;

    openRouterModelSelect.innerHTML = "";
    models.forEach((model) => {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.id;
      openRouterModelSelect.appendChild(option);
    });

    const preferred = models.find((model) => model.id === "nvidia/nemotron-nano-12b-v2-vl:free");
    if (preferred) {
      openRouterModelSelect.value = preferred.id;
    }
  } catch (error) {
    console.warn("Could not load OpenRouter models", error);
  }
}

async function analyzeWithOpenRouter() {
  const apiKey = openRouterKeyInput.value.trim();
  if (!apiKey || !hasThermalOutput) return;

  aiAnalyzeButton.disabled = true;
  aiAnalyzeButton.textContent = "Analyzing";
  aiResult.classList.remove("has-content");
  aiResult.textContent = "Sending the thermal map to OpenRouter...";

  try {
    const imageUrl = canvas.toDataURL("image/png");
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": window.location.href,
        "X-OpenRouter-Title": "Thermal Mapping Studio",
      },
      body: JSON.stringify({
        model: openRouterModelSelect.value,
        messages: [
          {
            role: "system",
            content:
              "You are helping review a prototype thermography-style visualization. Do not diagnose cancer or disease. Describe visible heat-pattern features, symmetry/asymmetry, hotspot locations, and recommend professional medical review when concerning patterns appear.",
          },
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  "Analyze this thermal-map style output for a student tumor-detection prototype. Return: 1) visible pattern summary, 2) hotspot/asymmetry observations, 3) prototype risk level low/medium/high, 4) a short safety note that this is not a diagnosis.",
              },
              {
                type: "image_url",
                image_url: {
                  url: imageUrl,
                },
              },
            ],
          },
        ],
      }),
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error?.message || `OpenRouter error ${response.status}`);
    }

    const text = payload.choices?.[0]?.message?.content || "No analysis text returned.";
    aiResult.classList.add("has-content");
    aiResult.textContent = text;
  } catch (error) {
    aiResult.classList.remove("has-content");
    aiResult.textContent = `AI analysis failed: ${error.message}`;
  } finally {
    aiAnalyzeButton.textContent = "Analyze";
    updateAiButtonState();
  }
}
