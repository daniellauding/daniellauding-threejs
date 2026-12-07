/**
 * The one place a weapon tells the aim (ADS) code how to aim with it. Written by the
 * weapon (today only the sniper scope, src/weapon/scope.ts), read by the camera rig and
 * the look input. With nothing written it is neutral and everything aims as before.
 *
 * Readers (one line each, so camera/input changes merge without touching weapon code):
 *  - src/tps/camera.ts    `aimHook.fov ?? <the rig's own ADS FOV>` as the FOV aiming eases to
 *  - src/input/keyboard.ts lookBy(): mouse look × aimHook.look
 *  - src/input/touch.ts    touch look × aimHook.look
 *  - src/input/gamepad.ts  right-stick look × aimHook.look
 */
export const aimHook = {
  /** Vertical FOV (degrees) that aiming down sights eases to; null: the rig's own ADS FOV */
  fov: null as number | null,
  /** Extra look-sensitivity factor on top of the rig's own ADS slow-down (1: unchanged) */
  look: 1,
}
