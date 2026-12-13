let audioContext: AudioContext | null = null;

export async function playGentleNotificationTone(): Promise<void> {
  if (typeof window === "undefined" || typeof window.AudioContext === "undefined") {
    throw new Error("Gentle notification sounds are not supported by this browser.");
  }

  audioContext ??= new window.AudioContext();
  if (audioContext.state === "suspended") await audioContext.resume();
  if (audioContext.state !== "running") {
    throw new Error("The browser has blocked notification sound playback.");
  }

  const now = audioContext.currentTime;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(660, now);
  oscillator.frequency.setValueAtTime(784, now + 0.08);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.025, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.2);
}
