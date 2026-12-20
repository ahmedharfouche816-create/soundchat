// mic.js - microphone capture into a rolling buffer. No dependencies.

const WORKLET_SRC = `
class Cap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(4096); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('cap', Cap);
`;

// Fixed-size rolling window of the last N seconds, addressed by absolute sample index.
export class Ring {
  constructor(rate, seconds) {
    this.rate = rate;
    this.cap = Math.round(rate * seconds);
    this.buf = new Float32Array(this.cap);
    this.w = 0;
    this.end = 0;
  }
  push(chunk) {
    for (let i = 0; i < chunk.length; i++) { this.buf[this.w] = chunk[i]; this.w = (this.w + 1) % this.cap; }
    this.end += chunk.length;
  }
  get start() { return Math.max(0, this.end - this.cap); }
  copy(from, to) {
    const a = Math.max(from, this.start), b = Math.min(to, this.end);
    const out = new Float32Array(Math.max(0, b - a));
    for (let i = 0; i < out.length; i++) out[i] = this.buf[(a + i) % this.cap];
    return out;
  }
}

export class Mic {
  constructor(ctx, seconds = 10) {
    this.ctx = ctx;
    this.ring = new Ring(ctx.sampleRate, seconds);
    this.stream = null;
    this.nodes = [];
    this.running = false;
    this.mode = '';
  }

  async start() {
    if (this.running) return;
    const ctx = this.ctx;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      video: false,
    });
    const src = ctx.createMediaStreamSource(stream);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    sink.connect(ctx.destination);
    this.nodes = [src, sink];
    let ok = false;
    if (ctx.audioWorklet) {
      try {
        const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' }));
        await ctx.audioWorklet.addModule(url);
        const node = new AudioWorkletNode(ctx, 'cap');
        node.port.onmessage = (e) => this.ring.push(e.data);
        src.connect(node);
        node.connect(sink);
        this.nodes.push(node);
        this.mode = 'worklet';
        ok = true;
      } catch (e) { /* fall through to the older capture path */ }
    }
    if (!ok) {
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = (e) => this.ring.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      src.connect(proc);
      proc.connect(sink);
      this.nodes.push(proc);
      this.mode = 'script';
    }
    this.stream = stream;
    this.running = true;
  }

  stop() {
    this.nodes.forEach((n) => { try { n.disconnect(); } catch (e) {} });
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.nodes = [];
    this.stream = null;
    this.running = false;
  }
}
