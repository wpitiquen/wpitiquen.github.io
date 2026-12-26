// Makes the tiny WebM used by the browser tests (recorded from a canvas, so nothing is downloaded).
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  const data = await p.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d'); let i = 0;
    const t = setInterval(() => { g.fillStyle = `hsl(${(i += 9) % 360} 60% 50%)`; g.fillRect(0, 0, 320, 180); }, 40);
    const r = new MediaRecorder(c.captureStream(25), { mimeType: 'video/webm;codecs=vp8' }); const parts = []; r.ondataavailable = (e) => parts.push(e.data);
    r.start(); await new Promise((x) => setTimeout(x, 1200)); r.stop(); await new Promise((x) => { r.onstop = x; }); clearInterval(t);
    return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
  });
  fs.writeFileSync(path.join(__dirname, 'fixtures', 'clip.webm'), Buffer.from(data)); await b.close();
})();
