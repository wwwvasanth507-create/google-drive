export type AudioPreset = 'off' | 'studio' | 'dialogue' | 'bass';

interface AudioChain {
  ctx: AudioContext;
  lowShelf: BiquadFilterNode;
  midPresence: BiquadFilterNode;
  highShelf: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  gain: GainNode;
}

const chains = new WeakMap<HTMLVideoElement, AudioChain>();

export function applyAudioPreset(video: HTMLVideoElement, preset: AudioPreset): void {
  try {
    let chain = chains.get(video);

    if (!chain) {
      if (preset === 'off') return;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(video);

      const lowShelf = ctx.createBiquadFilter();
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.value = 110;

      const midPresence = ctx.createBiquadFilter();
      midPresence.type = 'peaking';
      midPresence.frequency.value = 2800;
      midPresence.Q.value = 1.1;

      const highShelf = ctx.createBiquadFilter();
      highShelf.type = 'highshelf';
      highShelf.frequency.value = 8500;

      const compressor = ctx.createDynamicsCompressor();
      compressor.knee.value = 18;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.2;

      const gain = ctx.createGain();

      source
        .connect(lowShelf)
        .connect(midPresence)
        .connect(highShelf)
        .connect(compressor)
        .connect(gain)
        .connect(ctx.destination);

      chain = { ctx, lowShelf, midPresence, highShelf, compressor, gain };
      chains.set(video, chain);
    }

    if (chain.ctx.state === 'suspended') {
      void chain.ctx.resume();
    }

    const now = chain.ctx.currentTime;
    switch (preset) {
      case 'off':
        chain.lowShelf.gain.setTargetAtTime(0, now, 0.05);
        chain.midPresence.gain.setTargetAtTime(0, now, 0.05);
        chain.highShelf.gain.setTargetAtTime(0, now, 0.05);
        chain.compressor.threshold.setTargetAtTime(0, now, 0.05);
        chain.compressor.ratio.setTargetAtTime(1, now, 0.05);
        chain.gain.gain.setTargetAtTime(1, now, 0.05);
        break;
      case 'studio':
        chain.lowShelf.gain.setTargetAtTime(3.2, now, 0.05);
        chain.midPresence.gain.setTargetAtTime(3.6, now, 0.05);
        chain.highShelf.gain.setTargetAtTime(2.8, now, 0.05);
        chain.compressor.threshold.setTargetAtTime(-20, now, 0.05);
        chain.compressor.ratio.setTargetAtTime(3.5, now, 0.05);
        chain.gain.gain.setTargetAtTime(1.22, now, 0.05);
        break;
      case 'dialogue':
        chain.lowShelf.gain.setTargetAtTime(-1.2, now, 0.05);
        chain.midPresence.gain.setTargetAtTime(6.0, now, 0.05);
        chain.highShelf.gain.setTargetAtTime(3.0, now, 0.05);
        chain.compressor.threshold.setTargetAtTime(-24, now, 0.05);
        chain.compressor.ratio.setTargetAtTime(4.5, now, 0.05);
        chain.gain.gain.setTargetAtTime(1.32, now, 0.05);
        break;
      case 'bass':
        chain.lowShelf.gain.setTargetAtTime(6.5, now, 0.05);
        chain.midPresence.gain.setTargetAtTime(2.0, now, 0.05);
        chain.highShelf.gain.setTargetAtTime(4.0, now, 0.05);
        chain.compressor.threshold.setTargetAtTime(-18, now, 0.05);
        chain.compressor.ratio.setTargetAtTime(3.0, now, 0.05);
        chain.gain.gain.setTargetAtTime(1.18, now, 0.05);
        break;
    }
  } catch {
    // Gracefully fallback to native browser audio if Web Audio is unavailable
  }
}
