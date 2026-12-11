/** Champ piège pour les robots : caché aux humains et aux lecteurs d'écran. */
export function Honeypot() {
  return (
    <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
      <label>Site web<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label>
    </div>
  );
}
