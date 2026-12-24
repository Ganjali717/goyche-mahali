export interface Wind {
  play(on: boolean): void;
  close(): void;
}

/** Ветер и вода из шума, без звуковых файлов. Перенесено из макета. */
export function openWind(): Wind {
  const ac = new AudioContext();
  const n = ac.sampleRate * 6;
  const seam = 9000; // начало и конец сведены, чтобы повтор не щёлкал
  const buffer = ac.createBuffer(2, n, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buffer.getChannelData(c);
    let last = 0;
    for (let i = 0; i < n; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.2;
    }
    for (let i = 0; i < seam; i++) d[i] = d[i]! * (i / seam) + d[n - seam + i]! * (1 - i / seam);
  }
  const out = ac.createGain();
  const layer = (
    type: BiquadFilterType,
    freq: number,
    q: number,
    vol: number,
    rate: number,
    depth: number,
    speed: number,
  ) => {
    const source = ac.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopEnd = (n - seam) / ac.sampleRate;
    source.playbackRate.value = rate;
    const filter = ac.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = ac.createGain();
    gain.gain.value = vol;
    const wave = ac.createOscillator();
    wave.frequency.value = speed;
    const amount = ac.createGain();
    amount.gain.value = depth;
    wave.connect(amount).connect(gain.gain);
    source.connect(filter).connect(gain).connect(out);
    source.start();
    wave.start();
  };
  layer('lowpass', 420, 0.4, 0.5, 1, 0.28, 0.07);
  layer('bandpass', 900, 0.7, 0.35, 1.3, 0.25, 0.21);
  out.gain.value = 0;
  out.gain.linearRampToValueAtTime(0.5, ac.currentTime + 2);
  out.connect(ac.destination);
  return {
    play: (on) => void (on ? ac.resume() : ac.suspend()),
    close: () => void ac.close(),
  };
}
