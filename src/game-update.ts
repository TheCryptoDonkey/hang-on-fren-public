import { assetUrl } from './asset-url.js';

declare const __BUILD_ID__: string;

/** An offline start or a restored tab can outlive a release. Let the player
 *  choose when to reload, and only offer it on the tour menu. */
export function watchForUpdate(): void {
  let checking = false;
  const check = async (): Promise<void> => {
    if (document.hidden || checking || document.getElementById('game-update')) return;
    checking = true;
    try {
      const response = await fetch(assetUrl('version.json'), { cache: 'no-store' });
      if (!response.ok) return;
      const { build } = await response.json();
      if (typeof build !== 'string' || !/^\d{14}$/.test(build) || build <= __BUILD_ID__) return;
      const heading = document.querySelector<HTMLElement>('#lobby .panel-heading')!;
      const update = document.createElement('button');
      update.id = 'game-update';
      update.type = 'button';
      update.textContent = 'New version available · Reload';
      update.onclick = () => location.reload();
      heading.hidden = true;
      heading.before(update);
    } catch {
      // The cached game remains playable without a connection.
    } finally {
      checking = false;
    }
  };
  // Chrome can signal online just before its worker has connectivity.
  window.addEventListener('online', () => setTimeout(check, 1000));
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
}
