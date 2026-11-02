/**
 * 封面加载失败时的内联占位图，避免第三方图床防盗链导致裂图。
 */
export const FALLBACK_COVER =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400" viewBox="0 0 300 400">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#1f2022"/>
          <stop offset="1" stop-color="#1a1b1d"/>
        </linearGradient>
      </defs>
      <rect width="300" height="400" fill="url(#g)"/>
      <text x="150" y="196" text-anchor="middle" font-size="44" fill="#5b5f66">🎬</text>
      <text x="150" y="232" text-anchor="middle" font-size="14" fill="#9c875a" font-family="sans-serif">NEXUS PLAYER</text>
    </svg>`
  );

export function onImageError(event: Event): void {
  const img = event.target as HTMLImageElement | null;
  if (!img || img.src === FALLBACK_COVER) return;
  img.src = FALLBACK_COVER;
  img.classList.add('img-fallback');
}
