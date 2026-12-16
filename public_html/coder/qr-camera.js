/* Câmera ao vivo com leitura automática de QR Code.
   Usa BarcodeDetector quando existe e cai para jsQR (CDN) quando não.
   API: QrCamera.open({ onDetect, onPhoto, onClose }), QrCamera.close(), QrCamera.toggle(opts) */
(function () {
  'use strict';

  const JSQR_CDN = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
  const SCAN_MS = 140;

  const CSS = `
  .qrc-root {
    position: fixed; inset: 0; z-index: 420; display: flex; flex-direction: column;
    background: #000; color: #f4f4f4; font-family: Inter, system-ui, -apple-system, sans-serif;
    animation: qrc-in .18s ease both;
  }
  @keyframes qrc-in { from { opacity: 0; } to { opacity: 1; } }
  .qrc-stage { position: relative; flex: 1; min-height: 0; overflow: hidden; background: #050505; }
  .qrc-video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; background: #050505; }
  .qrc-shade {
    position: absolute; inset: 0; pointer-events: none;
    background: radial-gradient(circle at 50% 46%, transparent 26%, rgba(0,0,0,.62) 62%);
  }
  .qrc-frame {
    position: absolute; left: 50%; top: 46%; width: min(62vw, 280px); aspect-ratio: 1;
    transform: translate(-50%, -50%); pointer-events: none;
  }
  .qrc-frame i {
    position: absolute; width: 26px; height: 26px; border: 3px solid #f4f4f4; border-radius: 3px;
  }
  .qrc-frame i:nth-child(1) { left: 0; top: 0; border-right: 0; border-bottom: 0; }
  .qrc-frame i:nth-child(2) { right: 0; top: 0; border-left: 0; border-bottom: 0; }
  .qrc-frame i:nth-child(3) { left: 0; bottom: 0; border-right: 0; border-top: 0; }
  .qrc-frame i:nth-child(4) { right: 0; bottom: 0; border-left: 0; border-top: 0; }
  .qrc-line {
    position: absolute; left: 4%; right: 4%; top: 0; height: 2px; border-radius: 2px;
    background: linear-gradient(90deg, transparent, #34d399, transparent);
    box-shadow: 0 0 14px 2px rgba(52,211,153,.55);
    animation: qrc-scan 2.4s cubic-bezier(.5,0,.5,1) infinite;
  }
  @keyframes qrc-scan { 0% { top: 2%; opacity: 0; } 12% { opacity: 1; } 88% { opacity: 1; } 100% { top: 98%; opacity: 0; } }
  .qrc-top {
    position: absolute; left: 0; right: 0; top: 0; z-index: 2;
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: max(12px, env(safe-area-inset-top)) 14px 12px;
    background: linear-gradient(180deg, rgba(0,0,0,.72), transparent);
  }
  .qrc-title { font-size: 14px; font-weight: 600; letter-spacing: .01em; }
  .qrc-title small { display: block; font-weight: 400; font-size: 11.5px; color: #b9b6b0; margin-top: 2px; }
  .qrc-x {
    width: 42px; height: 42px; flex: none; border-radius: 12px; cursor: pointer;
    border: 1px solid rgba(255,255,255,.18); background: rgba(0,0,0,.5); color: #fff; font-size: 18px;
  }
  .qrc-bar {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    padding: 12px 14px max(14px, env(safe-area-inset-bottom));
    background: #0b0b0b; border-top: 1px solid rgba(255,255,255,.08);
  }
  .qrc-btn {
    display: inline-flex; align-items: center; gap: 7px; min-height: 44px; padding: 0 14px;
    border-radius: 12px; cursor: pointer; font-size: 13px; font-family: inherit;
    border: 1px solid rgba(255,255,255,.14); background: rgba(255,255,255,.06); color: #f4f4f4;
    flex: 1 1 auto; justify-content: center; min-width: 0;
  }
  .qrc-btn:hover { background: rgba(255,255,255,.12); }
  .qrc-btn[hidden] { display: none; }
  .qrc-btn.qrc-main { background: #d97757; border-color: transparent; color: #fff; font-weight: 600; }
  .qrc-btn.qrc-on { background: rgba(217,119,87,.22); border-color: rgba(217,119,87,.6); }
  .qrc-msg {
    position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
    width: min(84vw, 360px); padding: 16px; border-radius: 14px; text-align: center;
    background: rgba(18,18,18,.94); border: 1px solid rgba(255,255,255,.12);
    font-size: 13.5px; line-height: 1.5; color: #e9e6e0; display: none;
  }
  .qrc-root[data-state="error"] .qrc-msg { display: block; }
  .qrc-root[data-state="error"] .qrc-frame, .qrc-root[data-state="error"] .qrc-shade { display: none; }
  .qrc-hit {
    position: absolute; inset: 0; pointer-events: none;
    box-shadow: inset 0 0 0 3px rgba(52,211,153,.9); opacity: 0; transition: opacity .18s;
  }
  .qrc-root[data-state="hit"] .qrc-hit { opacity: 1; }
  @media (prefers-reduced-motion: reduce) { .qrc-line { animation: none; top: 50%; } }
  `;

  let root = null, video = null, stream = null, canvas = null, ctx2d = null;
  let running = false, raf = 0, lastScan = 0, scanning = false;
  let detector = null, jsqrLoading = null;
  let facing = 'environment';
  let opts = {};
  let torchOn = false;
  let msgEl = null, torchBtn = null;

  function injectCss() {
    if (document.getElementById('qrc-css')) return;
    const st = document.createElement('style');
    st.id = 'qrc-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function build() {
    injectCss();
    root = document.createElement('div');
    root.className = 'qrc-root';
    root.dataset.state = 'live';
    root.innerHTML = `
      <div class="qrc-stage">
        <video class="qrc-video" playsinline muted autoplay></video>
        <div class="qrc-shade" aria-hidden="true"></div>
        <div class="qrc-frame" aria-hidden="true"><i></i><i></i><i></i><i></i><div class="qrc-line"></div></div>
        <div class="qrc-hit" aria-hidden="true"></div>
        <div class="qrc-msg" role="alert"></div>
        <div class="qrc-top">
          <div class="qrc-title">Aponte para o QR Code<small>Leitura automática · sem tocar em nada</small></div>
          <button class="qrc-x" type="button" aria-label="Fechar câmera">✕</button>
        </div>
      </div>
      <div class="qrc-bar">
        <button class="qrc-btn" type="button" data-act="switch">⇄ Trocar câmera</button>
        <button class="qrc-btn" type="button" data-act="torch" hidden>🔆 Lanterna</button>
        <button class="qrc-btn qrc-main" type="button" data-act="photo">📸 Usar foto</button>
      </div>`;
    document.body.appendChild(root);

    video = root.querySelector('.qrc-video');
    msgEl = root.querySelector('.qrc-msg');
    torchBtn = root.querySelector('[data-act="torch"]');
    root.querySelector('.qrc-x').addEventListener('click', () => close());
    root.querySelector('[data-act="switch"]').addEventListener('click', () => {
      facing = facing === 'environment' ? 'user' : 'environment';
      start().catch((e) => fail(e));
    });
    torchBtn.addEventListener('click', toggleTorch);
    root.querySelector('[data-act="photo"]').addEventListener('click', capture);
    document.addEventListener('keydown', onKey);
  }

  function onKey(e) {
    if (e.key === 'Escape' && root) { e.preventDefault(); close(); }
  }

  function fail(err) {
    const name = err && err.name ? err.name : '';
    let msg = 'Não foi possível abrir a câmera.';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      msg = 'Este navegador só libera a câmera em HTTPS (ou localhost). Abra o site por https://.';
    } else if (name === 'NotAllowedError' || name === 'SecurityError') {
      msg = 'Permissão de câmera negada. Libere o acesso nas configurações do site e tente de novo.';
    } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      msg = 'Nenhuma câmera disponível neste dispositivo.';
    } else if (name === 'NotReadableError') {
      msg = 'A câmera está em uso por outro app. Feche-o e tente novamente.';
    }
    if (root) {
      root.dataset.state = 'error';
      if (msgEl) msgEl.textContent = msg;
    }
    if (window.AgentAudio) AgentAudio.error();
    return msg;
  }

  async function start() {
    stopStream();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('insecure');
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 1280 } }
    });
    video.srcObject = stream;
    await video.play().catch(() => {});
    if (root) root.dataset.state = 'live';
    const track = stream.getVideoTracks()[0];
    const caps = (track && track.getCapabilities) ? track.getCapabilities() : {};
    if (torchBtn) torchBtn.hidden = !caps.torch;
    torchOn = false;
    if (torchBtn) torchBtn.classList.remove('qrc-on');
    prepareDetector();
    runLoop();
  }

  function stopStream() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    if (video) video.srcObject = null;
  }

  async function prepareDetector() {
    if (detector || jsqrLoading) return;
    if ('BarcodeDetector' in window) {
      try {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        if (formats.includes('qr_code')) {
          detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          return;
        }
      } catch (_) { /* cai para jsQR */ }
    }
    jsqrLoading = loadJsQr();
  }

  function loadJsQr() {
    if (window.jsQR) return Promise.resolve(window.jsQR);
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = JSQR_CDN;
      s.async = true;
      s.onload = () => (window.jsQR ? res(window.jsQR) : rej(new Error('jsQR indisponível')));
      s.onerror = () => rej(new Error('jsQR indisponível'));
      document.head.appendChild(s);
    }).catch((e) => {
      if (msgEl && root && root.dataset.state !== 'error') {
        root.dataset.state = 'error';
        msgEl.textContent = 'Este navegador não consegue decodificar QR (sem BarcodeDetector e sem rede para o leitor auxiliar). Use "Usar foto" para anexar a imagem.';
      }
      throw e;
    });
  }

  async function detectOnce() {
    if (!video || video.readyState < 2 || !video.videoWidth) return;
    if (detector) {
      const codes = await detector.detect(video);
      if (codes && codes.length) return hit(codes[0].rawValue);
      return;
    }
    const jsQR = window.jsQR;
    if (!jsQR) return;
    const w = Math.min(640, video.videoWidth);
    const h = Math.round((video.videoHeight / video.videoWidth) * w);
    if (!canvas) { canvas = document.createElement('canvas'); ctx2d = canvas.getContext('2d', { willReadFrequently: true }); }
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx2d.drawImage(video, 0, 0, w, h);
    const img = ctx2d.getImageData(0, 0, w, h);
    const found = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
    if (found && found.data) hit(found.data);
  }

  function runLoop() {
    running = true;
    const tick = (now) => {
      if (!running) return;
      raf = requestAnimationFrame(tick);
      if (now - lastScan < SCAN_MS || scanning) return;
      lastScan = now;
      scanning = true;
      detectOnce()
        .catch(() => {})
        .then(() => { scanning = false; });
    };
    raf = requestAnimationFrame(tick);
  }

  function hit(value) {
    if (!running) return;
    running = false;
    const text = String(value || '').trim();
    if (!text) return;
    if (root) root.dataset.state = 'hit';
    if (navigator.vibrate) navigator.vibrate(60);
    if (window.AgentAudio) AgentAudio.ok();
    setTimeout(() => {
      const cb = opts.onDetect;
      close();
      if (typeof cb === 'function') cb(text);
    }, 260);
  }

  async function toggleTorch() {
    const track = stream && stream.getVideoTracks()[0];
    if (!track) return;
    torchOn = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: torchOn }] });
      if (torchBtn) torchBtn.classList.toggle('qrc-on', torchOn);
    } catch (_) {
      torchOn = false;
      if (torchBtn) torchBtn.hidden = true;
    }
  }

  function capture() {
    if (!video || !video.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    c.toBlob((blob) => {
      if (!blob) return;
      const file = new File([blob], 'foto-' + Date.now() + '.jpg', { type: 'image/jpeg' });
      const cb = opts.onPhoto;
      close();
      if (typeof cb === 'function') cb(file);
    }, 'image/jpeg', 0.9);
    if (window.AgentAudio) AgentAudio.tick();
  }

  function close() {
    stopStream();
    document.removeEventListener('keydown', onKey);
    if (root && root.parentElement) root.parentElement.removeChild(root);
    root = null; video = null; msgEl = null; torchBtn = null;
    const cb = opts.onClose;
    opts = {};
    if (typeof cb === 'function') cb();
  }

  window.QrCamera = {
    open(o) {
      opts = o || {};
      if (root) return;
      build();
      start().catch((e) => fail(e));
    },
    close,
    toggle(o) { if (root) close(); else window.QrCamera.open(o); },
    get isOpen() { return !!root; }
  };
})();
