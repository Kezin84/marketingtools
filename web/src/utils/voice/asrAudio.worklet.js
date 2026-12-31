/**
 * Thu tiếng từ micro hoặc loa cuộc gọi, đổi tần số sang 16 kHz một kênh (Float32) để đưa thẳng
 * vào TinyASR theo từng đoạn 100 ms, kèm mức âm lượng cho thanh sóng âm.
 */
const TARGET_RATE = 16000;
const CHUNK = 1600; // 100 ms tại 16 kHz

class AsrCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / TARGET_RATE;
    this.pos = 0;
    this.prev = 0;
    this.out = new Float32Array(CHUNK);
    this.filled = 0;
    this.sumSq = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel || !channel.length) return true;
    const len = channel.length;
    while (this.pos < len) {
      const i = Math.floor(this.pos);
      const frac = this.pos - i;
      const a = i > 0 ? channel[i - 1] : this.prev;
      const b = channel[i];
      const v = a + (b - a) * frac;
      this.out[this.filled++] = v;
      this.sumSq += v * v;
      if (this.filled >= CHUNK) {
        const rms = Math.min(1, Math.sqrt(this.sumSq / CHUNK) * 5);
        this.port.postMessage({ pcm: this.out.buffer, level: rms }, [this.out.buffer]);
        this.out = new Float32Array(CHUNK);
        this.filled = 0;
        this.sumSq = 0;
      }
      this.pos += this.step;
    }
    this.prev = channel[len - 1];
    this.pos -= len;
    return true;
  }
}

registerProcessor('asr-capture', AsrCapture);
