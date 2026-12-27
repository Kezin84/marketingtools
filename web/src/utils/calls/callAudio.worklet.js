/**
 * Micro và loa của cuộc gọi, chạy trên luồng tiếng riêng của trình duyệt nên không bị khựng khi trang
 * đang bận. Bên ngoài dùng PCM 16 bit, 16 kHz, một kênh; ở đây đổi sang tần số thật của máy.
 */
const RATE = 16000;
const FRAME = 320;
const PHASES = 256;
const LOBES = 10;

/** Đổi tần số bằng bộ lọc sinc, step = số mẫu vào cho mỗi mẫu ra */
class Resampler {
  constructor(step) {
    const cut = Math.min(1, 1 / step) * 0.94;
    this.half = Math.ceil(LOBES / cut);
    this.table = Array.from({ length: PHASES }, (_, p) => {
      const taps = new Float32Array(this.half * 2);
      let sum = 0;
      for (let i = 0; i < taps.length; i++) {
        const x = i - this.half + 1 - p / PHASES;
        const wave = x === 0 ? 1 : Math.sin(Math.PI * cut * x) / (Math.PI * cut * x);
        const edge = Math.min(1, Math.abs(x) / this.half);
        taps[i] =
          wave * (0.42 + 0.5 * Math.cos(Math.PI * edge) + 0.08 * Math.cos(2 * Math.PI * edge));
        sum += taps[i];
      }
      for (let i = 0; i < taps.length; i++) taps[i] /= sum;
      return taps;
    });
    this.data = new Float32Array(16384);
    this.size = this.half;
    this.at = this.half;
  }
  push(samples) {
    if (this.size + samples.length > this.data.length) {
      const from = Math.floor(this.at) - this.half;
      const next = new Float32Array(
        Math.max(this.data.length, (this.size - from + samples.length) * 2)
      );
      next.set(this.data.subarray(from, this.size));
      this.data = next;
      this.size -= from;
      this.at -= from;
    }
    this.data.set(samples, this.size);
    this.size += samples.length;
  }
  /** Còn bao nhiêu mẫu vào chưa dùng */
  get left() {
    return this.size - this.at - this.half;
  }
  skip(samples) {
    this.at += samples;
  }
  read(step) {
    const whole = Math.floor(this.at);
    const taps = this.table[Math.floor((this.at - whole) * PHASES)];
    const from = whole - this.half + 1;
    let sum = 0;
    for (let i = 0; i < taps.length; i++) sum += this.data[from + i] * taps[i];
    this.at += step;
    return sum;
  }
}

const MIN_WAIT = RATE * 0.06;
const MAX_WAIT = RATE * 0.36;
const MORE_WAIT = RATE * 0.04;
/** Im lâu hơn mức này là bên kia nghỉ nói, không phải mạng giật */
const PAUSE_S = 0.5;
const CALM_S = 8;

class CallAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.micStep = sampleRate / RATE;
    this.mic = new Resampler(this.micStep);
    this.frame = new Int16Array(FRAME);
    this.filled = 0;

    this.outStep = RATE / sampleRate;
    this.out = new Resampler(this.outStep);
    /** Chờ gom đủ chừng này mẫu mới phát, mạng giật thì chờ lâu hơn */
    this.wait = MIN_WAIT;
    this.playing = false;
    this.dryAt = 0;
    this.calmFrom = 0;
    this.tail = 0;
    this.port.onmessage = ({ data }) => this.receive(new Int16Array(data));
  }

  receive(pcm) {
    const samples = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768;
    this.out.push(samples);
  }

  capture(channel) {
    this.mic.push(channel);
    while (this.mic.left > this.micStep) {
      const v = Math.max(-1, Math.min(1, this.mic.read(this.micStep)));
      this.frame[this.filled++] = v < 0 ? v * 32768 : v * 32767;
      if (this.filled < FRAME) continue;
      this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
      this.frame = new Int16Array(FRAME);
      this.filled = 0;
    }
  }

  play(channel) {
    const { out } = this;
    if (!this.playing && out.left >= this.wait) {
      this.playing = true;
      if (currentTime - this.dryAt < PAUSE_S) this.wait = Math.min(MAX_WAIT, this.wait + MORE_WAIT);
      this.calmFrom = currentTime;
    }
    if (this.playing && currentTime - this.calmFrom > CALM_S) {
      this.wait = Math.max(MIN_WAIT, this.wait - MORE_WAIT / 2);
      this.calmFrom = currentTime;
    }
    // Dồn quá nhiều thì bỏ bớt, dồn ít thì phát nhanh hơn một chút cho hết trễ
    if (out.left > this.wait + RATE * 0.6) out.skip(Math.floor(out.left - this.wait));
    const step = this.outStep * (out.left > this.wait + RATE * 0.08 ? 1.04 : 1);
    for (let i = 0; i < channel.length; i++) {
      if (this.playing && out.left > step) {
        this.tail = out.read(step);
        channel[i] = this.tail;
        continue;
      }
      if (this.playing) {
        this.playing = false;
        this.dryAt = currentTime;
      }
      this.tail *= 0.98;
      channel[i] = this.tail;
    }
  }

  process(inputs, outputs) {
    if (inputs[0][0]) this.capture(inputs[0][0]);
    const [speaker] = outputs;
    if (speaker[0]) this.play(speaker[0]);
    for (let c = 1; c < speaker.length; c++) speaker[c].set(speaker[0]);
    return true;
  }
}

registerProcessor('call-audio', CallAudio);
