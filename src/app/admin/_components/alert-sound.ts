/**
 * Carillon des alertes, synthétisé avec Web Audio (aucun fichier à charger).
 * Les navigateurs n'autorisent le son qu'après une première interaction avec la page : `unlockAudio`
 * est appelé au premier clic ou à la première touche, et `audioReady` indique si le son peut partir.
 */
import type { AlertKind } from '@/platform/alerts/kinds';

let context: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null;
  context ??= new AudioContext();
  return context;
}

export async function unlockAudio(): Promise<boolean> {
  const ctx = getContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
  return ctx.state === 'running';
}

export const audioReady = () => context?.state === 'running';

/** Notes (Hz) : trois notes montantes pour l'argent qui rentre, deux pour le reste. */
const MELODIES: Record<'cash' | 'default', number[]> = {
  cash: [784, 988, 1319],
  default: [880, 1175],
};

export function playChime(kind: AlertKind | 'test' = 'test', volume = 0.35): boolean {
  // Jamais de création du contexte ici : sans geste de l'utilisateur, le navigateur le bloquerait.
  const ctx = context;
  if (!ctx || ctx.state !== 'running') return false;
  const notes = kind === 'order' || kind === 'payment' ? MELODIES.cash : MELODIES.default;
  const start = ctx.currentTime + 0.02;
  notes.forEach((frequency, index) => {
    const at = start + index * 0.16;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.6);
  });
  return true;
}
