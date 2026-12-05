/**
 * Entry for the single-file embed (npm run build:embed → dist-embed/me-embed.js).
 * three.js and the loaders are bundled in; nothing is fetched at runtime when
 * the GLBs are handed over as bytes (opts.assets).
 *
 *   import { mountMe } from './me-embed.js'
 *   const h = await mountMe(el, { assets: { me, desk, chair }, mode: 'strip' })
 *
 * The same function is also put on window.MeEmbed, so the bundle can be pasted
 * into an inline <script type="module"> and called right after it.
 */
import { mountMe } from './index'

export { mountMe }
export type { EmoteName, MeAssets, MeHandle, MountOptions, SceneMode, StateName } from './index'

declare global {
  interface Window {
    MeEmbed?: { mountMe: typeof mountMe }
  }
}
if (typeof window !== 'undefined') window.MeEmbed = { mountMe }
